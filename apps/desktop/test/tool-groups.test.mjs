import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { build } from 'esbuild'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const output = mkdtempSync(join(tmpdir(), 'tool-groups-'))
after(() => rmSync(output, { recursive: true, force: true }))
const outfile = join(output, 'groups.mjs')
await build({
  absWorkingDir: root,
  stdin: {
    contents: `
      import { createElement } from 'react'
      import { renderToStaticMarkup } from 'react-dom/server'
      import { RunBlock } from './frontend/features/chat/run/RunBlock'
      export { buildChatBlocks } from './frontend/features/chat/chat-blocks'
      export const renderRun = props => renderToStaticMarkup(createElement(RunBlock, props))
      import { RunProcess } from './frontend/features/chat/run/RunProcess'
      export { groupToolCalls, describeToolGroup } from './frontend/features/chat/message/tool-groups'
      export const render = props => renderToStaticMarkup(createElement(RunProcess, props))
    `,
    resolveDir: root,
  },
  bundle: true,
  jsx: 'automatic',
  format: 'esm',
  platform: 'node',
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  outfile,
})
const {
  groupToolCalls,
  describeToolGroup,
  render,
  renderRun,
  buildChatBlocks,
} = await import(pathToFileURL(outfile).href)
const call = (id, toolName, path, status = 'completed', errorCode = null) => ({
  id,
  toolName,
  args: { path },
  status,
  errorCode,
  output: null,
  result: null,
})

test('active, failed, approval and cancelled calls stay outside groups', () => {
  for (const status of [
    'running',
    'pending',
    'awaiting_approval',
    'awaiting_user_input',
    'failed',
    'cancelled',
  ]) {
    const groups = groupToolCalls([
      call('1', 'file.read', 'a'),
      call('2', 'file.read', 'b'),
      call('3', 'file.read', 'c', status),
      call('4', 'file.read', 'd'),
    ])
    assert.deepEqual(
      groups.map((group) => group.kind),
      ['read', 'single', 'single'],
    )
  }
  assert.equal(
    groupToolCalls([call('1', 'file.read', 'a', 'completed', 'ERROR')])[0].kind,
    'single',
  )
})

test('summaries count unique files and repeated edits', () => {
  const reads = groupToolCalls([
    call('1', 'file.read', 'a'),
    call('2', 'file.read', 'a'),
    call('3', 'file.grep', 'b'),
  ])
  assert.equal(describeToolGroup(reads[0]), '查看了 1 个文件 · 搜索了 1 次')
  const edits = groupToolCalls([
    call('1', 'file.edit', 'a'),
    call('2', 'file.edit', 'a'),
  ])
  assert.equal(describeToolGroup(edits[0]), '已修改 a · 2 次操作')
})

test('invisible message boundaries merge but commentary separates groups', () => {
  const item = (id, content, calls) => ({
    message: { id, content, reasoning: '' },
    toolCalls: calls,
  })
  const props = { streaming: {}, streamingReasoning: {}, runActive: false }
  const first = item('1', '', [call('1', 'file.read', 'a')])
  const last = item('3', '', [call('3', 'file.read', 'b')])
  assert.match(render({ ...props, items: [first, last] }), /查看了 2 个文件/)
  const separated = renderRun({
    ...props,
    runActive: true,
    processItems: [first, item('2', '调查完成', []), last],
    finalItem: null,
    delegations: [],
    runDurationMs: null,
    runUsage: null,
    canRetry: false,
    onRetry() {},
    projectId: 'p',
  })
  assert.doesNotMatch(separated, /查看了 2 个文件/)
  assert.match(separated, /调查完成/)
})

