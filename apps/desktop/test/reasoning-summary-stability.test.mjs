// 覆盖缺口:思考折叠摘要必须随流式增长稳定推进。
//
// liveActivityDetail / latestReasoningDetail 决定活动行 `·` 之后实时推进的
// 那段文字。它们完全依赖纯文本,但"抖动"在真实流式增长中才看得出:同一段
// 思考每追加几个字符就要重新计算摘要,若取段规则不稳定(例如取首段、取全文
// 头 120 字),预览就会在追加过程中整体跳到另一段文字,直观表现是标签后的
// 摘要忽长忽短、忽前忽后。这里把"稳定"固化为可断言的单调性:
// 同一段落内追加只能让旧摘要成为新摘要的前缀,段落边界处才允许切换。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const output = mkdtempSync(join(tmpdir(), 'reasoning-summary-'))
process.on('exit', () => rmSync(output, { recursive: true, force: true }))
const outfile = join(output, 'summary.cjs')

await build({
  absWorkingDir: root,
  stdin: {
    contents: `
      import { createElement } from 'react'
      import { renderToStaticMarkup } from 'react-dom/server'
      import { ProcessGroup } from './frontend/features/chat/run/ProcessGroup'
      import { policyFor } from './frontend/hooks/ui/runDisplayMode'
      export const renderGroup = (props, mode) =>
        renderToStaticMarkup(createElement(ProcessGroup, { ...props, policy: policyFor(mode) }))
      export { reasoningSummary } from './frontend/features/chat/message/ReasoningBlock'
      export { latestReasoningDetail, liveActivityDetail } from './frontend/features/chat/run/run-live-detail'
    `,
    resolveDir: root,
  },
  bundle: true,
  format: 'cjs',
  platform: 'node',
  outfile,
})

const {
  reasoningSummary,
  latestReasoningDetail,
  liveActivityDetail,
  renderGroup,
} = (await import(pathToFileURL(outfile).href)).default

const item = (reasoning) => ({
  message: { id: 'm1', reasoning },
  toolCalls: [],
})
const policy = { liveProcessDetail: true }

test('折叠摘要在同一段落内追加时只向后扩展,不整体跳走', () => {
  const stream = [
    '先看',
    '先看目录',
    '先看目录结构',
    '先看目录结构,再决定读哪几个文件',
    '**先看目录结构**,再决定读哪几个文件',
  ]
  let previous = ''
  for (const text of stream) {
    const detail = latestReasoningDetail([item(text)], undefined)
    assert.ok(
      detail.startsWith(previous),
      `流式摘要应单调扩展:上一版 "${previous}" 不是新版 "${detail}" 的前缀`,
    )
    previous = detail
  }
  assert.equal(previous, '先看目录结构,再决定读哪几个文件')
})

test('折叠摘要取最后一个非空段落,尾部流式换行不清空预览', () => {
  assert.equal(
    latestReasoningDetail([item('第一段\n\n第二段')], undefined),
    '第二段',
  )
  // 流式正文常以空行结尾(下一段刚开始),此时仍应显示已有段落。
  assert.equal(latestReasoningDetail([item('正文\n\n')], undefined), '正文')
  assert.equal(latestReasoningDetail([item('')], undefined), '')
  assert.equal(latestReasoningDetail([], undefined), '')
})

test('流式缓存优先于落地文本,且长文本截断长度稳定', () => {
  const settled = item('第一段\n\n旧段落')
  assert.equal(
    latestReasoningDetail([settled], { m1: '第一段\n\n正在流式的新段落' }),
    '正在流式的新段落',
  )
  const long = latestReasoningDetail([item('x'.repeat(200))], undefined)
  // 截断上限 120 字符 + 省略号，长度固定，不随流式追加无限增长。
  assert.equal(long.length, 121)
  assert.ok(long.endsWith('…'))
})

test('思考摘要只在过程收起且非作答阶段出现', () => {
  const input = {
    policy,
    runActive: true,
    showProcessBody: false,
    phase: undefined,
    calls: [],
    items: [item('先看目录结构')],
    streamingReasoning: undefined,
  }
  assert.equal(liveActivityDetail(input), '先看目录结构')
  // 作答阶段:正文自己在流式出现,不再挂一段思考摘要。
  assert.equal(liveActivityDetail({ ...input, phase: 'answering' }), '')
  // 过程正文展开:过程区已有同样内容,摘要只是重复噪声。
  assert.equal(liveActivityDetail({ ...input, showProcessBody: true }), '')
  // 轮次结束:活动行不再显示"正在做什么"。
  assert.equal(liveActivityDetail({ ...input, runActive: false }), '')
  // 正在执行的工具优先于思考:用户更关心"现在在干什么"。
  assert.equal(
    liveActivityDetail({
      ...input,
      calls: [
        {
          id: 'c1',
          toolName: 'shell.execute',
          status: 'running',
          args: { command: 'pnpm lint' },
        },
      ],
    }).includes('pnpm lint'),
    true,
  )
})

test('activity summaries omit provider signatures, including partial tags', () => {
  assert.equal(
    latestReasoningDetail(
      [item('先分析<signature>opaque</signature>再确认<sig')],
      undefined,
    ),
    '先分析再确认',
  )
})

test('流式思考首行尚未换行时立即显示已有文本', () => {
  assert.equal(reasoningSummary('\n  正在读取文件', true), '正在读取文件')
  assert.equal(reasoningSummary('第一段\n\n下一段还在生成', true), '第一段')
})

test('标准模式收起工具组时，工具状态和思考入口同时可见', () => {
  const props = {
    segment: [
      {
        message: { id: 'm1', reasoning: '' },
        toolCalls: [
          {
            toolName: 'shell.execute',
            status: 'running',
            args: { command: 'pnpm lint' },
          },
        ],
      },
    ],
    groupIndex: 0,
    hasReasoning: true,
    runActive: true,
    live: true,
    activity: { phase: 'tool' },
    streamingReasoning: { m1: '这里是正在生成的思考' },
  }
  const standard = renderGroup(props, 'standard')
  assert.match(standard, /pnpm lint/)
  assert.match(standard, /aria-label="展开思考过程"/)
  assert.match(standard, /这里是正在生成的思考/)
  assert.doesNotMatch(standard, /class="run-process-body"/)
  assert.doesNotMatch(renderGroup(props, 'compact'), /展开思考过程/)
})
