import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { HostBrowserTransport } from '../dist/browser/agent/embedded/host.js'
import { scopedContext } from '../dist/browser/agent/embedded/connection.js'
import { BrowserAgentService } from '../dist/browser/agent/service.js'
import { PlaywrightBackend } from '../dist/browser/agent/worker/backend.js'

test('unavailable embedded engine never resolves a standalone browser launch', async (t) => {
  let attempts = 0
  t.mock.method(PlaywrightBackend.prototype, 'navigate', async () => {
    attempts++
    throw new Error('browser_unavailable')
  })
  const runtime = {
    useEmbedded() {},
    async shutdown() {},
    resolveLaunch() {
      assert.fail('CEF failure must not launch standalone Chromium')
    },
  }
  const host = new HostBrowserTransport(() => {
    assert.fail('navigation failure must not request a replacement lease')
  })
  const service = new BrowserAgentService(
    {
      browserSettings: {
        get: () => ({
          agentBrowserEnabled: true,
          agentBrowserDisplay: 'headed',
        }),
      },
    },
    undefined,
    runtime,
    host,
  )
  t.after(async () => {
    await service.shutdown()
    host.dispose()
  })
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(
      service.call(
        'session',
        `run-${attempt}`,
        'navigate',
        { url: 'https://example.com/' },
        new AbortController().signal,
      ),
      /browser_unavailable/,
    )
  }
  assert.equal(attempts, 2)
})

test('private host responses stay isolated and do not expose untrusted error text', async () => {
  const sent = []
  const host = new HostBrowserTransport((request) => sent.push(request))
  const first = host.request({ kind: 'check', lease: randomUUID() })
  const second = host.request({ kind: 'close', lease: randomUUID() })
  assert.equal(
    host.receive({ jsonrpc: '2.0', id: 'ordinary', result: {} }),
    false,
  )
  host.receive({ jsonrpc: '2.0', id: sent[1].id, result: { closed: true } })
  host.receive({
    jsonrpc: '2.0',
    id: sent[0].id,
    error: { code: -1, message: 'unsafe endpoint details' },
  })
  assert.deepEqual(await second, { closed: true })
  await assert.rejects(first, /browser_operation_failed/)
  const pending = host.request({ kind: 'check', lease: randomUUID() })
  host.dispose()
  await assert.rejects(pending, /browser_closed/)
  await assert.rejects(
    host.request({ kind: 'close', lease: randomUUID() }),
    /browser_closed/,
  )
  assert.equal(sent.length, 3)
})

test('control handoff notifications validate identity and unsubscribe', () => {
  const host = new HostBrowserTransport(() => {})
  const changes = []
  const remove = host.onControl((...change) => changes.push(change))
  const lease = randomUUID()
  for (const params of [
    { lease, paused: true },
    { lease: 'invalid', paused: true },
  ])
    assert.equal(
      host.receive({ jsonrpc: '2.0', method: 'host.browser.control', params }),
      true,
    )
  remove()
  host.receive({
    jsonrpc: '2.0',
    method: 'host.browser.control',
    params: { lease, paused: false },
  })
  assert.deepEqual(changes, [[lease, true]])
})

test('MCP context cannot select, route or close sibling pages, including event chaining', async () => {
  let closed = false
  const routed = []
  const page = {
    isClosed: () => closed,
    close: async () => {
      closed = true
    },
    route: (...args) => routed.push(args),
    routeWebSocket: () => {},
    addInitScript: (...args) => routed.push(args),
    once: () => {},
  }
  const context = {
    pages: () => [page, { sibling: true }],
    close: () => assert.fail('must not close shared CEF context'),
  }
  const scoped = scopedContext(context, page)
  assert.deepEqual(scoped.pages(), [page])
  assert.equal(await scoped.newPage(), page)
  assert.equal(
    scoped.on('page', () => {}),
    scoped,
  )
  assert.equal(
    scoped.once('close', () => {}),
    scoped,
  )
  scoped.route('**/*', 'handler')
  assert.deepEqual(routed, [['**/*', 'handler']])
  scoped.addInitScript('page-only')
  assert.deepEqual(routed.at(-1), ['page-only'])
  assert.throws(() => scoped.cookies(), /browser_operation_failed/)
  assert.throws(() => scoped.storageState(), /browser_operation_failed/)
  await scoped.close()
  assert.deepEqual(scoped.pages(), [])
  await assert.rejects(scoped.newPage(), /browser_closed/)
})

test('navigation delegates hostname resolution to Chromium without a forced proxy', async () => {
  let launches = 0
  const backend = new PlaywrightBackend(
    'headless',
    undefined,
    undefined,
    async (_config, options) => {
      launches++
      assert.equal(options.proxy, undefined)
      assert.equal(options.chromiumSandbox, true)
      assert.ok(
        !options.args.some((arg) => /proxy-server|host-resolver/.test(arg)),
      )
      throw new Error('fixture_launch_stopped')
    },
  )
  // .invalid cannot pass a Node DNS preflight. Launch must still be reached.
  await assert.rejects(
    backend.navigate('https://system-network.invalid/'),
    /browser_interaction_failed/,
  )
  assert.equal(launches, 1)
  await backend.close()
})

test('embedded lease protocol no longer accepts an application proxy', async () => {
  const { HostBrowserRequestSchema } =
    await import('@reflexion-os-studio/contracts')
  const request = {
    kind: 'open',
    lease: randomUUID(),
    sessionId: 'session',
    origin: 'https://example.com',
  }
  assert.equal(HostBrowserRequestSchema.safeParse(request).success, true)
  assert.equal(
    HostBrowserRequestSchema.safeParse({
      ...request,
      proxy: 'http://127.0.0.1:1234',
    }).success,
    false,
  )
})

test('stopping page automation disconnects CDP, preserves the native tab and can reconnect on resume', async (t) => {
  const { EmbeddedConnection } =
    await import('../dist/browser/agent/embedded/connection.js')
  const { chromium } = await import('playwright')
  let listener
  let lease
  let disconnects = 0
  let closes = 0
  let connects = 0
  const page = {
    url: () => 'about:blank#fixture',
    isClosed: () => false,
    on() {},
    context: () => context,
  }
  const context = {
    pages: () => [page],
    newCDPSession: async () => ({
      send: async () => ({ targetInfo: { targetId: 'owned' } }),
      detach: async () => {},
    }),
  }
  t.mock.method(chromium, 'connectOverCDP', async () => {
    connects++
    return {
      contexts: () => [context],
      isConnected: () => true,
      close: async () => {
        disconnects++
      },
    }
  })
  const connection = new EmbeddedConnection(
    {
      onControl(callback) {
        listener = callback
        return () => {
          listener = null
        }
      },
      async request(action) {
        if (action.kind === 'open') {
          lease = action.lease
          return {
            endpoint: 'http://127.0.0.1:9222',
            marker: 'about:blank#fixture',
            tabId: 1,
          }
        }
        if (action.kind === 'close') closes++
        if (action.kind === 'check' && connection.paused)
          throw new Error('browser_user_control')
        return { ok: true }
      },
    },
    'session',
  )
  t.after(() => connection.close())
  await connection.open('https://example.test')
  listener(randomUUID(), true)
  assert.equal(connection.paused, false)
  listener(lease, true)
  assert.equal(connection.paused, true)
  assert.equal(disconnects, 1)
  assert.equal(closes, 0)
  assert.equal(connection.current, null)
  await assert.rejects(connection.assertControl(), /browser_user_control/)
  listener(lease, false)
  await connection.assertControl()
  assert.equal(connects, 2)
  assert.ok(connection.current)
  assert.equal(closes, 0)
})
