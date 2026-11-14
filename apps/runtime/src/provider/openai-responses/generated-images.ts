import {
  MAX_IMAGE_BYTES,
  MAX_MESSAGE_IMAGES,
  OpenAIResponsesGeneratedImageSchema,
} from '@reflexion-os-studio/contracts'
import { ProviderError } from '../provider-error.js'

export const MAX_IMAGE_RESPONSE_LINE =
  MAX_MESSAGE_IMAGES * Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 1024 * 1024

export function generatedResponsesImages(items: unknown[]): string[] {
  const images: string[] = []
  for (const item of items) {
    if (!item || typeof item !== 'object' || !('type' in item)) continue
    if (item.type !== 'image_generation_call') continue
    const image = OpenAIResponsesGeneratedImageSchema.safeParse(item)
    if (!image.success)
      throw new ProviderError(
        'provider',
        '供应商未返回有效的生成图片（单张上限 4 MB）',
      )
    images.push(image.data.result)
    if (images.length > MAX_MESSAGE_IMAGES)
      throw new ProviderError('provider_protocol', '生成图片数量超过上限')
  }
  if (!images.length)
    throw new ProviderError(
      'provider',
      '供应商未返回生成图片，请确认模型支持图片生成',
    )
  return images
}
