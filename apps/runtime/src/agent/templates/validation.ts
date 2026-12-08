import { effectiveProviderModel } from '../../provider/models/capabilities.js'
import type { AgentTemplateSaveParams } from '@reflexion-os-studio/contracts'
import type { Store } from '../../store/index.js'
import { containsSecretLike } from '../instructions/secretGuard.js'
import { resolveModelRuntimeConfig } from '../provider-resolver.js'

/** Shared validation for UI authoring and model-driven team creation. */
export function validateRoleTemplate(
  store: Store,
  input: Omit<AgentTemplateSaveParams, 'requestId'>,
): void {
  if (
    [
      input.name,
      input.description,
      input.systemPrompt,
      ...(input.domains ?? []),
    ].some(containsSecretLike)
  )
    throw new Error('角色指令疑似包含机密，拒绝保存')
  if (input.projectId && !store.projects.get(input.projectId))
    throw new Error('项目不存在')
  const binding = input.modelBinding
  if (binding?.mode !== 'fixed') return
  const profile = store.providers.get(binding.providerId)
  if (!profile?.enabled || !profile.models.includes(binding.model))
    throw new Error('角色指定的模型不可用，请检查 Provider 配置')
  const config = effectiveProviderModel(
    profile,
    binding.model,
    store.providerModels.get(profile.id, binding.model),
  )
  const chatFormat = config.routing?.chat ?? profile.apiFormat
  const canChat = config.routing
    ? config.routing.chat !== undefined
    : profile.capabilities.includes('chat')
  if (!canChat) throw new Error('角色指定的模型不可用，请检查 Provider 配置')
  if (
    binding.reasoningEffort != null &&
    (!config?.reasoningEffortSupported || chatFormat === 'anthropic')
  )
    throw new Error('角色指定的思考等级不受当前模型支持')
  resolveModelRuntimeConfig(
    { ...profile, apiFormat: chatFormat },
    config,
    binding.reasoningEffort,
  )
}
