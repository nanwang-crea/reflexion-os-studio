import {
  DEFAULT_REASONING_OPTIONS,
  mediaKind,
  modelPurposes,
  configuredFormat,
} from '@reflexion-os-studio/runtime-client'
import type {
  ProviderModel,
  ProviderProfile,
  ReasoningEffort,
} from '@reflexion-os-studio/runtime-client'
import { modelBindingKey } from './model-binding'
import type { ComposerModelOption } from '../../components/composer/ModelSelector'

const isMedia = (profile: ProviderProfile): boolean =>
  mediaKind(profile.apiFormat) !== undefined

export function modelOptionsFor(
  profiles: ProviderProfile[],
  configs: ProviderModel[],
): ComposerModelOption[] {
  return profiles
    .filter((profile) => profile.enabled)
    .sort((left, right) => Number(isMedia(left)) - Number(isMedia(right)))
    .flatMap((profile) =>
      profile.models.flatMap((model) => {
        const config = configs.find(
          (item) => item.providerId === profile.id && item.model === model,
        )
        const routing = config?.routing
        return modelPurposes(profile, routing).map((purpose) => {
          const format = routing
            ? configuredFormat(purpose, routing)
            : profile.apiFormat
          const route = purpose === 'chat' ? undefined : routing?.[purpose]
          const kind = mediaKind(format)
          const supported =
            purpose === 'chat' &&
            format !== 'anthropic' &&
            config?.reasoningEffortSupported === true
          return {
            key: modelBindingKey(
              profile.id,
              model,
              routing ? purpose : undefined,
            ),
            purpose,
            format,
            route,
            label: model,
            group:
              profile.name +
              (kind === 'image'
                ? ' · 图片'
                : kind === 'video'
                  ? ' · 视频'
                  : ''),
            reasoningUnavailableReason: supported
              ? undefined
              : kind
                ? '媒体生成模型'
                : format === 'anthropic'
                  ? '适配器暂不支持调整'
                  : config?.reasoningCapabilities?.effort === null ||
                      config?.reasoningCapabilities?.source === 'unknown' ||
                      !config
                    ? '能力未知'
                    : config.reasoningCapabilities?.effort === true &&
                        !config.reasoningCapabilities.options
                      ? '等级未知'
                      : '不支持调整',
            reasoningEffortSupported: supported,
            reasoningOptions:
              config?.reasoningOptions ?? DEFAULT_REASONING_OPTIONS,
            defaultReasoningEffort: supported
              ? (config.reasoningEffort ?? profile.reasoningEffort)
              : null,
          }
        })
      }),
    )
}

export interface ReasoningChoice {
  key: string | null
  defaultValue: ReasoningEffort | null
  value: ReasoningEffort | null
}

export function selectedEffort(
  option: ComposerModelOption | undefined,
  choice: ReasoningChoice | null,
): ReasoningEffort | null {
  if (!option?.reasoningEffortSupported) return null
  const options = option.reasoningOptions ?? DEFAULT_REASONING_OPTIONS
  const configured = option.defaultReasoningEffort ?? null
  const defaultValue = options.some((item) => item.value === configured)
    ? configured
    : null
  return choice?.key === option.key &&
    choice.defaultValue === defaultValue &&
    (choice.value === null ||
      options.some((item) => item.value === choice.value))
    ? choice.value
    : defaultValue
}
