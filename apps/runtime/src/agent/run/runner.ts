import { StreamingReadCoordinator } from './streaming/reads.js'
import { executeFileEditBatch, toolCallCost } from './editing/batch.js'
import { RunMetrics } from './performance/metrics.js'
import { runLimit, limitSettingsHint } from './budgets.js'
import {
  createTaskContextCache,
  withTaskContext,
} from '../context/task-context.js'
import { resolveOutputBudget } from '../../provider/output-budget.js'
import type { SystemRuntimeClient } from '../../system.js'
import {
  runAgentLoop,
  LoopGuard,
  ModelProtocolError,
  type AgentStopReason,
  type ModelMessage,
  type ToolRegistry,
} from '@reflexion-os-studio/agent-core'
import { DEFAULT_MAX_TURNS } from '@reflexion-os-studio/agent-core'
import type { AgentSettings, Run } from '@reflexion-os-studio/contracts'
import { RunEventEmitter } from '../../events.js'
import { ProviderError } from '../../provider.js'
import type { Store } from '../../store/index.js'
import { compactInRun, type ProviderRuntimeConfig } from '../context/context.js'
import { ChildLimitError, CommandError } from '../errors.js'
import { imageGenerationInput } from './image-generation.js'
import { executeModelTurn } from './model-turn.js'
import type { ApprovalGateway, PermissionGate } from '../permissions/index.js'
import { createRunExecutionState } from './run-state.js'
import { RunFinalizer, type RunTerminalDecision } from './run-finalizer.js'
import { executeToolCall } from './tool-executor.js'
import { FAILURE_TRACKING_POLICY } from './tool-policies.js'
import { executeToolBatch, type SchedulerDeps } from './tool-scheduler.js'
import type { RootMutationCoordinator } from '../delegation/mutations.js'

export interface RunStreamInput {
  run: Run
  provider: ProviderRuntimeConfig
  /** Run 启动时构建已受预算约束的会话历史。 */
  buildHistory: (signal: AbortSignal) => Promise<ModelMessage[]>
  registry: ToolRegistry
  workspaceRoot: string | null
  /** 权限闸门：automatic / ask / denied（三档预设 + 覆盖项 + Danger 旁路）。 */
  gate: PermissionGate
  approvals: ApprovalGateway
  /** Rust 沙箱 provider 标识（审批上下文展示用）；缺省 null。 */
  system?: SystemRuntimeClient | null
  sandboxProvider?: string | null
  /** 本轮运行使用的 Agent 全局设置快照。 */
  settings: AgentSettings
  controller: AbortController
  emitter: RunEventEmitter
  /** 门面预建的首轮 assistant 消息（保持 message.send 返回 messageId 的契约）。 */
  firstAssistantMessage: import('@reflexion-os-studio/contracts').Message
  onResult?: (content: string) => void
  onFailure?: (error: Error) => void
  /** 子 Run 被取消(父取消)时回调，用于把委派落为 cancelled；缺省不回调。 */
  onCancel?: () => void
  /** 子 Run 单次累计输出 token 预算；超出以 child_token_budget 稳定错误码中止。 */
  childTokenBudget?: number
  onBeforeModel?: () => void
  onToolBatch?: (toolNames: string[]) => void
  beforeToolInvoke?: (toolName: string) => void
  onModelResult?: (
    usage: import('@reflexion-os-studio/contracts').Usage,
    estimated?: boolean,
  ) => void
  persistResult?: (content: string) => void
  permissionDomainId: string
  rootRunId: string
  mutationCoordinator?: RootMutationCoordinator
}

