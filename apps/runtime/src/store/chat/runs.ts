import {
  RunPerformanceSchema,
  MediaOptionsSchema,
  type MediaOptions,
  type RunPerformance,
} from '@reflexion-os-studio/contracts'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Run, RunStatus, Usage } from '@reflexion-os-studio/contracts'
import { nowIso, type Row } from '../shared.js'

/** Run 领域：一次回复的执行生命周期。 */
export class RunStore {
  constructor(private readonly db: DatabaseSync) {}

  listBySession(sessionId: string): Run[] {
    // 理由同 messages：同毫秒 Run 依赖随机 UUID 排序不稳定，rowid 即插入顺序。
    return this.db
      .prepare(
        'SELECT * FROM runs WHERE session_id = ? ORDER BY started_at ASC, rowid ASC',
      )
      .all(sessionId)
      .map((row) => this.toRun(row as Row))
  }

  getMediaJob(runId: string): { fingerprint: string; id: string } | undefined {
    const row = this.db
      .prepare('SELECT media_job_json FROM runs WHERE id = ?')
      .get(runId)
    if (!row?.media_job_json) return
    const job = JSON.parse(String(row.media_job_json)) as {
      fingerprint: string
      id: string
    }
    if (
      /^[0-9a-f]{64}$/.test(job.fingerprint) &&
      /^[a-zA-Z0-9_-]{1,256}$/.test(job.id)
    )
      return job
  }

  setMediaJob(
    runId: string,
    job: { fingerprint: string; id: string } | null,
  ): void {
    this.db
      .prepare('UPDATE runs SET media_job_json = ? WHERE id = ?')
      .run(job ? JSON.stringify(job) : null, runId)
  }

  create(input: {
    sessionId: string
    providerId: string | null
    model: string | null
    mediaOptions?: MediaOptions
    retryOfRunId?: string | null
    agentId?: string | null
    parentRunId?: string | null
    delegationId?: string | null
    skillId?: string | null
    agentTemplateId?: string | null
    planId?: string | null
    planStepId?: string | null
  }): Run {
    const run: Run = {
      id: randomUUID(),
      sessionId: input.sessionId,
      status: 'running',
      providerId: input.providerId,
      model: input.model,
      ...(input.mediaOptions ? { mediaOptions: input.mediaOptions } : {}),
      startedAt: nowIso(),
      completedAt: null,
      errorCode: null,
      retryOfRunId: input.retryOfRunId ?? null,
      supersededByRunId: null,
      agentId: input.agentId ?? null,
      parentRunId: input.parentRunId ?? null,
      delegationId: input.delegationId ?? null,
      skillId: input.skillId ?? null,
      agentTemplateId: input.agentTemplateId ?? null,
      planId: input.planId ?? null,
      planStepId: input.planStepId ?? null,
      usage: null,
    }
    this.db
      .prepare(
        'INSERT INTO runs (id, session_id, status, provider_id, model, started_at, completed_at, error_code, retry_of_run_id, superseded_by_run_id, agent_id, parent_run_id, delegation_id, skill_id, agent_template_id, plan_id, plan_step_id, media_options_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        run.id,
        run.sessionId,
        run.status,
        run.providerId,
        run.model,
        run.startedAt,
        run.completedAt,
        run.errorCode,
        run.retryOfRunId,
        run.supersededByRunId,
        run.agentId,
        run.parentRunId,
        run.delegationId,
        run.skillId,
        run.agentTemplateId,
        run.planId,
        run.planStepId,
        run.mediaOptions ? JSON.stringify(run.mediaOptions) : null,
      )
    return run
  }

  attachPlan(id: string, planId: string, planStepId: string): void {
    this.db
      .prepare('UPDATE runs SET plan_id = ?, plan_step_id = ? WHERE id = ?')
      .run(planId, planStepId, id)
  }

