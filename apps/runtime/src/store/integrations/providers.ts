import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  ApiFormatSchema,
  mediaKind,
  ProviderCapabilitySchema,
  type ProviderEndpointMode,
  type ApiFormat,
  type ProviderCapability,
  type ProviderHeader,
  type ProviderProfile,
  type ReasoningEffort,
  ProviderHeadersSchema,
  ReasoningEffortSchema,
} from '@reflexion-os-studio/contracts'
import { readProviderNumber } from './provider-values.js'
import { nowIso, type Row } from '../shared.js'

/** 模型供应商领域：多供应商 × 多模型配置。 */
export class ProviderStore {
  constructor(private readonly db: DatabaseSync) {}

  list(): ProviderProfile[] {
    return this.db
      .prepare('SELECT * FROM provider_profiles ORDER BY updated_at DESC')
      .all()
      .map((row) => this.toProviderProfile(row as Row))
  }

  getEnabled(): ProviderProfile | null {
    const row = this.db
      .prepare(
        "SELECT * FROM provider_profiles WHERE enabled = 1 ORDER BY (api_format IN ('openai-images', 'openai-videos', 'dashscope-happyhorse')), updated_at DESC LIMIT 1",
      )
      .get()
    return row ? this.toProviderProfile(row as Row) : null
  }

  get(id: string): ProviderProfile | null {
    const row = this.db
      .prepare('SELECT * FROM provider_profiles WHERE id = ?')
      .get(id)
    return row ? this.toProviderProfile(row as Row) : null
  }

  upsert(input: {
    id?: string
    name: string
    baseUrl: string
    models: string[]
    capabilities?: ProviderCapability[]
    secretRef: string
    enabled: boolean
    apiFormat?: ApiFormat
    endpointMode?: ProviderEndpointMode
    headers?: ProviderHeader[]
    /** 省略=保留原值，null=清空回未配置。 */
    temperature?: number | null
    maxTokens?: number | null
    contextWindow?: number | null
    contextBudget?: number | null
    reasoningEffort?: ReasoningEffort | null
  }): ProviderProfile {
    const id = input.id ?? randomUUID()
    const existing = input.id ? this.get(id) : null
    const apiFormat = input.apiFormat ?? existing?.apiFormat ?? 'openai-chat'
    const existingIsMedia = mediaKind(existing?.apiFormat)
    const kind = mediaKind(apiFormat)
    const capabilities: ProviderCapability[] = kind
      ? [kind]
      : (input.capabilities ??
        (existingIsMedia ? undefined : existing?.capabilities) ?? ['chat'])
    const endpointMode = input.endpointMode ?? existing?.endpointMode ?? 'base'
    const headers = input.headers ?? existing?.headers ?? []
    const temperature =
      input.temperature === undefined
        ? (existing?.temperature ?? null)
        : input.temperature
    const maxTokens =
      input.maxTokens === undefined
        ? (existing?.maxTokens ?? null)
        : input.maxTokens
    const contextWindow =
      input.contextWindow === undefined
        ? (existing?.contextWindow ?? null)
        : input.contextWindow
    const contextBudget =
      input.contextBudget === undefined
        ? (existing?.contextBudget ?? null)
        : input.contextBudget
    const reasoningEffort =
      input.reasoningEffort === undefined
        ? (existing?.reasoningEffort ?? null)
        : input.reasoningEffort
    const updatedAt = nowIso()
    this.db
      .prepare(
        `INSERT INTO provider_profiles (id, name, base_url, models, capabilities, secret_ref, enabled, api_format, endpoint_mode, headers_json, temperature, max_tokens, context_window, context_budget, reasoning_effort, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           base_url = excluded.base_url,
           models = excluded.models,
           capabilities = excluded.capabilities,
           secret_ref = excluded.secret_ref,
           enabled = excluded.enabled,
           api_format = excluded.api_format,
           endpoint_mode = excluded.endpoint_mode,
           headers_json = excluded.headers_json,
           temperature = excluded.temperature,
           max_tokens = excluded.max_tokens,
           context_window = excluded.context_window,
           context_budget = excluded.context_budget,
           reasoning_effort = excluded.reasoning_effort,
           updated_at = excluded.updated_at`,
      )
      .run(
        id,
        input.name,
        input.baseUrl,
        JSON.stringify(input.models),
        JSON.stringify(capabilities),
        input.secretRef,
        input.enabled ? 1 : 0,
        apiFormat,
        endpointMode,
        JSON.stringify(headers),
        temperature,
        maxTokens,
        contextWindow,
        contextBudget,
        reasoningEffort,
        updatedAt,
      )
    const row = this.db
      .prepare('SELECT * FROM provider_profiles WHERE id = ?')
      .get(id)
    if (!row) throw new Error(`provider profile not found after upsert: ${id}`)
    return this.toProviderProfile(row as Row)
  }

  /** 删除供应商配置；返回是否确实删除了行。 */
  delete(id: string): boolean {
    const result = this.db
      .prepare('DELETE FROM provider_profiles WHERE id = ?')
      .run(id)
    return Number(result.changes) > 0
  }

  private toProviderProfile(row: Row): ProviderProfile {
    let models: string[] = []
    try {
      const parsed: unknown = JSON.parse(String(row.models ?? '[]'))
      if (Array.isArray(parsed)) {
        models = parsed
          .map((item) => String(item))
          .filter((item) => item !== '')
      }
    } catch {
      models = []
    }
    return {
      id: String(row.id),
      name: String(row.name),
      baseUrl: String(row.base_url),
      models,
      capabilities: this.parseCapabilities(row.capabilities),
      secretRef: String(row.secret_ref),
      enabled: Number(row.enabled) === 1,
      apiFormat: this.parseApiFormat(row.api_format),
      ...(row.endpoint_mode === 'exact'
        ? { endpointMode: 'exact' as const }
        : {}),
      headers: this.parseHeaders(row.headers_json),
      temperature: readProviderNumber('temperature', row.temperature),
      maxTokens: readProviderNumber('maxTokens', row.max_tokens),
      contextWindow: readProviderNumber('contextWindow', row.context_window),
      contextBudget: readProviderNumber('contextBudget', row.context_budget),
      reasoningEffort: this.parseReasoningEffort(row.reasoning_effort),
      updatedAt: String(row.updated_at),
    }
  }

  /** capabilities 解析；异常/缺失数据回退为 ['chat']，保证读取永远可校验。 */
  private parseCapabilities(value: unknown): ProviderCapability[] {
    try {
      const parsed: unknown = JSON.parse(String(value ?? '["chat"]'))
      const result = ProviderCapabilitySchema.array().safeParse(parsed)
      if (result.success) return result.data
    } catch {
      // 落入回退分支
    }
    return ['chat']
  }

  /** api_format 解析；异常/缺失数据回退为 'openai-chat'。 */
  private parseApiFormat(value: unknown): ApiFormat {
    const parsed = ApiFormatSchema.safeParse(value)
    return parsed.success ? parsed.data : 'openai-chat'
  }

  private parseReasoningEffort(value: unknown): ReasoningEffort | null {
    const result = ReasoningEffortSchema.safeParse(value)
    return result.success ? result.data : null
  }

  private parseHeaders(value: unknown): ProviderHeader[] {
    try {
      const result = ProviderHeadersSchema.safeParse(
        JSON.parse(String(value ?? '[]')),
      )
      if (result.success) return result.data
    } catch {
      // 落入安全回退分支
    }
    return []
  }
}
