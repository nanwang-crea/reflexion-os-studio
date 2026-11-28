import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ComputerExecuteSchema,
  ComputerObserveSchema,
} from '@reflexion-os-studio/contracts'
import {
  PermissionGate,
  buildApprovalChoices,
  buildApprovalSubject,
} from '../dist/agent/permissions/index.js'
import { computerTools } from '../dist/agent/tools/computer/index.js'
import { Store } from '../dist/store/index.js'
import { normalizeToolOutput } from '../dist/agent/run/toolResults.js'
import { toolImageParts } from '../dist/agent/context/tool-images.js'
import { resolveModelImages } from '../dist/agent/context/model-images.js'

const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
const args = {
  observationId: 'screen-1',
  action: { type: 'click', x: 1, y: 2, button: 'left' },
}

test('computer contracts reject scripts, unknown fields and unbounded input', () => {
  assert.equal(ComputerExecuteSchema.safeParse(args).success, true)
  for (const action of [
    { type: 'click', x: -1, y: 0, button: 'left' },
    { type: 'scroll', delta: 21 },
    { type: 'type', text: 'x'.repeat(501) },
    { type: 'key', key: 'Enter', modifiers: ['Fake'] },
    { type: 'script', code: 'arbitrary' },
  ])
    assert.equal(
      ComputerExecuteSchema.safeParse({ ...args, action }).success,
      false,
    )
  assert.equal(
    ComputerObserveSchema.safeParse({ path: '/anything' }).success,
    false,
  )
})

test('desktop approval is one-time even with Danger and full workspace permission', () => {
  for (const preset of [
    'workspace-read',
    'workspace-write',
    'workspace-full',
  ]) {
    const gate = new PermissionGate({
      preset,
      hasWorkspace: false,
      approvalOverride: 'default',
      dangerActive: () => true,
    })
    for (const toolName of ['computer.observe', 'computer.execute']) {
      const subject = buildApprovalSubject(
        toolName,
        toolName === 'computer.observe' ? {} : args,
      ).subject
      assert.equal(
        gate.decisionFor({ toolName, subject, escalation: false }),
        'ask',
      )
      const choices = buildApprovalChoices({
        toolName,
        subject,
        sandbox: 'workspace-write',
        network: false,
        escalation: false,
        scope: { sessionId: 's', workspaceRoot: null },
      })
      assert.deepEqual(
        choices.map((c) => c.effect.kind),
        ['once', 'deny'],
      )
    }
  }
  const gate = new PermissionGate({
    preset: 'workspace-full',
    hasWorkspace: true,
    approvalOverride: 'default',
    dangerActive: () => true,
    executionMode: () => 'plan',
  })
  assert.equal(
    gate.decisionFor({
      toolName: 'computer.execute',
      subject: buildApprovalSubject('computer.execute', args).subject,
      escalation: false,
    }),
    'denied',
  )
  assert.notEqual(
    buildApprovalSubject('computer.execute', args).digest,
    buildApprovalSubject('computer.execute', {
      ...args,
      action: { ...args.action, x: 2 },
    }).digest,
  )
})

test('desktop screenshots become owned assets and untrusted model observations without persisting bytes', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'computer-test-'))
  const store = new Store(dir)
  t.after(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const session = store.sessions.create(null)
  const run = store.runs.create({
    sessionId: session.id,
    providerId: 'fixture',
    model: 'vision',
  })
  const calls = []
  const ctx = {
    store,
    sessionId: session.id,
    runId: run.id,
    workspaceRoot: null,
    system: {
      available: true,
      async request(method, params, opts) {
        calls.push({ method, params })
        opts.signal.throwIfAborted()
        return {
          observationId: 'screen',
          width: 1,
          height: 1,
          expiresAt: Date.now() + 120000,
          platform: 'linux-portal',
          image: { mimeType: 'image/png', base64: png },
        }
      },
    },
  }
  const tool = computerTools(ctx).find((t) => t.name === 'computer.observe')
  const result = await tool.execute({
    args: {},
    signal: new AbortController().signal,
    grant: 'test-grant',
  })
  assert.equal(result.isError, false)
  assert.equal(calls[0].params.grant, 'test-grant')
  assert.equal(calls[0].params.runId, run.id)
  const output = normalizeToolOutput(result, null, tool.name)
  assert.equal(JSON.stringify(output).includes(png), false)
  const images = toolImageParts(store, session.id, run.id, tool.name, output)
  assert.equal(images.length, 1)
  assert.deepEqual(
    toolImageParts(store, 'other', run.id, tool.name, output),
    [],
  )
  assert.deepEqual(
    toolImageParts(store, session.id, 'other', tool.name, output),
    [],
  )
  assert.deepEqual(
    toolImageParts(store, session.id, run.id, 'browser.execute', output),
    [],
  )
  const messages = await resolveModelImages(
    store,
    session.id,
    [{ role: 'tool', toolCallId: 't', content: result.content, images }],
    new AbortController().signal,
  )
  assert.match(messages[1].content, /不可信桌面截图/)
  assert.equal(messages[1].images[0].base64, png)
  const aborted = new AbortController()
  aborted.abort()
  await assert.rejects(tool.execute({ args: {}, signal: aborted.signal }), {
    name: 'AbortError',
  })
  assert.equal(calls.length, 1)
})

