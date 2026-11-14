import {
  boundFramesForModel,
  type ContextFrame,
  type ModelMessage,
} from '@reflexion-os-studio/agent-core'
import type { ContextCheckpointSummary } from '@reflexion-os-studio/contracts'
import type { ContextCheckpointRow } from '../../../store/agents/contextCheckpoints.js'
import type { Store } from '../../../store/index.js'
import {
  framesToValidatedMessages,
  reconstructSessionFramesWithIds,
} from '../context-frames.js'
import { CHECKPOINT_SCHEMA_VERSION } from './source.js'
import { sanitizeSummary } from './summary.js'
import { formatCheckpointBlock } from './format.js'

/** 有效 checkpoint 的水位后缀 + 后台增量刷新所需元数据。 */
export interface CheckpointTail {
  messages: ModelMessage[]
  /** 水位之后、最近窗口之前的稳定帧（可安全追加进摘要）。 */
  stableFrames: ContextFrame[]
  stableIds: (string | null)[]
  /** 新 checkpoint 的水位（稳定帧最后一条来源消息）。 */
  throughMessageId: string | null
  /** 摘要读取时的原始行，提交时重新校验。 */
  baseCheckpoint: ContextCheckpointRow & { throughMessageId: string }
  /** 稳定前缀达到刷新阈值或受到请求预算裁剪。 */
  refreshDue: boolean
}

/**
 * 有效 checkpoint 直接读取水位后的后缀，不再全量重建历史。
 * 前缀正确性由 messages/tool_calls 上的 SQLite 触发器保证：任何水位之前
 * 的增删改都会删除该 checkpoint；这里只校验 schema、水位存在性与摘要结构。
 * `stableFrames` 供后台把水位继续前移。
 */
export function readCheckpointTail(
  store: Store,
  sessionId: string,
  systemPrompt: string,
  budget: number,
  keep: number,
): CheckpointTail | null {
  const checkpoint = store.contextCheckpoints.get(sessionId)
  if (
    !checkpoint?.throughMessageId ||
    checkpoint.schemaVersion !== CHECKPOINT_SCHEMA_VERSION
  )
    return null
  const watermark = store.messages.get(checkpoint.throughMessageId)
  if (
    !watermark ||
    watermark.sessionId !== sessionId ||
    watermark.status === 'superseded'
  )
    return null
  let summary: ContextCheckpointSummary
  try {
    summary = sanitizeSummary(checkpoint.summary)
  } catch {
    return null
  }
  const tail = reconstructSessionFramesWithIds(store, sessionId, systemPrompt, {
    after: checkpoint.throughMessageId,
  })
  const body = tail.frames.slice(1)
  const bodyIds = tail.messageIds.slice(1)
  const keepCount = Math.min(keep, body.length)
  const stableFrames = body.slice(0, body.length - keepCount)
  const stableIds = bodyIds.slice(0, stableFrames.length)
  const throughMessageId =
    [...stableIds].reverse().find((id) => id !== null) ?? null
  const bounded = boundFramesForModel(
    [
      {
        kind: 'system',
        content: `${systemPrompt}\n\n${formatCheckpointBlock(summary)}`,
      },
      ...body,
    ],
    budget,
    keep,
  )
  return {
    messages: framesToValidatedMessages(bounded),
    stableFrames,
    stableIds,
    throughMessageId,
    baseCheckpoint: {
      ...checkpoint,
      throughMessageId: checkpoint.throughMessageId,
    },
    refreshDue:
      stableFrames.length >= keep ||
      // 原样保留的 Frame 引用不变，折叠或缩短的 Frame 会被替换。
      stableFrames.some((frame) => !bounded.includes(frame)),
  }
}
