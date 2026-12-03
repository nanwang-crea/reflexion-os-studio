import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ToolRegistry } from '@reflexion-os-studio/agent-core'
import { AgentBrowserNavigateJsonSchema } from '@reflexion-os-studio/contracts'
import { Store } from '../dist/store/index.js'
import {
  ApprovalGateway,
  PermissionGate,
} from '../dist/agent/permissions/index.js'
import { executeToolCall } from '../dist/agent/run/tool-executor.js'
import { createRunExecutionState } from '../dist/agent/run/run-state.js'
import { McpClient } from '../dist/mcp/client.js'
import { browserWorkerPaths } from '../dist/browser/agent/paths.js'

for (const [preset, override, choice] of [
  ['workspace-read', 'default', 'automatic'],
  ['workspace-write', 'default', 'automatic'],
  ['workspace-full', 'default', 'automatic'],
  ['workspace-read', 'ask-everything', 'deny'],
  ['workspace-write', 'ask-everything', 'allow-once'],
  ['workspace-full', 'ask-everything', 'deny'],
]) {
  test(`browser execution policy ${preset}, override ${override}, result ${choice}`, async () => {
    const store = new Store(
      mkdtempSync(join(tmpdir(), 'reflexion-browser-approval-')),
    )
    const session = store.sessions.create(null)
    const run = store.runs.create({
      sessionId: session.id,
      providerId: 'fixture',
      model: 'fixture',
    })
    const message = store.messages.create({
      sessionId: session.id,
      runId: run.id,
      role: 'assistant',
      content: '',
      status: 'pending',
    })
    const state = createRunExecutionState()
    state.lastAssistantMessageId = message.id
    const approvals = new ApprovalGateway()
    const events = []
    let calls = 0
    const registry = new ToolRegistry()
    registry.register({
      name: 'browser.navigate',
      description: 'browser',
      parameters: AgentBrowserNavigateJsonSchema,
      execute: async () => {
        ++calls
        return { content: 'Navigated', isError: false }
      },
    })
    const emitter = {
      runId: run.id,
      next(event) {
        events.push(event)
        if (event.type === 'approval.required')
          queueMicrotask(() =>
            approvals.resolveChoice(event.toolCallId, choice),
          )
      },
    }
    try {
      const result = await executeToolCall(
        {
          store,
          run,
          state,
          registry,
          approvals,
          emitter,
          workspaceRoot: null,
          permissionDomainId: session.id,
          rootRunId: run.id,
          sandboxProvider: 'seatbelt',
          gate: new PermissionGate({
            preset,
            hasWorkspace: false,
            approvalOverride: override,
            dangerActive: () => true,
          }),
        },
        {
          id: 'nav',
          name: 'browser.navigate',
          arguments: JSON.stringify({ url: 'https://example.com/' }),
        },
        new AbortController().signal,
      )
      const approval = events.find(
        (event) => event.type === 'approval.required',
      )
      if (choice === 'automatic') {
        assert.equal(approval, undefined)
        assert.equal(calls, 1)
        assert.equal(result.isError, false)
        return
      }
      assert.ok(approval)
      assert.equal(approval.subject.kind, 'browser-page')
      assert.equal(approval.context.network, true)
      assert.equal(approval.context.sandboxProvider, null)
      assert.deepEqual(
        approval.choices.map((item) => item.id),
        ['allow-once', 'deny'],
      )
      assert.equal(calls, choice === 'deny' ? 0 : 1)
      assert.equal(result.isError, choice === 'deny')
    } finally {
      store.close()
    }
  })
}

test('managed stdio worker exposes only the adapter and refuses script tools and restricted URLs', async () => {
  const paths = browserWorkerPaths()
  const client = new McpClient({
    command: process.execPath,
    args: [paths.worker],
    env: { PLAYWRIGHT_BROWSERS_PATH: paths.browsers },
    managed: true,
  })
  try {
    await client.connect()
    assert.deepEqual(
      (await client.listTools()).map((tool) => tool.name),
      ['execute', 'navigate', 'click', 'type', 'read', 'close'],
    )
    await assert.rejects(
      client.callTool('browser_run_code', { code: '1+1' }),
      /browser_operation_failed/,
    )
    await assert.rejects(
      client.callTool('navigate', { url: 'file:///tmp/fixture' }),
      /browser_operation_failed/,
    )
    assert.deepEqual(JSON.parse(await client.callTool('close', {})), {
      closed: true,
    })
  } finally {
    await client.disposeAndWait()
  }
})

test('browser operations share conversation presets and live changes', async () => {
  const { browserDecision } =
    await import('../dist/agent/permissions/browser-policy.js')
  for (const preset of [
    'workspace-read',
    'workspace-write',
    'workspace-full',
  ]) {
    for (const operation of [
      'browser.navigate',
      'browser.read',
      'browser.close',
      'browser.click',
      'browser.type',
      'browser.execute',
    ]) {
      const write = [
        'browser.click',
        'browser.type',
        'browser.execute',
      ].includes(operation)
      assert.equal(
        browserDecision(operation, preset),
        write && preset === 'workspace-read' ? 'ask' : 'automatic',
      )
      assert.equal(browserDecision(operation, preset, 'ask-everything'), 'ask')
    }
    assert.equal(browserDecision('server/browser_navigate', preset), 'ask')
    assert.equal(browserDecision('browser.future_tool', preset), 'ask')
  }
  let preset = 'workspace-read'
  const gate = new PermissionGate({
    get preset() {
      return preset
    },
    hasWorkspace: false,
    approvalOverride: 'default',
    dangerActive: () => false,
  })
  const request = {
    toolName: 'browser.click',
    subject: { kind: 'browser-page' },
    escalation: false,
  }
  assert.equal(gate.decisionFor(request), 'ask')
  preset = 'workspace-write'
  assert.equal(gate.decisionFor(request), 'automatic')
  preset = 'workspace-read'
  assert.equal(gate.decisionFor(request), 'ask')
})
