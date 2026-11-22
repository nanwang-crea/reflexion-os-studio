import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ShellExecuteParamsSchema,
  shellExecuteParameters,
} from '@reflexion-os-studio/contracts'
import { LoopGuard, ToolRegistry, runAgentLoop } from '../dist/index.js'

const signal = new AbortController().signal
const invalid = {
  command: 'node tools/typecheck.mjs',
  cwd: 'game',
  sandbox_permissions: 'use_default',
  additional_write_roots: ['/tmp'],
  justification: 'typecheck',
}
const request = (args, id) => ({
  name: 'shell.execute',
  id,
  arguments: JSON.stringify(args),
})
function registryFixture() {
  const registry = new ToolRegistry()
  let executions = 0
  registry.register({
    name: 'shell.execute',
    description: 'test',
    parameters: shellExecuteParameters,
    argumentSchema: ShellExecuteParamsSchema,
    execute: () => {
      executions++
      return { content: 'checked', isError: false }
    },
  })
  return { registry, executions: () => executions }
}

test('original semantic schema uses the same field diagnostics as JSON schema admission', () => {
  const { registry, executions } = registryFixture()
  for (const args of [invalid, { ...invalid, command: 1 }]) {
    const result = registry.validateRequest(request(args, 'invalid'))
    assert.equal(result.ok, false)
    assert.equal(result.result.code, 'invalid_request')
    assert.ok(result.result.argumentIssues.length)
    assert.match(result.result.content, /execution=not_started/)
  }
  assert.equal(executions(), 0)
  const corrected = { ...invalid }
  delete corrected.additional_write_roots
  assert.equal(registry.validateRequest(request(corrected, 'fixed')).ok, true)
})

test('changed unrelated fields do not hide repeated semantic failures, but corrected calls can recover', async () => {
  const { registry, executions } = registryFixture()
  let round = 0
  const corrected = { ...invalid }
  delete corrected.additional_write_roots
  const outcome = await runAgentLoop({
    history: [{ role: 'user', content: 'typecheck' }],
    signal,
    reflectionThreshold: 0,
    callModel: async (messages) => {
      round++
      if (round === 3) {
        assert.equal(
          messages.some((message) => message.control === 'tool_recovery'),
          false,
        )
        assert.match(
          messages.findLast((message) => message.role === 'tool').content,
          /invalid_request/,
        )
        assert.match(
          messages.findLast((message) => message.role === 'tool').content,
          /additional_write_roots/,
        )
      }
      return round <= 3
        ? {
            content: '',
            finishReason: 'tool_calls',
            toolCalls: [
              request(
                round === 3
                  ? corrected
                  : { ...invalid, justification: `reason-${round}` },
                `call-${round}`,
              ),
            ],
          }
        : { content: 'done', finishReason: 'stop', toolCalls: [] }
    },
    executeToolBatch: (calls) =>
      Promise.all(calls.map((call) => registry.call(call, signal))),
  })
  assert.equal(outcome.status, 'completed')
  assert.equal(executions(), 1)
})

test('every tool using JSON schema admission stops after five identical diagnostic sets despite unrelated changes', async () => {
  const registry = new ToolRegistry()
  let executions = 0
  registry.register({
    name: 'fixture.query',
    description: 'test',
    parameters: {
      type: 'object',
      properties: { limit: { type: 'integer' }, note: { type: 'string' } },
      required: ['limit'],
    },
    execute: () => {
      executions++
      return { content: 'ok', isError: false }
    },
  })
  let count = 0
  const outcome = await runAgentLoop({
    history: [],
    signal,
    reflectionThreshold: 0,
    maxTurns: 20,
    callModel: async () => ({
      content: '',
      finishReason: 'tool_calls',
      toolCalls: [
        {
          id: `c${++count}`,
          name: 'fixture.query',
          arguments: JSON.stringify({ limit: 'bad', note: `${count}` }),
        },
      ],
    }),
    executeToolBatch: (calls) =>
      Promise.all(calls.map((call) => registry.call(call, signal))),
  })
  assert.equal(outcome.status, 'stopped')
  assert.equal(outcome.reason, 'no_progress')
  assert.equal(count, 5)
  assert.equal(executions, 0)
  assert.equal(
    outcome.messages.filter((message) => message.role === 'tool').length,
    5,
  )
})

