import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { randomUUID } from 'node:crypto'
import { evaluateBrowserScript } from '../dist/browser/agent/worker/evaluate.js'
import { PlaywrightBackend } from '../dist/browser/agent/worker/backend.js'
import { BrowserAgentService } from '../dist/browser/agent/service.js'
import { PermissionGate } from '../dist/agent/permissions/index.js'
import { buildApprovalSubject } from '../dist/agent/permissions/subjects.js'
import { validBrowserArgs } from '../dist/agent/run/browser-admission.js'

const identity = () => ({
  tabId: randomUUID(),
  origin: 'https://example.com',
  pageVersion: randomUUID(),
})
function fixture(send) {
  const calls = []
  const session = {
    send: async (method, params) => {
      calls.push(method)
      return send(method, params)
    },
    detach: async () => {
      calls.push('detach')
    },
  }
  return {
    calls,
    page: { context: () => ({ newCDPSession: async () => session }) },
  }
}

test('full JavaScript with DOM, async, branching and loops executes without the action compiler', async () => {
  const document = { title: 'Before' }
  const f = fixture(async (method, params) => {
    assert.equal(method, 'Runtime.evaluate')
    assert.equal(params.awaitPromise, true)
    assert.equal(params.timeout, 1000)
    const value = await runInNewContext(
      params.expression,
      { document, fetch: async () => ({ json: async () => ({ count: 3 }) }) },
      { timeout: 1000 },
    )
    return { result: { value: JSON.parse(JSON.stringify(value)) } }
  })
  const result = await evaluateBrowserScript(
    f.page,
    'const data = await (await fetch("/api")).json(); let n = 0; for (let i=0; i<data.count; i++) { n += i; } if (n === 3) document.title = "After"; return { n, title: document.title, host: typeof process };',
    1000,
    new AbortController().signal,
  )
  assert.deepEqual(JSON.parse(result.value), {
    n: 3,
    title: 'After',
    host: 'undefined',
  })
  assert.equal(document.title, 'After')
  assert.deepEqual(f.calls, ['Runtime.evaluate', 'detach'])
})

test('results are bounded and bigint/undefined serialize', async () => {
  const f = fixture(async (_method, params) => ({
    result: {
      value: JSON.parse(
        JSON.stringify(await runInNewContext(params.expression)),
      ),
    },
  }))
  const signal = new AbortController().signal
  assert.deepEqual(
    await evaluateBrowserScript(f.page, 'return 123n', 1000, signal),
    { value: '"123"', truncated: false },
  )
  assert.equal(
    (await evaluateBrowserScript(f.page, 'return', 1000, signal)).value,
    'undefined',
  )
  const large = await evaluateBrowserScript(
    f.page,
    'return "x".repeat(40000)',
    1000,
    signal,
  )
  assert.equal(large.value.length, 32000)
  assert.equal(large.truncated, true)
})

test('timeout interrupts outstanding execution and detaches without closing the page', async () => {
  const f = fixture((method) =>
    method === 'Runtime.evaluate' ? new Promise(() => {}) : {},
  )
  await assert.rejects(
    evaluateBrowserScript(
      f.page,
      'await new Promise(() => {})',
      10,
      new AbortController().signal,
    ),
    /browser_script_timeout/,
  )
  assert.deepEqual(f.calls, [
    'Runtime.evaluate',
    'Runtime.terminateExecution',
    'detach',
  ])
})

test('cancellation interrupts execution; pre-aborted scripts are never dispatched', async () => {
  const controller = new AbortController()
  const f = fixture((method) => {
    if (method === 'Runtime.evaluate') {
      queueMicrotask(() => controller.abort())
      return new Promise(() => {})
    }
    return {}
  })
  await assert.rejects(
    evaluateBrowserScript(f.page, 'await work()', 1000, controller.signal),
    { name: 'AbortError' },
  )
  assert.deepEqual(f.calls, [
    'Runtime.evaluate',
    'Runtime.terminateExecution',
    'detach',
  ])
  await assert.rejects(
    evaluateBrowserScript(f.page, 'work()', 1000, controller.signal),
    { name: 'AbortError' },
  )
  assert.equal(f.calls.length, 3)
})

