import { precreateToolCalls } from './tool-call-rows.js'
import type { StreamingReadCoordinator } from './streaming/reads.js'
import {
  checkRequestBudget,
  estimateRequestInputTokens,
} from '../context/budget.js'
import { observeModelInvocation } from '../../diagnostics/model-invocation.js'
import { persistRequestAttempt } from './request-attempts.js'
import { limitSettingsHint } from './budgets.js'
import { createModelActivityReporter } from './model-activity.js'
import { redactBrowserCalls } from './browser-admission.js'
import { resolveOutputBudget } from '../../provider/output-budget.js'
import { resolveModelImages } from '../context/model-images.js'
import {
  estimateTokens,
  ModelProtocolError,
  requireModelTurnDisposition,
  type ModelMessage,
  type ModelTurn,
  type ToolRegistry,
} from '@reflexion-os-studio/agent-core'
import type { Message, Run } from '@reflexion-os-studio/contracts'
import { RunEventEmitter } from '../../events.js'
import { ProviderError, streamChat } from '../../provider.js'
import type { Store } from '../../store/index.js'
import type { ProviderRuntimeConfig } from '../context/context.js'
import { ChildLimitError } from '../errors.js'
import { normalizeContent } from '../context/resource-links.js'
import type { RunExecutionState, TurnDraft } from './run-state.js'
import { persistGeneratedVideo } from '../../assets/videos/generated.js'
import { mediaTaskFor } from './media-task.js'
import { persistGeneratedImages } from './image-generation.js'

export interface ModelTurnInput {
  streaming?: StreamingReadCoordinator
  generateMedia?: boolean
  store: Store
  state: RunExecutionState
  run: Run
  provider: ProviderRuntimeConfig
  registry: ToolRegistry
  emitter: RunEventEmitter
  controller: AbortController
  /** 门面预建的首轮 assistant 消息（复用而非新建，保持 message.send 契约）。 */
  firstAssistantMessage: Message
  /** 子 Run 单次累计输出 token 预算；超出以 child_token_budget 稳定错误码中止。 */
  childTokenBudget?: number
  /** Run 累计 token 总量预算（W4）；超出以 run_token_budget 中止。 */
  onModelResult?: (
    usage: import('@reflexion-os-studio/contracts').Usage,
    estimated?: boolean,
  ) => void
  runTotalTokenBudget?: number
}

export interface ModelTurnOutcome {
  /** 回传给循环的模型轮次结果。 */
  turn: ModelTurn
  /** 归一化（资源链接改写）后的正文，用作 Run 最终结果。 */
  finalContent: string
}

/**
 * 单个模型轮次：创建 assistant 草稿 → 流式调用 →
 * 重置/重试事件 → 落终态 → 用量与 token 预算检查。
 */
