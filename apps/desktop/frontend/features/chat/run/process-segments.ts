import type { Message, ToolCall } from '@reflexion-os-studio/runtime-client'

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
  items: { message: Message; toolCalls: ToolCall[] }[]
  /** 段内是否有工具调用（用于折叠标题的动作摘要）。 */
  hasCalls: boolean
  /** 段内是否有思考（用于 collapsed 档在无工具时仍显示"已完成分析"）。 */
  hasReasoning: boolean
  /** 是否为本轮最后一段（DSH 用它决定是否跟随流式保持展开）。 */
  last: boolean
}

/**
 * 把过程条目切成多个 group（参考 DSH `TurnGroups.rebuild` 的 flush 规则）：
 * 一条**纯过程**消息并入当前段；一旦遇到带可见正文的消息就收口，
 * 该正文作为段与段之间的独立内容，不属于任何 group。
 *
 * 我们传入的条目里正文恒为空（最终消息的正文单独渲染），因此这里的
 * 分段边界由"是否有工具调用/思考"决定：
 * - 只有思考或工具 → 属于过程段；
 * - 完全没有内容 → 并入上一段（DSH 对不可见节点的处理）。
 */
export function splitProcessSegments(
  items: { message: Message; toolCalls: ToolCall[] }[],
  options: { reasoningOnlyIds?: ReadonlySet<string> } = {},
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
    const reasoningOnly =
      options.reasoningOnlyIds?.has(item.message.id) === true
    const reasoning = item.message.reasoning ?? ''
    const text = reasoningOnly ? '' : (item.message.content ?? '')
    const hasReasoning = reasoning !== ''
    const hasCalls = item.toolCalls.length > 0
    // DSH 规则：可见正文是"组外内容"，会切开两侧的过程行（flush）。
    // 该正文之后的过程行另起一组，形成"过程 / 正文 / 过程"的交错。
    if (text !== '') {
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
      if (hasReasoning || hasCalls) {
        current = open(item.message.id)
        current.items.push(item)
        if (hasReasoning) current.hasReasoning = true
        if (hasCalls) current.hasCalls = true
      }
      continue
    }
    // 既没有思考也没有工具：不可见边界，并入上一段（无上一段则忽略）。
    if (!hasReasoning && !hasCalls && !reasoningOnly) {
      if (current !== null) current.items.push(item)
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
