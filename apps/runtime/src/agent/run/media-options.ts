import {
  happyHorseMode,
  invalidMediaOption,
  type MediaOptions,
  mediaKind,
  type Run,
} from '@reflexion-os-studio/contracts'
import type { EffectiveProviderProfile } from '../provider-resolver.js'
import { CommandError } from '../errors.js'

export function resolveMediaOptions(
  profile: EffectiveProviderProfile,
  model: string,
  supplied?: MediaOptions,
  previous?: Run | null,
): MediaOptions | undefined {
  if (profile.apiFormat === 'dashscope-happyhorse' && !happyHorseMode(model))
    throw new CommandError(
      'invalid_request',
      '请选择 HappyHorse 1.0 或 1.1 的文生视频或首帧图生视频模型',
    )
  const purpose = mediaKind(profile.apiFormat) ?? 'chat'
  const previousPurpose = previous?.mediaOptions?.purpose
  const options =
    supplied ??
    (previous?.providerId === profile.id &&
    previous.model === model &&
    (!previousPurpose || previousPurpose === purpose)
      ? previous.mediaOptions
      : undefined)
  if (!options && !profile.mediaRoute) return
  const resolved: MediaOptions = {
    ...options,
    ...(profile.mediaRoute ? { purpose } : {}),
  }
  const invalid = invalidMediaOption(
    profile.apiFormat,
    model,
    resolved,
    profile.mediaRoute,
  )
  if (invalid)
    throw new CommandError(
      'invalid_request',
      '所选模型不支持该生成参数：' + invalid,
    )
  return resolved
}