export async function executeModelTurn(
  input: ModelTurnInput,
  messages: ModelMessage[],
  signal: AbortSignal,
): Promise<ModelTurnOutcome> {
  const { store, state, run, provider, registry, emitter } = input
  state.precreatedToolCallRows.clear()
  const reuseFirst = state.lastAssistantMessageId === null
  const tools = input.generateMedia ? [] : registry.specs()
  if (!input.generateMedia || provider.apiFormat === 'openai-responses')
    checkRequestBudget(messages, provider, tools)
  const assistantMessage = reuseFirst
    ? input.firstAssistantMessage
    : store.messages.create({
        sessionId: run.sessionId,
        runId: run.id,
        role: 'assistant',
        content: '',
        status: 'pending',
      })
  const draft: TurnDraft = {
    id: assistantMessage.id,
    content: '',
    reasoning: '',
  }
  state.turn = draft
  state.lastAssistantMessageId = assistantMessage.id
  if (state.currentTurnId !== null) {
    store.turnExecutions.transition(
      state.currentTurnId,
      'awaiting_model_response',
      { assistantMessageId: assistantMessage.id },
    )
  }
  emitter.next({ type: 'message.created', message: assistantMessage })

  let chunkSeq = 0
  let reasoningSeq = 0
  let streamingMarked = false
  const markStreaming = (): void => {
    if (streamingMarked) return
    streamingMarked = true
    if (state.currentTurnId !== null) {
      store.turnExecutions.transition(state.currentTurnId, 'streaming')
    }
    if (reuseFirst) return
    store.messages.markStreaming(draft.id)
  }

  const activity = createModelActivityReporter(emitter, draft.id)
  emitter.next({
    type: 'run.model_activity',
    messageId: draft.id,
    phase: 'waiting',
  })
  const outputBudget = resolveOutputBudget(provider)
  const requestModel = async () =>
    streamChat(
      {
        baseUrl: provider.baseUrl,
        endpointMode: provider.endpointMode,
        apiKey: provider.apiKey,
        model: provider.model,
        mediaOptions: run.mediaOptions,
        mediaRoute: provider.mediaRoute,
        streamVideo: input.generateMedia,
        mediaTask: input.generateMedia
          ? mediaTaskFor(store, run, provider.mediaCredentialRef)
          : undefined,
        headers: provider.headers,
        messages: await resolveModelImages(
          store,
          run.sessionId,
          messages,
          signal,
        ),
        tools,
        ...(input.generateMedia && provider.apiFormat === 'openai-responses'
          ? { generateImage: true }
          : {}),
        onToolCallReady: (call) => {
          if (input.generateMedia) return
          // Chat only closes calls at finish, so keep its whole-batch budget admission.
          if (
            provider.apiFormat === 'anthropic' ||
            provider.apiFormat === 'openai-responses'
          )
            input.streaming?.accept(call)
        },
        onToolCallProgress: (call) => {
          if (input.generateMedia) return
          markStreaming()
          activity.report(call)
          input.streaming?.observe(call)
        },
        ...(provider.reasoningEffort !== undefined
          ? { reasoningEffort: provider.reasoningEffort }
          : {}),
        ...(!input.generateMedia && provider.temperature !== undefined
          ? { temperature: provider.temperature }
          : {}),
        ...(!input.generateMedia && outputBudget.requestMaxTokens !== undefined
          ? { maxTokens: outputBudget.requestMaxTokens }
          : {}),
        retryBackoffInitialMs: provider.retryBackoffInitialMs,
        retryBackoffMaxMs: provider.retryBackoffMaxMs,
        ...(provider.maxRetries !== undefined
          ? { maxRetries: provider.maxRetries }
          : {}),
        ...(provider.timeoutMs !== undefined
          ? { timeoutMs: provider.timeoutMs }
          : {}),
        onAttempt: (attempt) => {
          state.metrics?.attempt(attempt)
          persistRequestAttempt(store, emitter, draft, provider, attempt)
        },
        onRetry: ({ attempt, maxRetries, reason, waitMs }) => {
          input.streaming?.reset()
          activity.reset()
          draft.content = ''
          draft.reasoning = ''
          chunkSeq = 0
          streamingMarked = false
          reasoningSeq = 0
          store.messages.resetPending(draft.id)
          store.runEvents.createRetrying({
            sessionId: run.sessionId,
            runId: run.id,
            attempt,
            maxRetries,
            reason,
          })
          emitter.next({
            type: 'run.retrying',
            attempt,
            maxRetries,
            reason,
            waitMs,
          })
          emitter.next({
            type: 'message.reset',
            messageId: draft.id,
          })
        },
        signal,
      },
      provider.apiFormat,
      (delta) => {
        draft.content += delta
        markStreaming()
        emitter.next({
          type: 'message.delta',
          messageId: draft.id,
          chunkSeq: chunkSeq++,
          delta,
        })
      },
      (delta) => {
        draft.reasoning += delta
        markStreaming()
        emitter.next({
          type: 'message.reasoning_delta',
          messageId: draft.id,
          chunkSeq: reasoningSeq++,
          delta,
        })
      },
    )

  const observedRequest = () =>
    observeModelInvocation(
      store,
      {
        sessionId: run.sessionId,
        runId: run.id,
        messageId: draft.id,
        providerId: run.providerId,
        model: provider.model,
        purpose: 'chat',
        signal,
        estimatedInputTokens: estimateRequestInputTokens(messages, tools),
        contextWindow: provider.contextWindow,
      },
      requestModel,
    )
  const result = state.metrics
    ? await state.metrics.measure('modelMs', observedRequest)
    : await observedRequest()
  await input.streaming?.finish(result.toolCalls, result.finishReason)
  // Provider 未返回 usage 时用本地估算兜底：否则 runs.usage 永远为空，
  // Run/子 Agent 的 token 预算会静默失效（UI 用量也显示不出来）。
  const estimatedCompletionTokens =
    estimateTokens(result.content) +
    estimateTokens(result.reasoning ?? '') +
    result.toolCalls.reduce(
      (total, call) => total + estimateTokens(call.arguments),
      0,
    )
  input.onModelResult?.(
    result.usage ?? {
      promptTokens: estimateRequestInputTokens(messages, tools),
      completionTokens: estimatedCompletionTokens,
    },
    result.usage === undefined,
  )
  const admittedCalls = redactBrowserCalls(result.toolCalls)
  if (
    result.providerContinuation &&
    admittedCalls.some(
      (call, index) => call.arguments !== result.toolCalls[index].arguments,
    )
  ) {
    throw new ProviderError(
      'provider_protocol',
      'native continuation contains rejected browser arguments',
    )
  }
  result.toolCalls = admittedCalls

  process.stderr.write(
    `${JSON.stringify({
      type: 'model.output',
      runId: run.id,
      turnId: state.currentTurnId,
      requestMaxTokens: outputBudget.requestMaxTokens ?? null,
      outputReserve: outputBudget.outputReserve,
      finishReason: result.finishReason,
      rawStopReason: result.rawStopReason ?? result.finishReason,
      usage: result.usage ?? null,
    })}\n`,
  )
  const session = store.sessions.get(run.sessionId)
  const normalized = session
    ? normalizeContent(result.content, session, store)
    : { content: result.content, parts: [] }

  // 状态机判定先于终态落库：协议违规以 provider_protocol 失败，
  // 草稿不落 completed、不发 message.completed（由 run.failed 关闭 RunBlock）。
  let disposition: ReturnType<typeof requireModelTurnDisposition>
  try {
    disposition = requireModelTurnDisposition(
      result.finishReason,
      result.toolCalls,
    )
  } catch (error) {
    if (error instanceof ModelProtocolError) {
      throw new ProviderError('provider_protocol', error.message)
    }
    throw error
  }

  if (disposition.kind === 'blocked') {
    // content_filter：草稿落 failed，不发 message.completed；usage 照实累计。
    store.messages.finalize(
      draft.id,
      normalized.content,
      'failed',
      result.reasoning,
      normalized.parts,
      result.providerContinuation,
    )
    state.turn = null
    if (state.currentTurnId !== null) {
      store.turnExecutions.transition(state.currentTurnId, 'failed', {
        continuationReason: 'content_filtered',
      })
    }
    return {
      turn: {
        content: result.content,
        reasoning: result.reasoning,
        providerContinuation: result.providerContinuation,
        rawStopReason: result.rawStopReason,
        toolCalls: result.toolCalls,
        finishReason: result.finishReason,
        usage: result.usage,
      },
      finalContent: normalized.content,
    }
  }

  const persistMessage = () =>
    store.messages.finalize(
      draft.id,
      normalized.content,
      disposition.kind === 'tool_truncated' ||
        disposition.kind === 'context_limit'
        ? 'failed'
        : 'completed',
      result.reasoning,
      normalized.parts,
      result.providerContinuation,
    )
  const generatedVideo = result.generatedVideoDownload ?? result.generatedVideo
  if (result.generatedImages) {
    await persistGeneratedImages(
      store,
      run,
      result.generatedImages,
      signal,
      (parts) => {
        normalized.parts.push(...parts)
        persistMessage()
      },
    )
  } else if (generatedVideo) {
    await persistGeneratedVideo(store, run, generatedVideo, signal, (part) => {
      normalized.parts.push(part)
      persistMessage()
    })
  } else persistMessage()
  // length 是已完成模型轮而非 Run 完成：照常发 message.completed(length)。
  emitter.next({
    type: 'message.completed',
    messageId: draft.id,
    content: result.content,
    finishReason: result.finishReason,
    usage: result.usage,
    parts: normalized.parts,
  })
  // W3 ToolCall 批量预建：provider 返回合法 tool_calls 后，一个事务内
  // 按声明顺序创建全部 ToolCall（初始 pending）并在提交后发 tool.requested。
  // 即使进程在第一个工具开始前退出，全部声明过的调用仍可审计。
  if (disposition.kind === 'tools') {
    precreateToolCalls(store, state, run, emitter, result.toolCalls)
    if (state.currentTurnId !== null) {
      store.turnExecutions.transition(state.currentTurnId, 'scheduling_tools', {
        toolBatch: result.toolCalls.map((call) => ({
          id: call.id,
          name: call.name,
          arguments: call.arguments,
        })),
      })
    }
  } else if (state.currentTurnId !== null) {
    store.turnExecutions.transition(
      state.currentTurnId,
      disposition.kind === 'tool_truncated' ||
        disposition.kind === 'context_limit'
        ? 'failed'
        : 'completed',
      {
        runtimeState: {
          finishReason: result.finishReason,
          rawStopReason: result.rawStopReason ?? result.finishReason,
          usage: result.usage ?? null,
        },
        continuationReason:
          disposition.kind === 'truncated'
            ? 'output_truncated'
            : disposition.kind === 'tool_truncated'
              ? 'tool_output_truncated'
              : disposition.kind === 'context_limit'
                ? 'context_limit'
                : null,
      },
    )
  }
  state.turn = null
  // Run 累计 token 预算（Provider usage 累计；W4）：以稳定错误码中止。
  if (input.runTotalTokenBudget != null) {
    const current = store.runs.get(run.id)
    const total =
      (current?.usage?.promptTokens ?? 0) +
      (current?.usage?.completionTokens ?? 0)
    if (total > input.runTotalTokenBudget) {
      const limit = new ChildLimitError(
        'run_token_budget',
        `本次运行累计输入与输出 token 超过 ${input.runTotalTokenBudget}。${limitSettingsHint('Run token 总预算')}`,
      )
      input.controller.abort(limit)
      throw new DOMException('run token budget exceeded', 'AbortError')
    }
  }
  // 子 Run token 预算：累计输出超限以稳定错误码中止(而非父取消)。
  // 放在 turn 置空之后，避免把已完成轮次误标为 failed。
  if (input.childTokenBudget != null) {
    const current = store.runs.get(run.id)
    const completion = current?.usage?.completionTokens ?? 0
    if (completion > input.childTokenBudget) {
      const limit = new ChildLimitError(
        'child_token_budget',
        `子 Agent 累计输出 token 超过 ${input.childTokenBudget}。${limitSettingsHint('单个子 Agent 输出预算', '子 Agent 委派')}`,
      )
      input.controller.abort(limit)
      throw new DOMException('child token budget exceeded', 'AbortError')
    }
  }
  return {
    turn: {
      content: result.content,
      reasoning: result.reasoning,
      providerContinuation: result.providerContinuation,
      rawStopReason: result.rawStopReason,
      toolCalls: result.toolCalls,
      finishReason: result.finishReason,
      usage: result.usage,
    },
    finalContent: normalized.content,
  }
}