/** 稳定停止原因的用户可见描述（run.failed 的 message；错误码本身随事件下发）。 */
function describeStop(reason: AgentStopReason, maxTurns: number): string {
  switch (reason) {
    case 'max_turns':
      return `任务达到 ${maxTurns} 轮模型调用上限，已停止。${limitSettingsHint('最大轮次（模型调用上限）')}`
    case 'output_truncated':
      return '模型生成达到单次输出上限，自动续写或推理恢复次数已用尽；已保留当前记录。可前往「设置 → Agent 运行时 → 循环」调整自动续写轮次；单次输出参数在「设置 → 模型供应商 → 选择供应商 → 模型独立配置」调整，仍受模型自身上限限制。'
    case 'output_empty':
      return '模型达到输出上限，但未返回正文、可见思考或工具调用；已保留当前记录'
    case 'tool_output_truncated':
      return '工具参数截断且有限重试仍未恢复，截断轮的工具未执行'
    case 'context_limit':
      return '模型上下文空间不足，已停止并保留当前结果。可前往「设置 → 模型供应商 → 选择供应商 → 模型独立配置」核对上下文窗口和预算，或新建会话后继续。'
    case 'content_filtered':
      return '模型拒绝回答或内容被安全策略拦截'
    case 'no_progress':
      return '检测到重复无进展的执行循环，已停止'
    case 'provider_protocol':
      return 'Provider 返回了不符合协议的响应'
    case 'run_timeout':
      return 'Run 总时长超出限制，已停止执行'
    case 'run_token_budget':
      return 'Run 累计 token 超出预算，已停止执行'
    case 'tool_call_budget':
      return 'Run 工具调用次数超出预算，已停止执行'
  }
}

/** 最终结果 = 最后一个工具轮之后的连续文本片段拼接（length 续写为多片段）。 */
function joinFinalFragments(fragments: string[]): string {
  return fragments.join('\n\n')
}

/**
 * 单次 Run 的执行编排：驱动 agent-core 循环并构造终态决策；
 * 持久化收敛统一交给 RunFinalizer（唯一终态入口）。
 * 每个模型轮次落一条 assistant 消息，工具调用落 tool_calls 并发出对应事件；
 * 只有语义完整（stop 且无工具）的轮次才完成 Run，其余以稳定错误码失败。
 * 轮次持久化（model-turn.ts）与工具执行（tool-executor.ts）各自独立成模块。
 */
export class RunRunner {
  constructor(private readonly store: Store) {}

