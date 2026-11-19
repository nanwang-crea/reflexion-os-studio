import type {
  Message,
  Run,
  ToolCall,
} from '@reflexion-os-studio/runtime-client'
import type { ProcessItem } from './run/RunProcess'

export type ChatBlock =
  | { kind: 'plain'; item: ProcessItem }
  | {
      kind: 'run'
      runId: string
      /** 本轮全部 assistant 消息，按时间顺序；运行中保持原位，完成后由视图折叠过程。 */
      processItems: ProcessItem[]
      /** 收尾锚点（本轮最后一条消息）：提供最终回复与耗时/用量/重试等收尾信息。 */
      finalItem: ProcessItem | null
    }

export function computeRunDurationMs(
  run: Run | null,
  message: Message,
): number | null {
  const startedAt = run?.startedAt ?? message.createdAt
  const completedAt = run?.completedAt ?? message.completedAt
  if (startedAt === null || completedAt === null) return null
  const start = Date.parse(startedAt)
  const end = Date.parse(completedAt)
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null
  return end - start
}

export function isLastEditableUserMessage(
  message: Message,
  messages: Message[],
  runActive: boolean,
): boolean {
  if (message.role !== 'user') return false
  if (message.status === 'superseded' || runActive) return false
  const userMessages = messages.filter(
    (item) => item.role === 'user' && item.status !== 'superseded',
  )
  return userMessages.at(-1)?.id === message.id
}

/**
 * 按 Run 分组。
 *
 * 运行中 assistant 的每条消息都留在时间线原位，避免工具元数据到达时搬动正文。
 * 完成后视图将中途正文、工具和思考统一收进过程入口，最终回复留在入口下方；
 * `finalItem` 同时承载耗时/用量/失败/重试与滚动定位。
 *
 * 曾经这里把"最后一条无工具消息"从时间线抽出来、单独渲染在区块底部，导致模型
 * 每发起一次工具调用，刚流式输出的正文就从底部消失、跳回过程区（再次调工具又
 * 跳回），视觉上就是正文反复显示/消失。
 */
export function buildChatBlocks(
  messages: Message[],
  toolCallsByMessage: Map<string, ToolCall[]>,
): ChatBlock[] {
  const blocks: ChatBlock[] = []
  let runId: string | null = null
  let runMessages: ProcessItem[] = []

  const flushRun = (): void => {
    if (runId === null || runMessages.length === 0) return
    blocks.push({
      kind: 'run',
      runId,
      processItems: runMessages,
      finalItem: runMessages.at(-1) ?? null,
    })
    runId = null
    runMessages = []
  }

  for (const message of messages) {
    if (message.role === 'assistant' && message.runId !== null) {
      if (runId !== null && runId !== message.runId) flushRun()
      runId = message.runId
      runMessages.push({
        message,
        toolCalls: toolCallsByMessage.get(message.id) ?? [],
      })
      continue
    }
    flushRun()
    blocks.push({
      kind: 'plain',
      item: { message, toolCalls: toolCallsByMessage.get(message.id) ?? [] },
    })
  }
  flushRun()
  return blocks
}
