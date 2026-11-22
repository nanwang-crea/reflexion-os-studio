import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ToolRegistry } from '@reflexion-os-studio/agent-core'
import { Store } from '../dist/store/index.js'
import { RunRunner } from '../dist/agent/run/runner.js'
import { RunEventEmitter } from '../dist/events.js'
import { createShellExecuteTool } from '../dist/agent/tools/shell.js'
import { ShellOutputStore } from '../dist/agent/tools/shell-output.js'
import {
  PermissionGate,
  ApprovalGateway,
} from '../dist/agent/permissions/index.js'
import { reconstructSessionFrames } from '../dist/agent/context/context-frames.js'

function response(call) {
  const delta = call
    ? {
        tool_calls: [
          {
            index: 0,
            id: call.id,
            type: 'function',
            function: {
              name: 'shell.execute',
              arguments: JSON.stringify(call.args),
            },
          },
        ],
      }
    : { content: '检查完成' }
  return new Response(
    `data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: call ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`,
    { headers: { 'content-type': 'text/event-stream' } },
  )
}

test('semantic admission diagnostics reach the next provider request and corrected arguments execute with normal approval', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'tool-parameter-recovery-'))
  const store = new Store(root)
  const originalFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = originalFetch
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  const project = store.projects.create({ name: 'fixture', folderPath: root })
  const session = store.sessions.create(project.id)
  const run = store.runs.create({
    sessionId: session.id,
    providerId: 'fixture',
    model: 'fixture',
  })
  const invalid = {
    command: 'node tools/typecheck.mjs',
    cwd: 'game',
    additional_write_roots: ['/tmp'],
    sandbox_permissions: 'use_default',
    justification: '运行项目类型检查',
    prefix_rule: [],
    requires_network: false,
    timeoutMs: 120000,
  }
  const corrected = { ...invalid }
  delete corrected.additional_write_roots
  let executions = 0
  const registry = new ToolRegistry()
  registry.register(
    createShellExecuteTool(
      {
        available: true,
        request: async (method, args) => {
          executions++
          assert.equal(method, 'shell.execute')
          assert.equal(args.command, invalid.command)
          assert.equal(args.cwd, 'game')
          assert.ok(args.grant)
          return { exitCode: 0, stdout: 'checked', stderr: '' }
        },
      },
      root,
      new ShellOutputStore(),
    ),
  )
  let requests = 0
  let approvalsRequested = 0
  globalThis.fetch = async (_, options) => {
    const body = JSON.parse(options.body)
    requests++
    if (requests === 1) return response({ id: 'bad-1', args: invalid })
    if (requests <= 3) {
      const errors = body.messages.filter((message) => message.role === 'tool')
      assert.match(errors.at(-1).content, /invalid_request/)
      assert.match(
        errors.at(-1).content,
        /additional_write_roots requires require_escalated/,
      )
      assert.match(errors.at(-1).content, /execution=not_started/)
      assert.equal(executions, 0)
      assert.equal(approvalsRequested, 0)
      if (requests === 3) {
        assert.equal(errors.length, 2)
        assert.equal(
          body.messages.some((message) =>
            message.content?.includes('[参数修正]'),
          ),
          false,
        )
        return response({ id: 'corrected', args: corrected })
      }
      return response({
        id: 'bad-2',
        args: { ...invalid, justification: '类型检查' },
      })
    }
    assert.equal(executions, 1)
    return response()
  }
  const approvals = new ApprovalGateway()
  await new RunRunner(store).execute({
    run,
    provider: {
      baseUrl: 'https://mock.invalid',
      apiKey: 'test',
      model: 'fixture',
      maxRetries: 0,
    },
    buildHistory: async () => [{ role: 'user', content: '执行类型检查' }],
    registry,
    workspaceRoot: root,
    gate: new PermissionGate({
      preset: 'workspace-full',
      hasWorkspace: true,
      approvalOverride: 'ask-everything',
      dangerActive: () => false,
    }),
    approvals,
    settings: { maxTurns: 6 },
    controller: new AbortController(),
    emitter: new RunEventEmitter(run.id, (event) => {
      if (event.type === 'approval.required') {
        approvalsRequested++
        queueMicrotask(() =>
          approvals.resolveChoice(event.toolCallId, 'allow-once'),
        )
      }
    }),
    firstAssistantMessage: store.messages.create({
      sessionId: session.id,
      runId: run.id,
      role: 'assistant',
      content: '',
      status: 'pending',
    }),
  })
  assert.equal(store.runs.get(run.id).status, 'completed')
  assert.equal(requests, 4)
  assert.equal(executions, 1)
  assert.equal(approvalsRequested, 1)
  const calls = store.toolCalls.listByRun(run.id)
  assert.deepEqual(
    calls.map((call) => call.status),
    ['failed', 'failed', 'completed'],
  )
  assert.deepEqual(calls[0].args, invalid)
  assert.deepEqual(calls[2].args, corrected)
  const history = reconstructSessionFrames(store, session.id, 'sys').filter(
    (frame) => frame.kind === 'tool_round',
  )
  assert.match(history[0].results[0].content, /\[工具错误 invalid_request\]/)
})
