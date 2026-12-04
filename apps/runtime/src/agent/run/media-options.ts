import {
  happyHorseMode,
  invalidMediaOption,
  type MediaOptions,
  type ProviderProfile,
  type Run,
} from '@reflexion-os-studio/contracts'
import { CommandError } from '../errors.js'

export function resolveMediaOptions(
  profile: ProviderProfile,
  model: string,
  supplied?: MediaOptions,
  previous?: Run | null,
): MediaOptions | undefined {
  if (profile.apiFormat === 'dashscope-happyhorse' && !happyHorseMode(model))
    throw new CommandError(
      'invalid_request',
      '请选择 HappyHorse 1.0 或 1.1 的文生视频或首帧图生视频模型',
    )
  const options =
    supplied ??
    (previous?.providerId === profile.id && previous.model === model
      ? previous.mediaOptions
      : undefined)
  if (!options) return
  const invalid = invalidMediaOption(profile.apiFormat, model, options)
  if (invalid)
    throw new CommandError(
      'invalid_request',
      '所选模型不支持该生成参数：' + invalid,
    )
  return options
}