test('reasoning preview keeps the newest thought right after the label', () => {
  const props = { streaming: {}, streamingReasoning: {}, runActive: false }
  const renderReasoning = (reasoning) =>
    render({
      ...props,
      items: [{ message: { id: '1', content: '', reasoning }, toolCalls: [] }],
    })
  const preview = (html) =>
    html.match(/class="reasoning-preview">([\s\S]*?)<\/span>/)[1]
  assert.equal(
    preview(renderReasoning('先看看\n现有实现。')),
    '先看看 现有实现。',
  )
  const html = renderReasoning('旧内容。'.repeat(200) + '最新结论在这里。')
  const truncated = preview(html)
  assert.ok(
    truncated.startsWith('…'),
    'omitted head is marked with an ellipsis',
  )
  assert.ok(
    truncated.endsWith('最新结论在这里。'),
    'preview keeps the newest reasoning tail',
  )
  assert.ok(
    truncated.length <= 161,
    `preview stays short, got ${truncated.length}`,
  )
  // 预览靠 dir=rtl + 撑满整行会把文字推到行末，与标签之间留大段空白。
  assert.doesNotMatch(html, /dir="rtl"/)
})

test('consecutive commands, web, directories and skills collapse without inferring outcomes', () => {
  for (const [tool, kind, label] of [
    ['shell.execute', 'command', '执行了 2 条命令'],
    ['web.fetch', 'web', '抓取了 2 次网页'],
    ['file.mkdir', 'directory', '完成了 2 次目录创建'],
    ['skill.use', 'skill', '加载了 2 次技能'],
  ]) {
    const groups = groupToolCalls([call('1', tool, 'a'), call('2', tool, 'b')])
    assert.equal(groups.length, 1)
    assert.equal(groups[0].kind, kind)
    assert.equal(describeToolGroup(groups[0]), label)
    assert.equal(groupToolCalls([call('1', tool, 'a')])[0].kind, 'single')
    for (const status of [
      'running',
      'failed',
      'cancelled',
      'awaiting_approval',
    ]) {
      const interrupted = groupToolCalls([
        call('1', tool, 'a'),
        call('2', tool, 'b', status),
        call('3', tool, 'c'),
      ])
      assert.deepEqual(
        interrupted.map((group) => group.kind),
        ['single', 'single', 'single'],
      )
    }
  }
})

test('operation changes, deletions and moves break aggregation', () => {
  const groups = groupToolCalls([
    call('1', 'shell.execute', 'a'),
    call('2', 'shell.execute', 'b'),
    call('3', 'file.delete', 'c'),
    call('4', 'file.move', 'd'),
    call('5', 'web.fetch', 'e'),
    call('6', 'web.fetch', 'f'),
    call('7', 'file.write', 'g'),
    call('8', 'file.edit', 'g'),
  ])
  assert.deepEqual(
    groups.map((group) => group.kind),
    ['command', 'single', 'single', 'web', 'edit'],
  )
  assert.equal(describeToolGroup(groups.at(-1)), '已修改 g · 2 次操作')
})

test('successful time lookup is kept in collapsed auxiliary details', () => {
  const props = {
    streaming: {},
    streamingReasoning: {},
    runActive: false,
    items: [
      {
        message: { id: 'm', content: '', reasoning: '' },
        toolCalls: [call('1', 'get_current_time', '')],
      },
    ],
  }
  const html = render(props)
  assert.match(html, /<details class="tool-trace-group time"/)
  assert.match(html, /辅助操作/)
  assert.match(html, /获取时间/)
  assert.equal(
    groupToolCalls([call('1', 'get_current_time', '', 'failed')])[0].kind,
    'single',
  )
})

