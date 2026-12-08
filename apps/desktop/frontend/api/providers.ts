import type { CommandSchemaRegistry } from '@reflexion-os-studio/contracts'
import type {
  ApiFormat,
  ProviderHeader,
  ProviderEndpointMode,
  ProviderProfile,
  ProviderModel,
  ReasoningEffort,
} from '@reflexion-os-studio/runtime-client'
import { request, requestList } from './client'

export function listProviders(): Promise<{
  profiles: ProviderProfile[]
}> {
  return requestList<{ profiles: ProviderProfile[] }>('provider.list')
}

export interface ConfigureProviderPayload {
  id?: string
  name: string
  baseUrl: string
  endpointMode?: ProviderEndpointMode
  models: string[]
  /** 新明文 Key 只在此处出现一次；留空表示沿用已保存密钥。 */
  secret?: string
  secretRef?: string
  /** API 协议格式；省略时编辑保留原值、新建为 'openai-chat'。 */
  apiFormat?: ApiFormat
  headers?: ProviderHeader[]
  temperature?: number | null
  maxTokens?: number | null
  /** 模型上下文窗口（token 数）；Runtime 据此动态计算上下文预算。 */
  contextWindow?: number | null
  /** 上下文预算上限（token 数）；缺省 64k。 */
  contextBudget?: number | null
  reasoningEffort?: ReasoningEffort | null
  enabled?: boolean
}

export function configureProvider(
  payload: ConfigureProviderPayload,
): Promise<{ profile: ProviderProfile }> {
  return request<{ profile: ProviderProfile }>('provider.configure', payload)
}

export function deleteProvider(id: string): Promise<{ removed: boolean }> {
  return request<{ removed: boolean }>('provider.delete', { id })
}

export interface ProviderTestResult {
  ok: boolean
  latencyMs: number
  model: string
  error: string | null
}

export function testProvider(input: {
  baseUrl: string
  endpointMode?: ProviderEndpointMode
  model: string
  secret?: string
  secretRef?: string
  apiFormat?: ApiFormat
  headers?: ProviderHeader[]
}): Promise<ProviderTestResult> {
  return request<ProviderTestResult>('provider.test', input)
}

export function listProviderModels(
  providerId: string,
  refresh = false,
): Promise<{
  models: ProviderModel[]
  warning?: string
}> {
  return requestList('provider.model.list', { providerId, refresh })
}

export function configureProviderModel(
  payload: Omit<
    ReturnType<
      (typeof CommandSchemaRegistry)['provider.model.configure']['params']['parse']
    >,
    'requestId'
  >,
): Promise<{ model: ProviderModel }> {
  return request('provider.model.configure', payload)
}

export function deleteProviderModel(
  providerId: string,
  model: string,
): Promise<{
  removed: boolean
}> {
  return request('provider.model.delete', { providerId, model })
}
