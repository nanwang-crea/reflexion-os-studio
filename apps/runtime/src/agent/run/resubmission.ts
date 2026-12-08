import { orderEditedFrames } from './frame-edit.js'
import { resolveMediaOptions } from './media-options.js'
import type {
  ContentPart,
  MessageEditResendParams,
  PermissionPreset,
  RunRetryParams,
} from '@reflexion-os-studio/contracts'
import { RunEventEmitter, type EventNotifier } from '../../events.js'
import type { Store } from '../../store/index.js'
import type { SkillRegistry } from '../../skills/index.js'
import { CommandError } from '../errors.js'
import { createPendingAssistantMessage, type RunLauncher } from '../launcher.js'
import { DEFAULT_PRESET, resolveInputPreset } from '../permissions/index.js'
import { resolveProvider, resolveSampling } from '../provider-resolver.js'
import {
  userContentParts,
  messageAttachmentIds,
} from '../context/image-parts.js'
import {
  requireSession,
  requireIdleSession,
  resolveSkillInvocation,
} from '../guards.js'

/** 新建替代 Run，保留历史重试链与编辑重发语义。 */
export class RunResubmissionService {
  constructor(
    private readonly store: Store,
    private readonly notifier: EventNotifier,
    private readonly skills: SkillRegistry,
    private readonly launch: (
      input: Omit<Parameters<RunLauncher['launch']>[0], 'childRunStarter'>,
    ) => void,
    /** 读取该 Run 记录的档位（同一进程内一直有效），供重试延续。 */
    private readonly presetOf: (runId: string) => PermissionPreset = () =>
      DEFAULT_PRESET,
  ) {}

  startRetry(params: RunRetryParams): {
    messageId: string
    runId: string
    retryOfRunId: string
  } {
    const original = this.store.runs.get(params.runId)
    if (!original) {
      throw new CommandError(
        'invalid_request',
        `run not found: ${params.runId}`,
      )
    }
    if (original.status === 'created' || original.status === 'running') {
      throw new CommandError('invalid_request', '原 Run 仍在进行中，无法重试')
    }
    const originalSession = requireSession(this.store, original.sessionId)
    const { profile, apiKey, model } = resolveProvider(
      this.store,
      params.providerId ?? original.providerId ?? undefined,
      params.model ??
        (params.providerId === undefined ||
        params.providerId === original.providerId
          ? (original.model ?? undefined)
          : undefined),
      params.reasoningEffort,
      params.mediaOptions?.purpose ??
        ((params.providerId === undefined ||
          params.providerId === original.providerId) &&
        (params.model === undefined || params.model === original.model)
          ? original.mediaOptions?.purpose
          : undefined),
    )
    requireIdleSession(this.store, original.sessionId)
    const mediaOptions = resolveMediaOptions(
      profile,
      model,
      params.mediaOptions,
      original,
    )

    const { run, assistantMessage } = this.store.transaction(() => {
      const run = this.store.runs.replaceWithRetry(
        original.id,
        {
          sessionId: original.sessionId,
          providerId: profile.id,
          model,
          mediaOptions,
          skillId: original.skillId,
          agentTemplateId: original.agentTemplateId,
          planId: original.planId,
          planStepId: original.planStepId,
        },
        this.store.messages,
      )
      this.store.sessions.touch(original.sessionId)
      const assistantMessage = createPendingAssistantMessage(
        this.store,
        original.sessionId,
        run,
      )
      return { run, assistantMessage }
    })

    const emitter = new RunEventEmitter(run.id, this.notifier)
    emitter.next({ type: 'run.started', run })
    emitter.next({ type: 'message.created', message: assistantMessage })
    this.launch({
      run,
      session: originalSession,
      profile,
      apiKey,
      model,
      sampling: resolveSampling(profile),
      // 重试不改变用户选择的档位：优先本次命令带来的档位快照，
      // 其次沿用原 Run 记下的档位，最后才兜底最窄日常档。
      permissionPreset: params.permissionPreset ?? this.presetOf(original.id),
      defaultChildTemplateId: original.agentTemplateId ?? undefined,
      skill:
        original.skillId === null
          ? null
          : this.skills.get(original.skillId, originalSession.projectId),
      assistantMessage,
      emitter,
    })

    return {
      messageId: assistantMessage.id,
      runId: run.id,
      retryOfRunId: original.id,
    }
  }