test('exceptions do not report success or replay scripts', async () => {
  const f = fixture(() => ({
    exceptionDetails: { text: 'fixture error' },
    result: {},
  }))
  await assert.rejects(
    evaluateBrowserScript(
      f.page,
      'throw Error("failed")',
      1000,
      new AbortController().signal,
    ),
    /browser_script_failed/,
  )
  assert.deepEqual(f.calls, ['Runtime.evaluate', 'detach'])
})

test('evaluate binds full script approval, follows all presets and is denied in plan mode', () => {
  const args = { page: identity(), script: 'return document.title' }
  const { subject, digest } = buildApprovalSubject('browser.evaluate', args)
  assert.notEqual(
    digest,
    buildApprovalSubject('browser.evaluate', {
      ...args,
      script: 'document.title = "changed"',
    }).digest,
  )
  assert.equal(validBrowserArgs('browser.evaluate', args), true)
  assert.equal(
    validBrowserArgs('browser.evaluate', { ...args, timeoutMs: 60001 }),
    false,
  )
  for (const preset of [
    'workspace-read',
    'workspace-write',
    'workspace-full',
  ]) {
    for (const approvalOverride of ['default', 'ask-everything']) {
      const options = {
        preset,
        approvalOverride,
        hasWorkspace: false,
        dangerActive: () => false,
      }
      const request = { toolName: 'browser.evaluate', subject }
      assert.equal(
        new PermissionGate(options).decisionFor(request),
        preset === 'workspace-read' || approvalOverride === 'ask-everything'
          ? 'ask'
          : 'automatic',
      )
      assert.equal(
        new PermissionGate({
          ...options,
          executionMode: () => 'plan',
        }).decisionFor(request),
        'denied',
      )
    }
  }
})

test('production embedded client dispatches evaluate through the owned run', async (t) => {
  const page = identity()
  t.mock.method(PlaywrightBackend.prototype, 'attach', async () => ({
    page,
    sourceUrl: 'https://example.com/',
    title: 'fixture',
    snapshot: 'fixture',
    truncated: false,
    injectionWarning: false,
  }))
  let executions = 0
  t.mock.method(PlaywrightBackend.prototype, 'evaluate', async (args) => {
    executions++
    assert.equal(args.script, 'return 42')
    assert.deepEqual(args.page, page)
    return { value: '42', truncated: false }
  })
  const service = new BrowserAgentService(
    { browserSettings: { get: () => ({ agentBrowserEnabled: true }) } },
    undefined,
    undefined,
    {},
  )
  t.after(() => service.shutdown())
  const signal = new AbortController().signal
  await service.call('s', 'r', 'attach', {}, signal)
  assert.deepEqual(
    await service.call(
      's',
      'r',
      'evaluate',
      { page, script: 'return 42' },
      signal,
    ),
    { value: '42', truncated: false },
  )
  await assert.rejects(
    service.call(
      'other',
      'r',
      'evaluate',
      { page, script: 'return 42' },
      signal,
    ),
    /browser_page_stale/,
  )
  assert.equal(executions, 1)
})

test('backend rejects stale observations and invalidates them after arbitrary JS', async () => {
  const identityPage = identity()
  let executions = 0
  const page = {
    isClosed: () => false,
    url: () => 'https://example.com/',
    context: () => ({
      newCDPSession: async () => ({
        send: async () => {
          executions++
          return { result: { value: { value: '42', truncated: false } } }
        },
        detach: async () => {},
      }),
    }),
  }
  const backend = new PlaywrightBackend()
  backend.context = { pages: () => [page] }
  backend.tabId = identityPage.tabId
  backend.document = { page: identityPage, sourceUrl: page.url() }
  const signal = new AbortController().signal
  await assert.rejects(
    backend.evaluate(
      {
        page: { ...identityPage, pageVersion: randomUUID() },
        script: 'return 42',
      },
      signal,
    ),
    /browser_page_stale/,
  )
  assert.equal(executions, 0)
  assert.equal(
    (
      await backend.evaluate(
        { page: identityPage, script: 'return 42' },
        signal,
      )
    ).value,
    '42',
  )
  await assert.rejects(
    backend.evaluate({ page: identityPage, script: 'return 42' }, signal),
    /browser_page_stale/,
  )
  assert.equal(executions, 1)
  await backend.close()
})
