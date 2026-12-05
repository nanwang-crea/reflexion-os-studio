import type { Message } from '@reflexion-os-studio/runtime-client'
import { displayReasoningText } from '../message/reasoning-text'
import type { ProcessItem } from './RunProcess'

export function replyStreamingText(
  message: Message,
  streaming: Readonly<Record<string, string>>,
): string | undefined {
  return message.status === 'completed' ? undefined : streaming[message.id]
}

export function hasReplyContent(
  message: Message,
  streaming: Readonly<Record<string, string>>,
): boolean {
  const text = replyStreamingText(message, streaming)
  return (
    (text ?? message.content ?? '').trim() !== '' ||
    (message.parts?.some(
      (part) =>
        part.type === 'image' ||
        part.type === 'video' ||
        (text === undefined && part.type === 'resource_link'),
    ) ??
      false)
  )
}

/** 过程区的一段：过程行（可折叠）或夹在中间的过程正文（组外内容）。 */
export interface ProcessSegment {
  /**
   * group：可折叠的过程组；
   * text：夹在两个组之间的过程正文，始终可见、不参与折叠。
   */
  kind: 'group' | 'text'
  /** 段内条目的稳定 key（取首条消息 id）。 */
  key: string
  /** 该段的条目，顺序与转录一致。 */
  items: ProcessItem[]
  /** 段内是否有工具调用（用于折叠标题的动作摘要）。 */
  hasCalls: boolean
  /** 段内是否有思考（用于 collapsed 档在无工具时仍显示"已完成分析"）。 */
  hasReasoning: boolean
  /** 是否为本轮最后一段（DSH 用它决定是否跟随流式保持展开）。 */
  last: boolean
}

/** Visible replies split process groups and keep their message key as tools arrive. */
export function splitProcessSegments(
  items: ProcessItem[],
  streaming: Readonly<Record<string, string>> = {},
  streamingReasoning: Readonly<Record<string, string>> = {},
): ProcessSegment[] {
  const segments: ProcessSegment[] = []
  let current: ProcessSegment | null = null

  const open = (key: string): ProcessSegment => ({
    kind: 'group',
    key,
    items: [],
    hasCalls: false,
    hasReasoning: false,
    last: false,
  })

  const close = (): void => {
    if (current !== null && current.items.length > 0) segments.push(current)
    current = null
  }

  for (const item of items) {
    const reasoning =
      streamingReasoning[item.message.id] ?? item.message.reasoning ?? ''
    const hasReasoning = displayReasoningText(reasoning).trim() !== ''
    const hasCalls = item.toolCalls.length > 0
    const hasReply = hasReplyContent(item.message, streaming)
    if (hasReply) {
      close()
      // 带思考的过程正文：正文独立成段（始终可见），其思考仍归入附件组。
      segments.push({
        kind: 'text',
        key: `${item.message.id}:text`,
        items: [item],
        hasCalls,
        hasReasoning,
        last: false,
      })
    }
    if (!hasReasoning && !hasCalls) {
      if (!hasReply && current !== null) current.items.push(item)
      continue
    }
    if (current === null) current = open(item.message.id)
    current.items.push(item)
    if (hasReasoning) current.hasReasoning = true
    if (hasCalls) current.hasCalls = true
  }
  close()

  // last 只对过程组有意义：它标记"最新的可折叠组"，用于跟随运行状态。
  const lastGroupIndex = segments.map((s) => s.kind).lastIndexOf('group')
  return segments.map((segment, index) => ({
    ...segment,
    last: segment.kind === 'group' && index === lastGroupIndex,
  }))
}
