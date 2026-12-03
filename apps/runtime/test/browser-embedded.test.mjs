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
  assert.equal(closed, false)
  assert.deepEqual(scoped.pages(), [page])
  closed = true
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
  let targetVisible = true
  const page = {
    url: () => 'about:blank#fixture',
    isClosed: () => false,
    on() {},
    context: () => context,
  }
  const context = {
    pages: () => (targetVisible ? [page] : []),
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
  const beforeTakeover = connection.controlSignal
  listener(lease, true)
  assert.equal(beforeTakeover.aborted, true)
  assert.equal(connection.paused, true)
  assert.equal(disconnects, 1)
  assert.equal(closes, 0)
  assert.equal(connection.current, null)
  await assert.rejects(connection.assertControl(), /browser_user_control/)
  listener(lease, false)
  assert.equal(connection.controlSignal.aborted, false)
  await connection.assertControl()
  assert.equal(connects, 2)
  assert.ok(connection.current)

  listener(lease, true)
  targetVisible = false
  listener(lease, false)
  await assert.rejects(
    connection.assertControl(),
    /browser_tab_connection_failed/,
  )
  assert.equal(closes, 0)
})

test('attach selects the native lease marker among duplicate URLs and release preserves tabs', async (t) => {
  const { EmbeddedConnection } =
    await import('../dist/browser/agent/embedded/connection.js')
  const { chromium } = await import('playwright')
  const actions = []
  let lease
  let disconnects = 0
  const page = (owned) => ({
    url: () => 'https://example.test/same',
    evaluate: async (_fn, key) => owned && key === `__reflexion_lease_${lease}`,
    isClosed: () => false,
    on() {},
    context: () => context,
  })
  const other = page(false),
    selected = page(true)
  const context = {
    pages: () => [other, selected],
    newCDPSession: async (target) => {
      assert.equal(target, selected)
      return {
        send: async () => ({ targetInfo: { targetId: 'selected' } }),
        detach: async () => {},
      }
    },
  }
  t.mock.method(chromium, 'connectOverCDP', async () => ({
    contexts: () => [context],
    close: async () => {
      disconnects++
    },
  }))
  const connection = new EmbeddedConnection(
    {
      onControl: () => () => {},
      request: async (action) => {
        actions.push(action)
        if (action.kind === 'attach') {
          lease = action.lease
          assert.equal(action.tabId, 17)
          return {
            endpoint: 'http://127.0.0.1:9222',
            marker: `about:blank#${lease}`,
            tabId: 17,
            existing: true,
          }
        }
        return { ok: true }
      },
    },
    'session',
  )
  const attached = await connection.open('https://example.test', 17, true)
  assert.deepEqual(attached.context.pages(), [selected])
  await attached.context.close() // MCP teardown cannot close the user's page.
  await connection.close()
  assert.deepEqual(
    actions.map((a) => a.kind),
    ['attach', 'check', 'release'],
  )
  assert.equal(disconnects, 1)
})

test('embedded runs release their client at completion even with legacy session retention', async () => {
  let disposed = 0
  const document = {
    page: {
      tabId: randomUUID(),
      origin: 'https://example.com',
      pageVersion: randomUUID(),
    },
    sourceUrl: 'https://example.com/',
    snapshot: 'page',
    title: 'page',
    truncated: false,
    injectionWarning: false,
  }
  const { AgentBrowserDocumentSchema } =
    await import('@reflexion-os-studio/contracts')
  const valid = AgentBrowserDocumentSchema.parse(document)
  const service = new BrowserAgentService(
    {
      browserSettings: {
        get: () => ({
          agentBrowserEnabled: true,
          agentBrowserLifetime: 'session',
        }),
      },
    },
    () => ({
      connect: async () => {},
      callTool: async () => JSON.stringify(valid),
      disposeAndWait: async () => {
        disposed++
      },
    }),
    undefined,
    {},
  )
  await service.call(
    'session',
    'run',
    'attach',
    {},
    new AbortController().signal,
  )
  service.finishRun('run')
  await service.closeAll()
  assert.equal(disposed, 1)
})

test('without a host production service reports unavailable instead of launching another browser', async () => {
  const service = new BrowserAgentService({
    browserSettings: { get: () => ({ agentBrowserEnabled: true }) },
  })
  assert.equal(service.runtime.status.state, 'failed')
  await assert.rejects(
    service.call(
      's',
      'r',
      'navigate',
      { url: 'https://example.com' },
      new AbortController().signal,
    ),
    /browser_unavailable/,
  )
  await service.shutdown()
})

test('sidebar tools use existing permission overrides and bind approval to tab selection', async () => {
  const { PermissionGate } = await import('../dist/agent/permissions/index.js')
  const { buildApprovalSubject } =
    await import('../dist/agent/permissions/subjects.js')
  const { buildApprovalChoices } =
    await import('../dist/agent/permissions/choices.js')
  for (const toolName of ['browser.tabs', 'browser.attach']) {
    const { subject } = buildApprovalSubject(toolName, {})
    for (const preset of [
      'workspace-read',
      'workspace-write',
      'workspace-full',
    ]) {
      for (const approvalOverride of ['default', 'ask-everything']) {
        const gate = new PermissionGate({
          preset,
          hasWorkspace: false,
          approvalOverride,
          dangerActive: () => false,
        })
        assert.equal(
          gate.decisionFor({ toolName, subject }),
          approvalOverride === 'default' ? 'automatic' : 'ask',
        )
      }
    }
    assert.deepEqual(
      buildApprovalChoices({
        toolName,
        subject,
        sandbox: 'read-only',
        network: false,
        escalation: false,
        scope: {},
      }).map((x) => x.choice.id),
      ['allow-once', 'deny'],
    )
  }
  assert.notEqual(
    buildApprovalSubject('browser.attach', { tabId: 1 }).digest,
    buildApprovalSubject('browser.attach', { tabId: 2 }).digest,
  )
})
