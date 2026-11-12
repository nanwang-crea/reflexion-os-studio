import type { ToolCall } from '@reflexion-os-studio/runtime-client'
import type { RunDisplayPolicy } from '../../../hooks/ui/runDisplayMode'
import type { ProcessItem } from './RunProcess'
import { displayReasoningText } from '../message/reasoning-text'
import { toolLabel } from '../tools/labels'
import { summarizeToolArgs } from '../tools/summaries'

/** 活动行详情的最大字符数：一行内可读，超出截断。 */
const LIVE_DETAIL_MAX = 120

function truncate(text: string): string {
  return text.length > LIVE_DETAIL_MAX
    ? `${text.slice(0, LIVE_DETAIL_MAX)}…`
    : text
}

/**
 * 正在执行的工具摘要（"执行命令 · pnpm lint"）：优先于思考摘要，
 * 因为工具是用户最想知道的"现在在干什么"。
 */
export function runningToolDetail(calls: ToolCall[]): string {
  const running = calls.find((call) => call.status === 'running')
  if (running === undefined) return ''
  return [toolLabel(running), summarizeToolArgs(running)]
    .filter((part) => part !== '')
    .join(' · ')
}

/**
 * 标准档活动详情（参考 DSH `liveReasoningDetail`）：取最后一条仍在流式的
 * 思考，按最后一个非空段落压平并截断——即活动行 `·` 之后实时推进的文字。
 */
export function latestReasoningDetail(
  items: ProcessItem[],
  streamingReasoning: Record<string, string> | undefined,
): string {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const message = items[index].message
    const text = displayReasoningText(
      streamingReasoning?.[message.id] ?? message.reasoning ?? '',
    )
    if (text === '') continue
    const paragraphs = text.split(/\r?\n[\t ]*\r?\n/)
    for (let p = paragraphs.length - 1; p >= 0; p -= 1) {
      const detail = paragraphs[p]
        .replaceAll('**', '')
        .replace(/\s+/g, ' ')
        .trim()
      if (detail !== '') return truncate(detail)
    }
  }
  return ''
}

/**
 * 过程折叠时显示在活动行上的摘要：运行中优先工具、其次思考；否则为空。
 * 正文展开时返回空串——过程区里已有同样的内容，重复显示只是噪声。
 */
export function liveActivityDetail(input: {
  policy: RunDisplayPolicy
  runActive: boolean
  showProcessBody: boolean
  phase: string | undefined
  calls: ToolCall[]
  items: ProcessItem[]
  streamingReasoning: Record<string, string> | undefined
}): string {
  if (!input.policy.liveProcessDetail) return ''
  if (!input.runActive) return ''
  if (input.showProcessBody) return ''
  // 作答阶段正文自己会流式出现，不该再挂一段思考摘要。
  if (input.phase === 'answering') return ''
  const tool = runningToolDetail(input.calls)
  return tool !== ''
    ? tool
    : latestReasoningDetail(input.items, input.streamingReasoning)
}

/**
 * 思考折叠行要展示的完整思考文本：取最后一条带 reasoning 的消息
 * （运行中优先流式缓存）。
 *
 * 注意：这里**不**受 settledReasoningPreview 影响——该策略只决定折叠时
 * 是否附带摘要文字，思考行本身与展开后的全文永远可访问（DSH 同义）。
 */
export function settledReasoningText(input: {
  items: ProcessItem[]
  streamingReasoning: Record<string, string> | undefined
}): string {
  for (let index = input.items.length - 1; index >= 0; index -= 1) {
    const message = input.items[index].message
    const text = displayReasoningText(
      input.streamingReasoning?.[message.id] ?? message.reasoning ?? '',
    )
    if (text !== '') return text
  }
  return ''
}

/** Run 开始时间 → 毫秒时间戳；缺失或非法时返回 null。 */
export function parseRunStartedAt(
  value: string | null | undefined,
): number | null {
  if (value === null || value === undefined) return null
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : parsed
}
