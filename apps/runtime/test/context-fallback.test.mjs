import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../dist/store/index.js'
import {
  CHECKPOINT_SCHEMA_VERSION,
  computeSourceHash,
} from '../dist/agent/context/context-checkpoint.js'
import {
  SUMMARY,
  provider,
  summaryResponse,
} from './context/checkpoint-fixtures.mjs'
import { ContextBuilder } from '../dist/agent/context/context.js'
import { estimateMessageTokens } from '@reflexion-os-studio/agent-core'

test('ContextBuilder.build trims immediately without waiting for checkpoint refresh', async () => {
  const store = new Store(
    mkdtempSync(join(tmpdir(), 'reflexion-ctx-fallback-')),
  )
  const project = store.projects.create({ name: 'p', folderPath: '/w' })
  const session = store.sessions.create(project.id)
  // 大段历史：确保远超极小预算，必然触发压缩路径。
  for (let i = 0; i < 12; i += 1) {
    store.messages.create({
      sessionId: session.id,
      runId: null,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `第 ${i} 轮：${'内容'.repeat(400)}`,
      status: 'completed',
    })
  }
  const builder = new ContextBuilder(store)
  const originalFetch = globalThis.fetch
  let requestReceived
  const received = new Promise((resolve) => {
    requestReceived = resolve
  })
  globalThis.fetch = async () => {
    requestReceived()
    return new Promise(() => {})
  }
  const provider = {
    baseUrl: 'http://checkpoint.invalid/v1',
    apiKey: 'k',
    model: 'm',
    contextBudget: 200,
    maxRetries: 0,
    timeoutMs: 5000,
  }
  const controller = new AbortController()
  const messages = await Promise.race([
    builder.build(session.id, '你是助手。', provider, controller.signal),
    new Promise((_, reject) =>
      setTimeout(
        () => reject(new Error('build waited for checkpoint refresh')),
        200,
      ),
    ),
  ])
  // 降级产物仍是合法消息序列：system 头 + 确定性裁剪后的最近窗口。
  assert.ok(Array.isArray(messages))
  assert.ok(messages.length > 0)
  assert.equal(messages[0].role, 'system')
  assert.match(messages[0].content, /助手/)
  await received
  controller.abort()
  globalThis.fetch = originalFetch
  store.close()
})

test('ContextBuilder.build reuses checkpoint and includes watermark suffix', async () => {
  const store = new Store(
    mkdtempSync(join(tmpdir(), 'reflexion-ctx-checkpoint-hit-')),
  )
  const project = store.projects.create({ name: 'p', folderPath: '/w' })
  const session = store.sessions.create(project.id)
  for (let i = 0; i < 16; i += 1) {
    store.messages.create({
      sessionId: session.id,
      runId: null,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `消息-${i}-${'内容'.repeat(300)}`,
      status: 'completed',
    })
  }
  const messages = store.messages.listBySession(session.id)
  const prefixFrames = messages.slice(0, 8).map((message) => ({
    kind: message.role === 'user' ? 'user' : 'assistant_text',
    content: message.content,
  }))
  const { computeSourceHash } =
    await import('../dist/agent/context/context-checkpoint.js')
  store.contextCheckpoints.upsert({
    sessionId: session.id,
    throughMessageId: messages[7].id,
    sourceHash: computeSourceHash(prefixFrames),
    summary: {
      goal: '复用既有摘要',
      constraints: [],
      decisions: [],
      completed: [],
      pending: [],
      toolFacts: [],
      knownErrors: [],
    },
    tokenEstimate: 10,
    model: 'm',
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
  })

  const result = await new ContextBuilder(store).build(
    session.id,
    '你是助手。',
    {
      baseUrl: 'http://127.0.0.1:1',
      apiKey: 'k',
      model: 'm',
      contextBudget: 5000,
      maxRetries: 0,
    },
    new AbortController().signal,
  )
  const text = result.map((message) => message.content).join('\n')
  assert.match(text, /复用既有摘要/)
  assert.doesNotMatch(text, /消息-0-/)
  assert.match(text, /消息-8-/)
  assert.match(text, /消息-15-/)
  store.close()
})

test('ContextBuilder.buildIsolated injects only child system prompt and task history', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'reflexion-ctx-isolated-data-'))
  const workspace = mkdtempSync(join(tmpdir(), 'reflexion-ctx-isolated-work-'))
  writeFileSync(join(workspace, 'AGENTS.md'), 'must-not-enter-child-context')
  const store = new Store(dataDir)
  const project = store.projects.create({ name: 'p', folderPath: workspace })
  const session = store.sessions.create(project.id)
  store.messages.create({
    sessionId: session.id,
    runId: null,
    role: 'user',
    content: 'bounded child task',
    status: 'completed',
  })

  const messages = new ContextBuilder(store).buildIsolated(
    session.id,
    'child-system',
  )

  assert.deepEqual(messages, [
    { role: 'system', content: 'child-system' },
    { role: 'user', content: 'bounded child task' },
  ])
  assert.doesNotMatch(JSON.stringify(messages), /must-not-enter-child-context/)
  store.close()
})