test('final answer stays unique in the timeline while completed message streaming buffers are retained', () => {
  const finalMessage = {
    id: 'final',
    role: 'assistant',
    runId: 'r',
    status: 'completed',
    content: 'UniqueAnswer',
    reasoning: 'UniqueThought',
    parts: [],
  }
  const messages = [
    { id: 'tool', role: 'assistant', runId: 'r', content: '', reasoning: '' },
    finalMessage,
  ]
  const blocks = buildChatBlocks(
    messages,
    new Map([['tool', [call('read', 'file.read', 'a')]]]),
  )
  assert.equal(blocks.length, 1)
  const block = blocks[0]
  assert.equal(block.finalItem.message.id, 'final')
  // 正文不再从时间线抽出：整轮消息（含最终回复）都在 processItems 原位渲染。
  assert.deepEqual(
    block.processItems.map((item) => item.message.id),
    ['tool', 'final'],
  )
  for (const streaming of [{}, { final: 'StaleAnswer' }, { final: '' }]) {
    const html = renderRun({
      ...block,
      delegations: [],
      runActive: true,
      streaming,
      streamingReasoning: { final: 'UniqueThought' },
      runDurationMs: null,
      runUsage: null,
      runStatus: 'completed',
      canRetry: false,
      onRetry() {},
      projectId: 'p',
    })
    assert.equal((html.match(/UniqueAnswer/g) ?? []).length, 1)
    assert.doesNotMatch(html, /StaleAnswer/)
    assert.equal((html.match(/UniqueThought/g) ?? []).length, 1)
  }
})

test('failed tool-only runs retain retry even after the model turn completed', () => {
  for (const status of ['failed', 'completed']) {
    const [block] = buildChatBlocks(
      [
        {
          id: 'tool',
          role: 'assistant',
          runId: 'r',
          status,
          content: '',
          reasoning: '',
        },
      ],
      new Map([['tool', [call('read', 'file.read', 'a', 'failed')]]]),
    )
    const html = renderRun({
      ...block,
      delegations: [],
      runActive: false,
      streaming: {},
      streamingReasoning: {},
      runDurationMs: null,
      runUsage: null,
      runStatus: 'failed',
      canRetry: true,
      onRetry() {},
      projectId: 'p',
    })
    assert.match(html, /class="assistant-retry"/)
    assert.doesNotMatch(html, /class="run-reply"/)
  }
})

test('failed grouped runs show one outcome after the reply and retain each activity label', () => {
  const read = {
    message: { id: 'read', content: '', reasoning: '' },
    toolCalls: [call('read', 'file.read', 'a')],
  }
  const reply = {
    message: { id: 'reply', content: '正在核对结果', reasoning: '' },
    toolCalls: [],
  }
  const command = {
    message: { id: 'command', content: '', reasoning: '' },
    toolCalls: [call('command', 'shell.execute', '')],
  }
  const html = renderRun({
    processItems: [read, reply, command],
    finalItem: command,
    delegations: [],
    runActive: false,
    streaming: {},
    streamingReasoning: {},
    runDurationMs: 12000,
    runUsage: null,
    runStatus: 'failed',
    canRetry: false,
    onRetry() {},
    projectId: 'p',
  })
  assert.equal((html.match(/运行失败/g) ?? []).length, 1)
  assert.equal((html.match(/用时 12 秒/g) ?? []).length, 1)
  assert.ok(html.indexOf('已读取文件') < html.indexOf('正在核对结果'))
  assert.ok(html.indexOf('正在核对结果') < html.indexOf('执行了命令'))
  assert.ok(html.indexOf('执行了命令') < html.indexOf('运行失败'))
})

