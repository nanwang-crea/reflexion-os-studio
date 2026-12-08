import { setTimeout as delay } from 'node:timers/promises'
import {
  MAX_GENERATED_IMAGE_BYTES,
  MAX_MESSAGE_IMAGES,
  type MediaRoute,
} from '@reflexion-os-studio/contracts'
import type { StreamChatOptions } from '../types.js'
import { ProviderError } from '../provider-error.js'
import { providerEndpoint } from '../endpoint.js'
import { configuredPayload } from './configured-payload.js'
import { downloadMedia, downloadVideo } from './download.js'
import { recoverableTask } from './task-recovery.js'
import {
  readMediaJson,
  requestMedia,
  safeMediaIdentifier,
} from './transport.js'

type UserMessage = Extract<
  StreamChatOptions['messages'][number],
  { role: 'user' }
>
const taskId = /^[a-zA-Z0-9_-]{1,256}$/

export async function generateConfigured(
  options: StreamChatOptions,
  signal: AbortSignal,
  message: UserMessage,
  route: MediaRoute,
  video: boolean,
) {
  const { body, hasImages } = configuredPayload(
    route,
    options.model,
    message,
    options.mediaOptions,
  )
  const endpoint = configuredEndpoint(
    options.baseUrl,
    (hasImages && route.withImages) || route.create,
  )
  const task = route.task
  const queryPath = task && ((hasImages && task.queryWithImages) || task.query)
  const recovery = recoverableTask(options, [endpoint, queryPath, route, body])
  let id = task && recovery.id
  const request = async (url: string, payload?: Record<string, unknown>) =>
    checkResponse(
      await readMediaJson(
        await requestMedia(options, signal, url, payload),
        32 * 1024 * 1024,
      ),
      route,
      options,
    )
  let response = id ? undefined : await request(endpoint, body)
  if (task && queryPath) {
    if (!id) {
      const returned = readOne(response, task.id)
      id =
        typeof returned === 'string' && taskId.test(returned)
          ? returned
          : undefined
      if (!id)
        throw new ProviderError(
          'provider_protocol',
          '媒体任务未返回有效的任务 ID',
        )
      recovery.save(id)
    }
    const query = configuredEndpoint(
      options.baseUrl,
      queryPath.includes('{id}')
        ? queryPath.replace('{id}', id)
        : queryPath + '/' + id,
    )
    if (!response || !readOne(response, task.status))
      response = await request(query)
    while (true) {
      if (readOne(response, task.id) !== id)
        throw new ProviderError('provider_protocol', '媒体任务 ID 不一致')
      const status = readOne(response, task.status)
      if (typeof status !== 'string')
        throw new ProviderError('provider_protocol', '媒体任务未返回有效状态')
      if (task.succeeded.includes(status)) break
      if (!task.pending.includes(status)) {
        // An explicit rejection is terminal. Unmapped states retain the task for retry.
        if (
          task.failed?.includes(status) ||
          ['failed', 'canceled', 'cancelled', 'expired'].includes(
            status.toLowerCase(),
          )
        )
          recovery.clear()
        throw providerFailure(
          response,
          route,
          options,
          '供应商任务未完成',
          status,
        )
      }
      await delay(task.intervalMs ?? 4000, undefined, { signal })
      response = await request(query)
    }
  }
  const urls = route.output.url ? readFields(response, route.output.url) : []
  if (video) {
    const url = validUrl(urls[0])
    if (!url)
      throw new ProviderError(
        'provider_protocol',
        '生成成功，但未返回有效的视频地址',
      )
    return { video: await downloadVideo(options, signal, url) }
  }

  const base64 = route.output.base64
    ? readFields(response, route.output.base64)
    : []
  const count = Math.max(urls.length, base64.length)
  if (!count || count > MAX_MESSAGE_IMAGES)
    throw new ProviderError('provider_protocol', '媒体 API 返回的图片数量无效')
  const images: string[] = []
  for (let index = 0; index < count; index++) {
    const inline = base64[index]
    const url = validUrl(urls[index])
    if (typeof inline !== 'string' && !url) continue
    const bytes =
      typeof inline === 'string'
        ? Buffer.from(inline, 'base64')
        : await downloadMedia(options, signal, url!, MAX_GENERATED_IMAGE_BYTES)
    if (!bytes.length || bytes.length > MAX_GENERATED_IMAGE_BYTES)
      throw new ProviderError('provider_protocol', '生成图片为空或超过大小上限')
    images.push(bytes.toString('base64'))
  }
  if (!images.length)
    throw new ProviderError('provider_protocol', '媒体 API 未返回可用的图片')
  return { images }
}

function configuredEndpoint(base: string, path: string): string {
  if (!path) return base
  if (!path.startsWith('/')) return providerEndpoint(base, path)
  const endpoint = new URL(base)
  endpoint.pathname = path
  return endpoint.href
}

function readFields(input: unknown, path: string): unknown[] {
  return path.split('.').reduce<unknown[]>(
    (values, field) =>
      values.flatMap((value) => {
        if (field === '*') return Array.isArray(value) ? value : []
        if (
          value !== null &&
          typeof value === 'object' &&
          Object.hasOwn(value, field)
        )
          return [(value as Record<string, unknown>)[field]]
        // Retain position so that mixed URL and inline results remain aligned.
        return values.length > 1 ? [undefined] : []
      }),
    [input],
  )
}

function readOne(input: unknown, path: string): unknown {
  return readFields(input, path)[0]
}

function validUrl(input: unknown): URL | undefined {
  if (typeof input !== 'string') return undefined
  const url = URL.parse(input)
  return url &&
    !url.username &&
    !url.password &&
    ['https:', 'http:'].includes(url.protocol)
    ? url
    : undefined
}

function checkResponse(
  input: unknown,
  route: MediaRoute,
  options: Pick<StreamChatOptions, 'apiKey' | 'headers'>,
): unknown {
  if (route.errorCode && readOne(input, route.errorCode) !== route.successCode)
    throw providerFailure(input, route, options, '供应商拒绝了媒体请求')
  return input
}

function providerFailure(
  input: unknown,
  route: MediaRoute,
  options: Pick<StreamChatOptions, 'apiKey' | 'headers'>,
  message: string,
  status?: string,
) {
  const details = [
    status,
    route.errorCode
      ? readOne(input, route.errorCode)
      : readOne(input, 'error.code'),
    route.requestId ? readOne(input, route.requestId) : undefined,
  ]
    .map((value) => safeMediaIdentifier(value, options))
    .filter(Boolean)
  return new ProviderError(
    'provider',
    message + (details.length ? '（' + details.join(' / ') + '）' : ''),
  )
}