  /** 编辑最后一条用户消息并重发。
   * 产品语义：替换最后一条 user（标记旧 user+assistant 为 superseded），
   * 以新内容作为新一轮发送；与 run.retry 区分（retry 同文案重跑，不改 user）。
   * 会话有进行中的 Run → invalid_request（「请先停止当前回复」）。
   * 排队中的消息继续只走 QueueBar，不走本命令。
   */
  startEditResend(params: MessageEditResendParams) {
    const session = requireSession(this.store, params.sessionId)
    requireIdleSession(this.store, params.sessionId)
    const content = params.content.trim()
    const messages = this.store.messages.listBySession(params.sessionId)
    const lastUserMessage = [...messages]
      .reverse()
      .find((message) => message.role === 'user')
    if (!lastUserMessage || lastUserMessage.id !== params.messageId) {
      throw new CommandError('invalid_request', '只能编辑最后一条用户消息')
    }
    const ids = messageAttachmentIds(params)
    // Omission preserves persisted attachments; [] explicitly removes them.
    let parts: ContentPart[] =
      ids === undefined
        ? [
            ...(content ? [{ type: 'text' as const, text: content }] : []),
            ...lastUserMessage.parts.filter(
              (part) => part.type === 'image' || part.type === 'file',
            ),
          ]
        : userContentParts(this.store, params.sessionId, content, ids)
    if (parts.length === 0) {
      throw new CommandError('invalid_request', '消息内容或附件不能为空')
    }
    const replacedRunIds: string[] = []
    let replacedRun = lastUserMessage.runId
      ? this.store.runs.get(lastUserMessage.runId)
      : null
    let latestRun = replacedRun
    while (replacedRun) {
      latestRun = replacedRun
      replacedRunIds.push(replacedRun.id)
      replacedRun = replacedRun.supersededByRunId
        ? this.store.runs.get(replacedRun.supersededByRunId)
        : null
    }
    const { skill } = resolveSkillInvocation(
      content,
      params.skillId,
      this.skills,
      session.projectId,
    )
    const { profile, apiKey, model } = resolveProvider(
      this.store,
      params.providerId,
      params.model,
      params.reasoningEffort,
      params.mediaOptions?.purpose,
      content,
    )
    if (
      ids &&
      profile.mediaRoute?.imageSlots === 'frames' &&
      latestRun?.mediaOptions?.purpose === 'video'
    ) {
      const ordered = orderEditedFrames(
        lastUserMessage.parts
          .filter((part) => part.type === 'image')
          .map((part) => part.assetId),
        ids,
      )
      if (ordered !== ids)
        parts = userContentParts(this.store, params.sessionId, content, ordered)
    }
    const sampling = resolveSampling(profile)
    const mediaOptions = resolveMediaOptions(
      profile,
      model,
      params.mediaOptions,
      latestRun,
    )
    const { newRun, newUserMessage, newAssistantMessage } =
      this.store.transaction(() => {
        const newRun = this.store.runs.create({
          sessionId: params.sessionId,
          providerId: profile.id,
          model,
          mediaOptions,
          skillId: skill?.manifest.id ?? null,
          agentTemplateId: params.agentTemplateId ?? null,
        })
        if (replacedRunIds.length > 0) {
          const visibleRunId = replacedRunIds.at(-1)
          if (visibleRunId) {
            this.store.runs.markSuperseded(visibleRunId, newRun.id)
          }
          for (const runId of replacedRunIds) {
            this.store.messages.markSupersededRound(runId)
          }
        } else {
          this.store.messages.markSuperseded(lastUserMessage.id)
        }
        const newUserMessage = this.store.messages.create({
          sessionId: params.sessionId,
          runId: newRun.id,
          role: 'user',
          content,
          parts,
          status: 'completed',
        })
        const newAssistantMessage = createPendingAssistantMessage(
          this.store,
          params.sessionId,
          newRun,
        )
        this.store.sessions.touch(params.sessionId)
        return { newRun, newUserMessage, newAssistantMessage }
      })

    const emitter = new RunEventEmitter(newRun.id, this.notifier)
    emitter.next({ type: 'run.started', run: newRun })
    emitter.next({ type: 'message.created', message: newUserMessage })
    emitter.next({ type: 'message.created', message: newAssistantMessage })
    this.launch({
      run: newRun,
      session,
      profile,
      apiKey,
      model,
      sampling,
      permissionPreset: resolveInputPreset(params),
      defaultChildTemplateId: params.agentTemplateId,
      skill,
      assistantMessage: newAssistantMessage,
      emitter,
    })

    return {
      queued: false,
      messageId: newAssistantMessage.id,
      runId: newRun.id,
      queueId: null,
      position: null,
    }
  }
}