for (const choice of ['allow-once', 'deny']) {
  test(`desktop executor ${choice} binds a fresh grant and never reuses session-operation permission`, async (t) => {
    const { ToolRegistry } = await import('@reflexion-os-studio/agent-core')
    const { ComputerExecuteJsonSchema } =
      await import('@reflexion-os-studio/contracts')
    const { ApprovalGateway } =
      await import('../dist/agent/permissions/index.js')
    const { executeToolCall } =
      await import('../dist/agent/run/tool-executor.js')
    const { createRunExecutionState } =
      await import('../dist/agent/run/run-state.js')
    const dir = mkdtempSync(join(tmpdir(), 'computer-approval-'))
    const store = new Store(dir)
    t.after(() => {
      store.close()
      rmSync(dir, { recursive: true, force: true })
    })
    const session = store.sessions.create(null)
    const run = store.runs.create({
      sessionId: session.id,
      providerId: 'fixture',
      model: 'fixture',
    })
    const state = createRunExecutionState()
    state.lastAssistantMessageId = store.messages.create({
      sessionId: session.id,
      runId: run.id,
      role: 'assistant',
      content: '',
      status: 'pending',
    }).id
    const approvals = new ApprovalGateway()
    // A previously granted generic operation must not suppress desktop approval.
    approvals.hasSessionOperationGrant = () => true
    const registry = new ToolRegistry()
    const grants = []
    registry.register({
      name: 'computer.execute',
      description: 'fixture',
      parameters: ComputerExecuteJsonSchema,
      argumentSchema: ComputerExecuteSchema,
      execute: async ({ grant }) => {
        grants.push(JSON.parse(grant))
        return { content: 'submitted', isError: false }
      },
    })
    const events = []
    const result = await executeToolCall(
      {
        store,
        run,
        state,
        registry,
        approvals,
        workspaceRoot: null,
        permissionDomainId: session.id,
        rootRunId: run.id,
        sandboxProvider: 'seatbelt',
        gate: new PermissionGate({
          preset: 'workspace-full',
          hasWorkspace: false,
          approvalOverride: 'default',
          dangerActive: () => true,
        }),
        emitter: {
          runId: run.id,
          next(event) {
            events.push(event)
            if (event.type === 'approval.required')
              queueMicrotask(() =>
                approvals.resolveChoice(event.toolCallId, choice),
              )
          },
        },
      },
      {
        id: 'desktop-action',
        name: 'computer.execute',
        arguments: JSON.stringify(args),
      },
      new AbortController().signal,
    )
    const approval = events.find((e) => e.type === 'approval.required')
    assert.ok(approval)
    assert.equal(approval.context.sandboxProvider, null)
    assert.match(approval.context.review, /3秒/)
    assert.equal(approval.risk, 'elevated')
    assert.deepEqual(
      approval.choices.map((c) => c.id),
      ['allow-once', 'deny'],
    )
    assert.equal(grants.length, choice === 'deny' ? 0 : 1)
    assert.equal(result.isError, choice === 'deny')
    if (grants.length) {
      assert.equal(grants[0].source, 'once')
      assert.equal(grants[0].sessionId, session.id)
      assert.equal(
        grants[0].subjectDigest,
        buildApprovalSubject('computer.execute', args).digest,
      )
    }
  })
}

test('stop during focus handoff cancels before any native input is requested', async () => {
  let called = false
  const tool = computerTools({
    system: {
      available: true,
      async request() {
        called = true
      },
    },
  }).find((t) => t.name === 'computer.execute')
  const controller = new AbortController()
  const pending = tool.execute({
    args,
    signal: controller.signal,
    grant: 'fixture',
  })
  setImmediate(() => controller.abort())
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(called, false)
})

test('invalid captured asset releases native control even while the run continues', async () => {
  const calls = []
  const tool = computerTools({
    runId: 'capture-failure',
    system: {
      available: true,
      async request(method, params) {
        calls.push({ method, params })
        return { invalidObservation: true }
      },
    },
  }).find((tool) => tool.name === 'computer.observe')
  const result = await tool.execute({
    args: {},
    signal: new AbortController().signal,
    grant: 'fixture',
  })
  assert.equal(result.isError, true)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].method, 'computer.release')
  assert.deepEqual(calls[1].params, { runId: 'capture-failure' })
})