test('process commentary resource links use the same controlled file routing as final answers', () => {
  const html = renderRun({
    processItems: [
      {
        message: {
          id: 'process',
          content: '[file](workspace:///src/a.ts#L3)',
          reasoning: '',
        },
        toolCalls: [],
      },
    ],
    finalItem: null,
    delegations: [],
    runActive: true,
    streaming: {},
    streamingReasoning: {},
    runDurationMs: null,
    runUsage: null,
    runStatus: 'completed',
    canRetry: false,
    onRetry() {},
    onResourceClick() {},
    projectId: 'p',
  })
  assert.match(
    html,
    /<button[^>]*class="md-resource md-resource-workspaceFile"/,
  )
  assert.doesNotMatch(html, /href="workspace:/)
})

test('historical final messages repair proven line fragments during rendering', () => {
  for (const [source, expected] of [
    ['src/a.ts#L3-L5', 'workspace://p/src/a.ts#L3'],
    ['src/a.ts%23L3-L5', 'workspace://p/src/a.ts%23L3-L5'],
  ]) {
    const item = {
      message: {
        id: 'final',
        status: 'completed',
        reasoning: '',
        content: `[file](${source})`,
        parts: [
          {
            type: 'resource_link',
            label: 'file',
            link: {
              kind: 'workspaceFile',
              projectId: 'p',
              path: 'src/a.ts#L3-L5',
              uri: 'workspace://p/src/a.ts%23L3-L5',
            },
          },
        ],
      },
      toolCalls: [],
    }
    const html = renderRun({
      processItems: [item],
      finalItem: item,
      delegations: [],
      runActive: false,
      streaming: {},
      streamingReasoning: {},
      runDurationMs: null,
      runUsage: null,
      runStatus: 'completed',
      canRetry: false,
      onRetry() {},
      onResourceClick() {},
      projectId: 'p',
    })
    assert.ok(html.includes(`title="${expected}"`))
    assert.match(html, /class="md-resource md-resource-workspaceFile"/)
  }
})

test('browser traces distinguish real search navigation from source reads', () => {
  const html = render({
    items: [
      {
        message: { id: 'browser', content: '', reasoning: '' },
        toolCalls: [
          {
            ...call('search', 'browser.navigate', ''),
            args: { url: 'https://www.google.com/search?q=public%20topic' },
          },
          {
            ...call('open', 'browser.navigate', ''),
            args: { url: 'https://example.com/article' },
          },
          { ...call('read', 'browser.read', ''), args: {} },
        ],
      },
    ],
    streaming: {},
    streamingReasoning: {},
    runActive: false,
  })
  assert.match(html, /搜索网页/)
  assert.match(html, /打开网页/)
  assert.match(html, /读取网页/)
  const other = render({
    items: [
      {
        message: { id: 'other', content: '', reasoning: '' },
        toolCalls: [
          {
            ...call('other', 'browser.navigate', ''),
            args: { url: 'https://www.google.com.example.org/search?q=test' },
          },
        ],
      },
    ],
    streaming: {},
    streamingReasoning: {},
    runActive: false,
  })
  assert.doesNotMatch(other, /搜索网页/)
})

test('group expansion contains canonical text results without nested call disclosures', () => {
  const html = render({
    items: [
      {
        message: { id: 'group', content: '', reasoning: '' },
        toolCalls: ['a', 'b'].map((path) => ({
          ...call(path, 'file.read', path),
          output: { content: '正文 ' + path },
        })),
      },
    ],
    streaming: {},
    streamingReasoning: {},
    runActive: false,
  })
  assert.match(html, /正文 a/)
  assert.match(html, /正文 b/)
  assert.doesNotMatch(html, /aria-expanded/)
})

test('failed and cancelled calls keep explicit status text outside groups', () => {
  const html = render({
    items: [
      {
        message: { id: 'terminal', content: '', reasoning: '' },
        toolCalls: [
          call('f', 'file.read', 'a', 'failed'),
          call('c', 'file.read', 'b', 'cancelled'),
        ],
      },
    ],
    streaming: {},
    streamingReasoning: {},
    runActive: false,
  })
  assert.match(html, /trace-status">失败/)
  assert.match(html, /trace-status">已取消/)
})

test('search summaries show the expression and scope while keeping full parameters in details', () => {
  const html = render({
    items: [
      {
        message: { id: 'search', content: '', reasoning: '' },
        toolCalls: [
          {
            ...call('grep', 'file.grep', ''),
            args: {
              pattern: 'reasoning',
              glob: 'apps/runtime/**/*.ts',
              maxResults: 50,
            },
          },
        ],
      },
    ],
    streaming: {},
    streamingReasoning: {},
    runActive: false,
  })
  assert.match(html, /reasoning · apps\/runtime\/\*\*\/\*\.ts/)
  assert.doesNotMatch(html, /maxResults/)
})