test('execution errors, permission denials and replay-unsafe failures never enter parameter recovery', async () => {
  let count = 0
  const results = [
    { content: 'try later', isError: true, code: 'tool_error' },
    { content: 'denied', isError: true, code: 'permission_denied' },
    {
      content: 'partial',
      isError: true,
      code: 'invalid_request',
      replayUnsafe: true,
      argumentIssues: [{ path: ['field'], message: 'invalid' }],
    },
  ]
  const outcome = await runAgentLoop({
    history: [],
    signal,
    reflectionThreshold: 0,
    callModel: async () =>
      ++count <= 3
        ? {
            content: '',
            finishReason: 'tool_calls',
            toolCalls: [{ name: 'fixture', id: `c${count}`, arguments: '{}' }],
          }
        : { content: 'done', finishReason: 'stop', toolCalls: [] },
    executeToolBatch: async () => [results[count - 1]],
  })
  assert.equal(outcome.status, 'completed')
  assert.equal(
    outcome.messages.some((message) => message.control === 'tool_recovery'),
    false,
  )
  assert.match(
    outcome.messages.find((message) => message.role === 'tool').content,
    /tool_error/,
  )
})

test('one batch of invalid declarations leaves a model turn to correct them', async () => {
  const { registry, executions } = registryFixture()
  const corrected = { ...invalid }
  delete corrected.additional_write_roots
  let round = 0
  const outcome = await runAgentLoop({
    history: [],
    signal,
    reflectionThreshold: 0,
    callModel: async (messages) => {
      round++
      if (round === 1)
        return {
          content: '',
          finishReason: 'tool_calls',
          toolCalls: Array.from({ length: 6 }, (_, i) =>
            request(invalid, `bad-${i}`),
          ),
        }
      if (round === 2) {
        assert.equal(
          messages.filter((message) => message.role === 'tool').length,
          6,
        )
        return {
          content: '',
          finishReason: 'tool_calls',
          toolCalls: [request(corrected, 'fixed')],
        }
      }
      return { content: 'done', finishReason: 'stop', toolCalls: [] }
    },
    executeToolBatch: (calls) =>
      Promise.all(calls.map((call) => registry.call(call, signal))),
  })
  assert.equal(outcome.status, 'completed')
  assert.equal(executions(), 1)
})

test('schema exceptions return an internal error without treating unsafe diagnostics as a retryable argument failure', () => {
  const registry = new ToolRegistry()
  registry.register({
    name: 'fixture',
    description: 'test',
    parameters: { type: 'object' },
    argumentSchema: {
      safeParse: () => {
        throw new TypeError('synthetic internal detail')
      },
    },
    execute: () => assert.fail('must not execute'),
  })
  const result = registry.validateRequest({
    name: 'fixture',
    id: 'bad',
    arguments: '{}',
  })
  assert.equal(result.ok, false)
  assert.equal(result.result.code, 'internal_error')
  assert.equal(result.result.argumentIssues, undefined)
  assert.doesNotMatch(result.result.content, /synthetic internal detail/)
})

test('all validation reasons remain in the tool result when more than eight fields fail', async () => {
  const registry = new ToolRegistry()
  const fields = Array.from({ length: 12 }, (_, i) => `field_${i}`)
  registry.register({
    name: 'fixture',
    description: 'test',
    parameters: {
      type: 'object',
      properties: Object.fromEntries(
        fields.map((field) => [field, { type: 'string' }]),
      ),
      required: fields,
    },
    execute: () => assert.fail('must not execute'),
  })
  const result = await registry.call(
    { name: 'fixture', id: 'bad', arguments: '{}' },
    signal,
  )
  assert.equal(result.argumentIssues.length, 12)
  for (const field of fields)
    assert.ok(result.content.includes(`$.${field} `), field)
})

test('resource failure limits do not reject corrected arguments after earlier admission errors', () => {
  const guard = new LoopGuard()
  const invalidResult = {
    isError: true,
    code: 'invalid_request',
    content: 'limit must be integer',
    argumentIssues: [{ path: ['limit'], message: 'must be integer' }],
  }
  for (let i = 0; i < 4; i++) {
    const call = {
      name: 'fixture.query',
      id: `bad-${i}`,
      arguments: JSON.stringify({
        path: 'same-file',
        limit: 'bad',
        note: `${i}`,
      }),
    }
    assert.equal(guard.admit(call).verdict, 'allow')
    guard.recordExecution(call, invalidResult, false)
  }
  assert.equal(
    guard.admit({
      name: 'fixture.query',
      id: 'corrected',
      arguments: JSON.stringify({ path: 'same-file', limit: 1 }),
    }).verdict,
    'allow',
  )
})