for (const field of ['constraints', 'knownErrors']) {
  test(`a checkpoint containing only ${field} is reused without another summary request`, async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'reflexion-ctx-only-'))
    const store = new Store(root)
    t.after(() => store.close())
    const session = store.sessions.create(null)
    for (let i = 0; i < 16; i++)
      store.messages.create({
        sessionId: session.id,
        runId: null,
        role: i % 2 ? 'assistant' : 'user',
        content: `message-${i}-${'内容'.repeat(300)}`,
        status: 'completed',
      })
    const saved = store.messages.listBySession(session.id)
    const prefix = saved.slice(0, 8).map((message) => ({
      kind: message.role === 'user' ? 'user' : 'assistant_text',
      content: message.content,
    }))
    const { computeSourceHash } =
      await import('../dist/agent/context/context-checkpoint.js')
    store.contextCheckpoints.upsert({
      sessionId: session.id,
      throughMessageId: saved[7].id,
      sourceHash: computeSourceHash(prefix),
      summary: {
        goal: null,
        constraints: [],
        decisions: [],
        completed: [],
        pending: [],
        toolFacts: [],
        knownErrors: [],
        [field]: ['preserved-important-context'],
      },
      tokenEstimate: 10,
      model: 'm',
      schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    })
    let requests = 0
    const fetch = globalThis.fetch
    globalThis.fetch = async () => {
      requests++
      throw new Error('checkpoint should have been reused')
    }
    t.after(() => {
      globalThis.fetch = fetch
    })
    const result = await new ContextBuilder(store).build(
      session.id,
      'system',
      {
        baseUrl: 'https://mock.invalid',
        apiKey: 'test',
        model: 'm',
        contextBudget: 5000,
        maxRetries: 0,
      },
      new AbortController().signal,
    )
    assert.match(result[0].content, /preserved-important-context/)
    assert.equal(requests, 0)
  })
}

test('buildIsolated bounds child history when a provider budget is supplied', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'reflexion-ctx-isolated-budget-'))
  const workspace = mkdtempSync(join(tmpdir(), 'reflexion-ctx-isolated-bw-'))
  const store = new Store(dataDir)
  const project = store.projects.create({ name: 'p', folderPath: workspace })
  const session = store.sessions.create(project.id)
  for (let i = 0; i < 30; i += 1) {
    store.messages.create({
      sessionId: session.id,
      runId: null,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `第${i}轮：${'内容'.repeat(300)}`,
      status: 'completed',
    })
  }
  const messages = new ContextBuilder(store).buildIsolated(
    session.id,
    'child-system',
    { baseUrl: 'http://x', apiKey: 'k', model: 'm', contextBudget: 1200 },
  )
  assert.equal(messages[0].content, 'child-system')
  assert.ok(messages.length < 31, 'child history must be bounded')
  assert.ok(
    messages.some(
      (message) =>
        message.role === 'user' && message.content.includes('第28轮'),
    ),
    'latest child task must survive trimming',
  )
  assert.ok(estimateMessageTokens(messages) <= 1200)
  store.close()
})

for (const change of ['none', 'edit-base', 'newer-checkpoint']) {
  test(`budget pressure refreshes a single stable frame and honors ${change}`, async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'reflexion-checkpoint-pressure-'))
    const store = new Store(root)
    t.after(() => {
      store.close()
      rmSync(root, { recursive: true, force: true })
    })
    const session = store.sessions.create(null)
    const append = (content) =>
      store.messages.create({
        sessionId: session.id,
        runId: null,
        role: 'user',
        content,
        status: 'completed',
      })
    const base = append('原任务')
    const correction = append(
      '用户纠正：保留当前导出格式。' + '附录'.repeat(1200),
    )
    for (let index = 0; index < 8; index++) append(`后续消息 ${index}`)
    const save = (throughMessageId, goal) =>
      store.contextCheckpoints.upsert({
        sessionId: session.id,
        throughMessageId,
        sourceHash: computeSourceHash([{ kind: 'user', content: goal }]),
        summary: { ...SUMMARY, goal },
        tokenEstimate: 10,
        model: 'm',
        schemaVersion: CHECKPOINT_SCHEMA_VERSION,
      })
    save(base.id, '原任务')

    const response = Promise.withResolvers()
    const started = Promise.withResolvers()
    const finished = Promise.withResolvers()
    const fetch = t.mock.method(globalThis, 'fetch', (_url, init) => {
      started.resolve(JSON.stringify(JSON.parse(init.body).messages))
      return response.promise
    })
    const messages = await new ContextBuilder(store).build(
      session.id,
      'system',
      { ...provider, contextBudget: 400 },
      new AbortController().signal,
      [],
      (stage) => {
        if (stage === 'done') finished.resolve()
      },
    )
    assert.equal(fetch.mock.callCount(), 1)
    assert.doesNotMatch(
      messages.map((message) => message.content).join('\n'),
      /保留当前导出格式/,
    )
    assert.match(await started.promise, /保留当前导出格式/)
    if (change === 'edit-base') {
      store.messages.finalize(base.id, '用户修改了原任务', 'completed', '')
      assert.equal(store.contextCheckpoints.get(session.id), null)
    }
    if (change === 'newer-checkpoint') save(correction.id, '较新的摘要')
    response.resolve(
      summaryResponse(
        JSON.stringify({
          ...SUMMARY,
          goal: '保留当前导出格式',
        }),
      ),
    )
    await finished.promise

    const saved = store.contextCheckpoints.get(session.id)
    if (change === 'edit-base') assert.equal(saved, null)
    else {
      assert.equal(saved.throughMessageId, correction.id)
      assert.equal(
        saved.summary.goal,
        change === 'none' ? '保留当前导出格式' : '较新的摘要',
      )
    }
  })
}