  get(id: string): Run | null {
    const row = this.db.prepare('SELECT * FROM runs WHERE id = ?').get(id)
    return row ? this.toRun(row as Row) : null
  }

  listByParentRun(parentRunId: string): Run[] {
    return this.db
      .prepare(
        'SELECT * FROM runs WHERE parent_run_id = ? ORDER BY started_at ASC, rowid ASC',
      )
      .all(parentRunId)
      .map((row) => this.toRun(row as Row))
  }

  listByDelegation(delegationId: string): Run[] {
    return this.db
      .prepare(
        'SELECT * FROM runs WHERE delegation_id = ? ORDER BY started_at ASC, rowid ASC',
      )
      .all(delegationId)
      .map((row) => this.toRun(row as Row))
  }

  finalize(id: string, status: RunStatus, errorCode?: string): void {
    this.db
      .prepare(
        'UPDATE runs SET status = ?, completed_at = ?, error_code = ? WHERE id = ?',
      )
      .run(status, nowIso(), errorCode ?? null, id)
  }

  /** 非终态推进：运行、权限等待与用户输入等待；终态一律走 finalize。 */
  setIntermediateStatus(
    id: string,
    status: 'running' | 'awaiting_approval' | 'awaiting_user_input',
  ): void {
    this.db
      .prepare(
        "UPDATE runs SET status = ? WHERE id = ? AND status IN ('running', 'awaiting_approval', 'awaiting_user_input')",
      )
      .run(status, id)
  }

  /** 累加模型调用的 token 用量（各模型轮次汇总）。 */
  addUsage(id: string, usage: Usage): void {
    const current = this.get(id)?.usage
    const promptTokens = (current?.promptTokens ?? 0) + usage.promptTokens
    const completionTokens =
      (current?.completionTokens ?? 0) + usage.completionTokens
    // 缓存命中保持三态语义：任一轮次上报则累加入总账，仅当所有轮次都未上报
    // 时才省略字段（与"上报了但命中为 0"区分开，runner 据此决定是否展示）。
    const cachedPromptTokens =
      usage.cachedPromptTokens !== undefined ||
      current?.cachedPromptTokens !== undefined
        ? (current?.cachedPromptTokens ?? 0) + (usage.cachedPromptTokens ?? 0)
        : undefined
    this.db
      .prepare('UPDATE runs SET usage_json = ? WHERE id = ?')
      .run(
        JSON.stringify(
          cachedPromptTokens === undefined
            ? { promptTokens, completionTokens }
            : { promptTokens, completionTokens, cachedPromptTokens },
        ),
        id,
      )
  }

  setPerformance(id: string, metrics: RunPerformance): void {
    this.db
      .prepare('UPDATE runs SET performance_json = ? WHERE id = ?')
      .run(JSON.stringify(RunPerformanceSchema.parse(metrics)), id)
  }

  activeForSession(sessionId: string): Run | null {
    const row = this.db
      .prepare(
        // 两类等待态同属进行中：等待期间不允许并发发送新消息。
        "SELECT * FROM runs WHERE session_id = ? AND status IN ('created', 'running', 'awaiting_approval', 'awaiting_user_input') LIMIT 1",
      )
      .get(sessionId)
    return row ? this.toRun(row as Row) : null
  }

  /** 启动恢复：仅顶层用户输入等待可恢复；委派 Run 缺少父调用栈，必须中断。 */
  recoverInterrupted(): void {
    this.db
      .prepare(
        `UPDATE runs SET status = 'interrupted', completed_at = ?
         WHERE status IN ('created', 'running', 'awaiting_approval')
            OR (status = 'awaiting_user_input' AND (
              delegation_id IS NOT NULL OR NOT EXISTS (
                SELECT 1 FROM user_interactions ui
                WHERE ui.run_id = runs.id AND ui.status = 'pending'
              )
            ))`,
      )
      .run(nowIso())
  }

