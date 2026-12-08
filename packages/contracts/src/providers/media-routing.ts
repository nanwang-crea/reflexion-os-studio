import { z } from 'zod'
import type {
  ApiFormat,
  ProviderProfile,
} from '../entities/integrations/providers.js'
import { mediaKind } from './media-options.js'

export const ModelPurposeSchema = z.enum(['chat', 'image', 'video'])
export type ModelPurpose = z.infer<typeof ModelPurposeSchema>

const field = z
  .string()
  .regex(/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/)
  .max(160)
const outputField = z
  .string()
  .regex(/^[a-zA-Z0-9_-]+(?:\.(?:[a-zA-Z0-9_-]+|\*))*$/)
  .max(160)
const name = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/)
  .max(48)
const path = z
  .string()
  .regex(/^(?!\/\/)[a-zA-Z0-9_/-]+$/)
  .max(240)
const taskPath = z
  .string()
  .max(240)
  .refine((value) => {
    const variable = value.match(/\{id\}/g)
    return (
      (variable?.length ?? 0) <= 1 &&
      path.safeParse(value.replace('{id}', 'job-id')).success
    )
  }, '请填写相对路径，可用 {id} 指定任务 ID 的位置')
export const MEDIA_CONFIG_LIMIT = 32768
export const MEDIA_TEMPLATE_SLOT = /^\{\{([a-zA-Z][\w.]*)\}\}$/

const parameter = z
  .strictObject({
    key: name,
    label: z.string().trim().min(1).max(60),
    choices: z.array(z.string().min(1).max(80)).min(1).max(40),
    type: z.enum(['string', 'number', 'boolean']).optional(),
    default: z.string().max(80).optional(),
  })
  .superRefine((input, ctx) => {
    if (
      (input.default !== undefined && !input.choices.includes(input.default)) ||
      new Set(input.choices).size !== input.choices.length ||
      (input.type === 'number' &&
        input.choices.some(
          (value) => !value.trim() || !Number.isFinite(Number(value)),
        )) ||
      (input.type === 'boolean' &&
        input.choices.some((value) => value !== 'true' && value !== 'false'))
    )
      ctx.addIssue({
        code: 'custom',
        path: ['choices'],
        message: '参数选项重复或与声明类型不匹配',
      })
  })

const task = z
  .strictObject({
    id: field,
    status: field,
    pending: z.array(z.string().min(1).max(80)).min(1).max(12),
    succeeded: z.array(z.string().min(1).max(80)).min(1).max(12),
    failed: z.array(z.string().min(1).max(80)).max(12).optional(),
    query: taskPath,
    queryWithImages: taskPath.optional(),
    intervalMs: z.number().int().min(1000).max(30000).optional(),
  })
  .refine(
    (value) =>
      new Set([...value.pending, ...value.succeeded, ...(value.failed ?? [])])
        .size ===
      value.pending.length +
        value.succeeded.length +
        (value.failed?.length ?? 0),
    {
      path: ['succeeded'],
      message: '等待状态和成功状态不能重叠',
    },
  )

const output = z
  .strictObject({
    url: outputField.optional(),
    base64: outputField.optional(),
  })
  .refine((value) => value.url || value.base64, '至少配置一个成品字段')

export const MediaImageInputSchema = z.object({
  maxImages: z.number().int().min(0).max(4),
  imageTypes: z
    .array(z.enum(['image/png', 'image/jpeg', 'image/webp']))
    .min(1)
    .max(3)
    .optional(),
  imageSlots: z.enum(['references', 'frames']).optional(),
})
export type MediaImageInput = z.infer<typeof MediaImageInputSchema>

export const MediaRouteSchema = z
  .strictObject({
    create: z.union([path, z.literal('')]),
    withImages: path.optional(),
    body: z.record(z.string().min(1).max(80), z.json()),
    imageEncoding: z.enum(['data-url', 'base64']).optional(),
    ...MediaImageInputSchema.shape,
    parameters: z.array(parameter).max(18).optional(),
    task: task.optional(),
    output,
    errorCode: field.optional(),
    successCode: z.union([z.string().max(48), z.number()]).optional(),
    requestId: field.optional(),
  })
  .superRefine((input, context) => {
    const variables = new Set([
      'model',
      'prompt',
      'references',
      'referenceInput',
      'firstFrame',
      'lastFrame',
    ])
    for (const { key } of input.parameters ?? []) {
      variables.add('params.' + key)
      variables.add('textParams.' + key)
    }
    if (!validTemplate(input.body, variables))
      context.addIssue({
        code: 'custom',
        path: ['body'],
        message: '请求体使用了未知变量、无效条件或超过模板上限',
      })
    if (input.imageSlots === 'frames' && input.maxImages > 2)
      context.addIssue({
        code: 'custom',
        path: ['maxImages'],
        message: '首尾帧最多使用两张图片',
      })
    if (
      input.parameters &&
      new Set(input.parameters.map(({ key }) => key)).size !==
        input.parameters.length
    )
      context.addIssue({
        code: 'custom',
        path: ['parameters'],
        message: '参数标识不能重复',
      })
    if (Boolean(input.errorCode) !== (input.successCode !== undefined))
      context.addIssue({
        code: 'custom',
        path: ['successCode'],
        message: '业务错误字段和成功码需同时配置',
      })
  })

export const ModelRoutingSchema = z
  .strictObject({
    version: z.literal(1),
    chat: z.enum(['openai-chat', 'openai-responses', 'anthropic']).optional(),
    image: MediaRouteSchema.optional(),
    video: MediaRouteSchema.optional(),
  })
  .superRefine((value, context) => {
    if (!value.chat && !value.image && !value.video)
      context.addIssue({ code: 'custom', message: '至少配置一种模型用途' })
    if (JSON.stringify(value).length > MEDIA_CONFIG_LIMIT)
      context.addIssue({ code: 'custom', message: '模型协议超过配置长度上限' })
    if (value.video && !value.video.output.url)
      context.addIssue({
        code: 'custom',
        path: ['video', 'output', 'url'],
        message: '视频协议需要成品 URL 字段',
      })
  })

function validTemplate(
  input: unknown,
  variables: ReadonlySet<string>,
  depth = 0,
): boolean {
  if (depth > 12) return false
  if (typeof input === 'string') {
    const slot = MEDIA_TEMPLATE_SLOT.exec(input)
    return slot ? variables.has(slot[1]) : !input.includes('{{')
  }
  if (Array.isArray(input))
    return input.every((item) => validTemplate(item, variables, depth + 1))
  if (input === null || typeof input !== 'object') return true
  return Object.entries(input).every(([key, value]) =>
    key === '$if'
      ? depth > 0 && typeof value === 'string' && variables.has(value)
      : !['__proto__', 'prototype', 'constructor'].includes(key) &&
        validTemplate(value, variables, depth + 1),
  )
}

export type MediaRoute = z.infer<typeof MediaRouteSchema>
export type ModelRouting = z.infer<typeof ModelRoutingSchema>

export function modelPurposes(
  profile: Pick<ProviderProfile, 'apiFormat'>,
  routing?: ModelRouting,
): ModelPurpose[] {
  if (!routing) return [mediaKind(profile.apiFormat) ?? 'chat']
  return ModelPurposeSchema.options.filter(
    (purpose) => routing[purpose] !== undefined,
  )
}

export function configuredFormat(
  purpose: ModelPurpose,
  routing: ModelRouting,
): ApiFormat | undefined {
  if (purpose === 'chat') return routing.chat
  if (!routing[purpose]) return undefined
  return purpose === 'image' ? 'configured-images' : 'configured-videos'
}