  async execute(input: RunStreamInput): Promise<void> {
    const { run, controller, emitter, registry } = input
    const maxTurns = runLimit(input.settings, 'maxTurns', DEFAULT_MAX_TURNS)
    const state = createRunExecutionState()
    // 单 Run 内复用会话/项目/用户指令；仅文件写入进度每轮刷新。
    const taskContextCache = createTaskContextCache()
    const metrics = new RunMetrics(
      this.store.runs.get(run.id)?.performance,
      (value) => this.store.runs.setPerformance(run.id, value),
      run.startedAt ? Math.max(0, Date.now() - Date.parse(run.startedAt)) : 0,
    )
    state.metrics = metrics
    const finalizer = new RunFinalizer(this.store)
    const guard = new LoopGuard(FAILURE_TRACKING_POLICY)
    const budgets = {
      maxRunTimeoutSec: runLimit(input.settings, 'maxRunTimeoutSec', 7200),
      maxRunTotalTokens: runLimit(
        input.settings,
        'maxRunTotalTokens',
        200_000_000,
      ),
      maxToolCalls: runLimit(input.settings, 'maxToolCalls', 1000),
      maxContinuationTurns: runLimit(input.settings, 'maxContinuationTurns', 2),
    }
    const runStartedAt = Date.now()
    let finalFragments: string[] = []
    let streaming: StreamingReadCoordinator | undefined
    let toolCallsUsed = 0
    let modelTurnsUsed = 0
    let turnAttempt =
      this.store.turnExecutions.latestForRun(run.id)?.attempt ?? 0

    /** 单工具执行（供调度器与预算分支共用）：权限上下文完整。 */
    const executorInput = {
      store: this.store,
      state,
      run,
      gate: input.gate,
      approvals: input.approvals,
      workspaceRoot: input.workspaceRoot,
      registry,
      emitter,
      sandboxProvider: input.sandboxProvider ?? null,
      system: input.system,
      permissionDomainId: input.permissionDomainId,
      rootRunId: input.rootRunId,
      beforeToolInvoke: input.beforeToolInvoke,
      mutationCoordinator: input.mutationCoordinator,
    }
    const executeOneGuarded = (
      request: import('@reflexion-os-studio/agent-core').ToolCallRequest,
      signal: AbortSignal,
    ) =>
      request.name === 'file.edit_batch'
        ? executeFileEditBatch(executorInput, { guard }, request, signal)
        : executeToolCall(executorInput, request, signal)

    const finalize = (decision: RunTerminalDecision): void => {
      metrics.flush()
      finalizer.finalize(
        {
          run,
          state,
          emitter,
          onResult: input.onResult,
          persistResult: input.persistResult,
          onFailure: input.onFailure,
          onCancel: input.onCancel,
        },
        decision,
      )
      // 诊断指标（§17.1）：stopReason/轮次/工具数/耗时/缓存命中，单行 stderr。
      const usage = this.store.runs.get(run.id)?.usage
      const cacheHit =
        usage?.cachedPromptTokens !== undefined
          ? ` cacheHitTokens:${usage.cachedPromptTokens}/${usage.promptTokens}`
          : ''
      process.stderr.write(
        `[metrics] run:${run.id.slice(0, 8)} stopReason:${decision.errorCode ?? decision.status} modelCallCount:${modelTurnsUsed} toolCallCount:${toolCallsUsed} runElapsedMs:${Date.now() - runStartedAt}${cacheHit}\n`,
      )
    }

    try {
      // Run 总时限：到点中止（ChildLimitError 语义区分取消与预算失败）。
      const timeoutHandle = Number.isFinite(budgets.maxRunTimeoutSec)
        ? setTimeout(
            () =>
              controller.abort(
                new ChildLimitError(
                  'run_timeout',
                  `本次运行超过 ${budgets.maxRunTimeoutSec} 秒的总时长上限。${limitSettingsHint('Run 总时长上限（秒）')}`,
                ),
              ),
            budgets.maxRunTimeoutSec * 1000,
          )
        : undefined
      try {
        const imageInput = imageGenerationInput(this.store, run, input.provider)
        const history =
          imageInput ?? (await input.buildHistory(controller.signal))
        const outcome = await runAgentLoop({
          history,
          signal: controller.signal,
          prepareMessages: (messages) => {
            if (imageInput) return messages
            // 每轮上下文准备（任务上下文 + Frame 收敛）耗时落到 Run 指标，
            // 避免长会话的隐性 O(history) 开销不可见。
            const startedAt = performance.now()
            const prepared = compactInRun(
              withTaskContext(
                this.store,
                run.sessionId,
                messages,
                taskContextCache,
              ),
              input.provider,
              registry.specs(),
            )
            metrics.add('contextPrepMs', performance.now() - startedAt)
            return prepared
          },
          maxTurns,
          maxContinuationTurns: budgets.maxContinuationTurns,
          onRecovery: (recovery) => {
            process.stderr.write(
              `${JSON.stringify({ type: 'model.recovery', runId: run.id, ...recovery })}\n`,
            )
          },
          reflectionThreshold: input.settings.reflectionThreshold ?? undefined,
          callModel: async (messages, signal) => {
            input.onBeforeModel?.()
            modelTurnsUsed += 1
            turnAttempt += 1
            const turnExecution = this.store.turnExecutions.create({
              runId: run.id,
              attempt: turnAttempt,
              phase: 'awaiting_model_response',
              modelRequest: {
                model: input.provider.model,
                messageCount: messages.length,
                requestMaxTokens:
                  resolveOutputBudget(input.provider).requestMaxTokens ?? null,
                outputReserve: resolveOutputBudget(input.provider)
                  .outputReserve,
              },
            })
            state.currentTurnId = turnExecution.id
            streaming = new StreamingReadCoordinator(executorInput, {
              guard,
              signal,
              admit: (request) => {
                if (toolCallsUsed + 1 > budgets.maxToolCalls) return false
                input.onToolBatch?.([request.name])
                toolCallsUsed++
                return true
              },
            })
            // Run 累计 token 预算在 model-turn 内检查（usage 累计后）。
            metrics.add('modelCalls')
            const result = await executeModelTurn(
              {
                store: this.store,
                state,
                run,
                provider: input.provider,
                registry,
                emitter,
                controller,
                firstAssistantMessage: input.firstAssistantMessage,
                childTokenBudget: input.childTokenBudget,
                runTotalTokenBudget: budgets.maxRunTotalTokens,
                // Provider 缺 usage 时把本地估算写回 runs.usage，保证
                // Run/子 Agent token 预算与 UI 用量仍然生效；调用方显式
                // 提供回调时由调用方负责（避免重复累计）。
                onModelResult:
                  input.onModelResult ??
                  ((usage, estimated) => {
                    if (estimated) this.store.runs.addUsage(run.id, usage)
                  }),
                streaming,
                generateImage: imageInput !== undefined,
              },
              messages,
              signal,
            )
            // 最终结果片段：工具轮后重置，无工具轮（含 length 续写片段）追加。
            if (result.turn.toolCalls.length === 0) {
              finalFragments.push(result.finalContent)
            } else {
              finalFragments = []
            }
            return result.turn
          },
          executeToolBatch: (requests, signal) => {
            // 工具预算原子准入（W1）：整批要么全部准入、要么全部拒绝；超预算
            // 立即以稳定错误码失败整个 Run，禁止部分执行——旧实现经 Promise.all
            // 直接执行前 remaining 个调用，绕过调度器的批次/审计与预算计数，
            // 造成预算、调度、审计三重失效。被拒批次的预建 ToolCall 行由
            // Finalizer 统一取消。
            const pending = requests.filter(
              (request) => !streaming?.completed.has(request.id),
            )
            const cost = pending.reduce(
              (total, request) => total + toolCallCost(request),
              0,
            )
            if (toolCallsUsed + cost > budgets.maxToolCalls) {
              process.stderr.write(
                `[runtime] tool call budget exhausted (${toolCallsUsed} used + ${cost} requested > ${budgets.maxToolCalls}); rejecting whole batch\n`,
              )
              throw new ChildLimitError(
                'tool_call_budget',
                `工具调用达到上限：已用 ${toolCallsUsed} 次，本批 ${cost} 次，上限 ${budgets.maxToolCalls} 次。${limitSettingsHint('工具调用次数上限')}`,
              )
            }
            input.onToolBatch?.(
              pending.flatMap((request) => [
                request.name,
                ...Array<string>(toolCallCost(request) - 1).fill('file.edit'),
              ]),
            )
            toolCallsUsed += cost
            if (state.currentTurnId !== null) {
              this.store.turnExecutions.transition(
                state.currentTurnId,
                'executing_tools',
                {
                  toolBatch: requests.map((request) => ({
                    id: request.id,
                    name: request.name,
                    arguments: request.arguments,
                  })),
                },
              )
            }
            const deps: SchedulerDeps = {
              store: this.store,
              state,
              run,
              gate: input.gate,
              approvals: input.approvals,
              workspaceRoot: input.workspaceRoot,
              registry,
              emitter,
              guard,
              executeOne: executeOneGuarded,
              completedCalls: streaming?.completed,
            }
            return metrics
              .measure('toolBatchMs', () =>
                executeToolBatch(deps, requests, signal),
              )
              .then((results) => {
                if (state.currentTurnId !== null) {
                  this.store.turnExecutions.transition(
                    state.currentTurnId,
                    'completed',
                  )
                }
                return results
              })
          },
        })

        if (outcome.status === 'completed') {
          finalize({
            status: 'completed',
            errorCode: null,
            errorMessage: null,
            pendingMessage: null,
            resultContent: joinFinalFragments(finalFragments),
          })
          return
        }
        const message = describeStop(outcome.reason, maxTurns)
        process.stderr.write(
          `[runtime] run stopped (${outcome.reason}): ${message}\n`,
        )
        finalize({
          status: 'failed',
          errorCode: outcome.reason,
          errorMessage: message,
          pendingMessage: null,
        })
      } finally {
        clearTimeout(timeoutHandle)
      }
    } catch (error) {
      await streaming?.abandon()
      if (controller.signal.aborted) {
        const reason = controller.signal.reason
        if (reason instanceof ChildLimitError) {
          finalize({
            status: 'failed',
            errorCode: reason.code,
            errorMessage: reason.message,
            pendingMessage: null,
          })
          return
        }
        finalize({
          status: 'cancelled',
          errorCode: null,
          errorMessage: null,
          pendingMessage: null,
        })
        return
      }
      if (error instanceof ChildLimitError) {
        // 调度器直接抛出的预算/无进展收敛（如 Loop Guard no_progress）。
        finalize({
          status: 'failed',
          errorCode: error.code,
          errorMessage: error.message,
          pendingMessage: null,
        })
        return
      }

      const code =
        error instanceof ProviderError || error instanceof CommandError
          ? error.code
          : error instanceof ModelProtocolError
            ? 'provider_protocol'
            : 'internal'
      const message = error instanceof Error ? error.message : 'unknown failure'
      // Provider/工具循环异常只经事件与 stderr 暴露，不进 stdout 协议通道。
      process.stderr.write(`[runtime] run failed (${code}): ${message}\n`)
      finalize({
        status: 'failed',
        errorCode: code,
        errorMessage: message,
        pendingMessage: null,
      })
    }
  }
}
