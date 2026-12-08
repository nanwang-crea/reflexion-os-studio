import { orderEditedFrames } from '../run/frame-edit.js'
import type { Store } from '../../store/index.js'
import type { SkillRegistry } from '../../skills/index.js'
import { requireSession, resolveSkillInvocation } from '../guards.js'
import {
  userContentParts,
  messageAttachmentIds,
} from '../context/image-parts.js'
import type { QueueService } from './queue.js'

export function updateQueuedMessage(
  store: Store,
  queues: QueueService,
  skills: SkillRegistry,
  sessionId: string,
  queueId: string,
  content: string,
  attachmentAssetIds?: string[],
) {
  const existing = queues.get(sessionId, queueId)
  if (!existing) return { item: null }
  const session = requireSession(store, sessionId)
  let ids = attachmentAssetIds ?? messageAttachmentIds(existing.params)
  const { providerId, model, mediaOptions } = existing.params
  const routing =
    providerId && model
      ? store.providerModels.get(providerId, model)?.routing
      : undefined
  if (
    attachmentAssetIds &&
    mediaOptions?.purpose === 'video' &&
    routing?.video?.imageSlots === 'frames'
  ) {
    ids = orderEditedFrames(
      messageAttachmentIds(existing.params) ?? [],
      attachmentAssetIds,
    )
  }
  userContentParts(store, sessionId, content, ids)
  const explicitSkillId = existing.params.skillId
  // 重解析并记录"生效的技能"：展示与出队执行口径一致
  // (显式 skillId 优先,否则按新内容识别斜杠)。
  const resolvedSkillId =
    resolveSkillInvocation(content, explicitSkillId, skills, session.projectId)
      .skill?.manifest.id ?? explicitSkillId
  const updated = queues.update(sessionId, queueId, {
    ...existing.params,
    content,
    attachmentAssetIds: ids,
    imageAssetIds: undefined,
    skillId: resolvedSkillId,
  })
  if (!updated) return { item: null }
  const item =
    queues.list(sessionId).find((entry) => entry.id === queueId) ?? null
  return { item }
}
