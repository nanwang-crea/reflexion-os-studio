import {
  MEDIA_TEMPLATE_SLOT,
  type MediaOptions,
  type MediaRoute,
} from '@reflexion-os-studio/contracts'
import type { StreamChatOptions } from '../types.js'
import { ProviderError } from '../provider-error.js'

type UserMessage = Extract<
  StreamChatOptions['messages'][number],
  { role: 'user' }
>

export function configuredPayload(
  route: MediaRoute,
  model: string,
  message: UserMessage,
  options?: MediaOptions,
): { body: Record<string, unknown>; hasImages: boolean } {
  const images = message.images ?? []
  if (images.length > route.maxImages)
    throw new ProviderError(
      'configuration',
      '当前模型最多接受 ' + route.maxImages + ' 张图片',
    )
  const references = images.map(({ base64, mimeType }) => {
    if (
      !base64 ||
      mimeType === 'image/gif' ||
      (route.imageTypes && !route.imageTypes.some((type) => type === mimeType))
    )
      throw new ProviderError('configuration', '所选生成协议不接受该图片格式')
    return route.imageEncoding === 'base64'
      ? base64
      : 'data:' + mimeType + ';base64,' + base64
  })
  const parameters = Object.fromEntries(
    (route.parameters ?? []).flatMap(({ key, type, default: fallback }) => {
      const value = options?.parameters?.[key] ?? fallback
      if (value === undefined) return []
      return [
        [
          key,
          type === 'number'
            ? Number(value)
            : type === 'boolean'
              ? value === 'true'
              : value,
        ],
      ]
    }),
  )
  const variables: Record<string, unknown> = {
    model,
    prompt: message.content,
    references,
    referenceInput: references.length > 1 ? references : references[0],
    firstFrame: references[0],
    lastFrame: references[1],
  }
  for (const [key, value] of Object.entries(parameters)) {
    variables['params.' + key] = value
    if (references.length === 0) variables['textParams.' + key] = value
  }
  const body = expand(route.body, variables) as
    Record<string, unknown> | undefined
  if (!body)
    throw new ProviderError('configuration', '媒体请求配置没有生成有效请求体')
  return { body, hasImages: references.length > 0 }
}

function expand(
  template: unknown,
  variables: Record<string, unknown>,
): unknown {
  if (typeof template === 'string') {
    const match = MEDIA_TEMPLATE_SLOT.exec(template)
    return match
      ? Object.hasOwn(variables, match[1])
        ? variables[match[1]]
        : undefined
      : template
  }
  if (Array.isArray(template))
    return template.flatMap((item) => {
      const value = expand(item, variables)
      return value === undefined ? [] : [value]
    })
  if (template === null || typeof template !== 'object') return template
  const { $if, ...entries } = template as Record<string, unknown>
  if (
    $if !== undefined &&
    (typeof $if !== 'string' ||
      !Object.hasOwn(variables, $if) ||
      variables[$if] === undefined)
  )
    return undefined
  return Object.fromEntries(
    Object.entries(entries).flatMap(([key, item]) => {
      const value = expand(item, variables)
      return value === undefined ? [] : [[key, value]]
    }),
  )
}
