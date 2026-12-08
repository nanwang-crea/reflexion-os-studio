import { z } from 'zod'
import type { ModelPurpose, MediaRoute } from './media-routing.js'
import type { ApiFormat } from '../entities/integrations/providers.js'

export const MediaOptionsSchema = z.strictObject({
  purpose: z.enum(['chat', 'image', 'video']).optional(),
  parameters: z
    .record(
      z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/),
      z.string().max(80),
    )
    .refine((values) => Object.keys(values).length <= 18)
    .optional(),
  size: z.string().max(16).optional(),
  quality: z.string().max(12).optional(),
  outputFormat: z.string().max(8).optional(),
  count: z.string().max(2).optional(),
  seconds: z.string().max(2).optional(),
  resolution: z.string().max(8).optional(),
  ratio: z.string().max(8).optional(),
})
export type MediaOptions = z.infer<typeof MediaOptionsSchema>
export type MediaOptionKey = keyof Omit<MediaOptions, 'purpose' | 'parameters'>
export type MediaControl = { key: MediaOptionKey; choices: readonly string[] }

export function mediaKind(
  format: ApiFormat | undefined,
): 'image' | 'video' | undefined {
  if (format === 'openai-images' || format === 'configured-images')
    return 'image'
  if (
    format === 'openai-videos' ||
    format === 'dashscope-happyhorse' ||
    format === 'configured-videos'
  )
    return 'video'
}

export function happyHorseMode(model: string): 't2v' | 'i2v' | undefined {
  if (/^happyhorse-1\.[01]-t2v$/.test(model)) return 't2v'
  if (/^happyhorse-1\.[01]-i2v$/.test(model)) return 'i2v'
}

export function mediaControls(
  format: ApiFormat | undefined,
  model: string,
): MediaControl[] {
  switch (format) {
    case 'openai-images':
      if (model === 'dall-e-3')
        return [
          { key: 'size', choices: ['1024x1024', '1024x1792', '1792x1024'] },
          { key: 'quality', choices: ['standard', 'hd'] },
        ]
      if (model === 'dall-e-2')
        return [
          { key: 'size', choices: ['256x256', '512x512', '1024x1024'] },
          { key: 'count', choices: ['1', '2', '3', '4'] },
        ]
      return [
        { key: 'size', choices: ['1024x1024', '1024x1536', '1536x1024'] },
        { key: 'quality', choices: ['low', 'medium', 'high'] },
        { key: 'outputFormat', choices: ['png', 'jpeg', 'webp'] },
        { key: 'count', choices: ['1', '2', '3', '4'] },
      ]
    case 'openai-videos':
      return [
        {
          key: 'size',
          choices: /^sora-2(?:-\d|$)/.test(model)
            ? ['720x1280', '1280x720']
            : ['720x1280', '1280x720', '1024x1792', '1792x1024'],
        },
        { key: 'seconds', choices: ['4', '8', '12'] },
      ]
    case 'dashscope-happyhorse': {
      const mode = happyHorseMode(model)
      if (!mode) return []
      return [
        {
          key: 'resolution',
          choices: model.startsWith('happyhorse-1.1-')
            ? ['480P', '720P', '1080P']
            : ['720P', '1080P'],
        },
        ...(mode === 't2v'
          ? [
              {
                key: 'ratio' as const,
                choices: [
                  '16:9',
                  '9:16',
                  '1:1',
                  '4:3',
                  '3:4',
                  '4:5',
                  '5:4',
                  '9:21',
                  '21:9',
                ],
              },
            ]
          : []),
        {
          key: 'seconds',
          choices: Array.from({ length: 13 }, (_, index) => String(index + 3)),
        },
      ]
    }
    default:
      return []
  }
}

export function invalidMediaOption(
  format: ApiFormat | undefined,
  model: string,
  options: MediaOptions,
  route?: MediaRoute,
): string | undefined {
  const { purpose, parameters, ...legacy } = options
  const actual: ModelPurpose = mediaKind(format) ?? 'chat'
  if (purpose && purpose !== actual) return 'purpose'
  for (const [key, value] of Object.entries(parameters ?? {}))
    if (
      !route?.parameters?.some(
        (item) => item.key === key && item.choices.includes(value),
      )
    )
      return key
  const controls = mediaControls(format, model)
  return (Object.keys(legacy) as MediaOptionKey[]).find((key) => {
    const value = legacy[key]
    return (
      value !== undefined &&
      !controls.some(
        (control) => control.key === key && control.choices.includes(value),
      )
    )
  })
}