  markSuperseded(originalId: string, replacementId: string): void {
    this.db
      .prepare('UPDATE runs SET superseded_by_run_id = ? WHERE id = ?')
      .run(replacementId, originalId)
  }

  replaceWithRetry(
    originalId: string,
    input: {
      sessionId: string
      providerId: string | null
      model: string | null
      mediaOptions?: MediaOptions
      skillId: string | null
      agentTemplateId: string | null
      planId: string | null
      planStepId: string | null
    },
    messages: { markSupersededByRun(runId: string): void },
  ): Run {
    const original = this.get(originalId)
    if (!original) {
      throw new Error(`run not found: ${originalId}`)
    }
    if (original.status === 'created' || original.status === 'running') {
      throw new Error('原 Run 仍在进行中，无法重试')
    }
    // 已被替代的 Run 已在重试链上，再重试会分叉出第二条链。
    if (original.supersededByRunId !== null) {
      throw new Error(`run already superseded: ${originalId}`)
    }

    const run = this.create({
      sessionId: input.sessionId,
      providerId: input.providerId,
      model: input.model,
      mediaOptions: input.mediaOptions,
      retryOfRunId: originalId,
      skillId: input.skillId,
      agentTemplateId: input.agentTemplateId,
      planId: input.planId,
      planStepId: input.planStepId,
    })

    this.markSuperseded(originalId, run.id)
    messages.markSupersededByRun(originalId)

    return run
  }

  private toRun(row: Row): Run {
    return {
      id: String(row.id),
      sessionId: String(row.session_id),
      status: String(row.status) as RunStatus,
      providerId: row.provider_id == null ? null : String(row.provider_id),
      model: row.model == null ? null : String(row.model),
      ...(row.media_options_json == null
        ? {}
        : { mediaOptions: parseMediaOptions(row.media_options_json) }),
      startedAt: row.started_at == null ? null : String(row.started_at),
      completedAt: row.completed_at == null ? null : String(row.completed_at),
      errorCode: row.error_code == null ? null : String(row.error_code),
      retryOfRunId:
        row.retry_of_run_id == null ? null : String(row.retry_of_run_id),
      supersededByRunId:
        row.superseded_by_run_id == null
          ? null
          : String(row.superseded_by_run_id),
      agentId: row.agent_id == null ? null : String(row.agent_id),
      parentRunId: row.parent_run_id == null ? null : String(row.parent_run_id),
      delegationId:
        row.delegation_id == null ? null : String(row.delegation_id),
      skillId: row.skill_id == null ? null : String(row.skill_id),
      agentTemplateId:
        row.agent_template_id == null ? null : String(row.agent_template_id),
      planId: row.plan_id == null ? null : String(row.plan_id),
      planStepId: row.plan_step_id == null ? null : String(row.plan_step_id),
      usage: parseUsage(row.usage_json),
      performance: parsePerformance(row.performance_json),
    }
  }
}

function parseUsage(value: unknown): Usage | null {
  if (value == null) return null
  try {
    const parsed = JSON.parse(String(value)) as {
      promptTokens?: unknown
      completionTokens?: unknown
      cachedPromptTokens?: unknown
    }
    if (
      typeof parsed.promptTokens === 'number' &&
      typeof parsed.completionTokens === 'number'
    ) {
      return {
        promptTokens: parsed.promptTokens,
        completionTokens: parsed.completionTokens,
        ...(typeof parsed.cachedPromptTokens === 'number'
          ? { cachedPromptTokens: parsed.cachedPromptTokens }
          : {}),
      }
    }
  } catch {
    // 非法数据按未记录处理。
  }
  return null
}

function parsePerformance(value: unknown): RunPerformance | null {
  if (value == null) return null
  try {
    const parsed = RunPerformanceSchema.safeParse(JSON.parse(String(value)))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function parseMediaOptions(value: unknown): MediaOptions | undefined {
  try {
    return MediaOptionsSchema.parse(JSON.parse(String(value)))
  } catch {
    return undefined
  }
}
