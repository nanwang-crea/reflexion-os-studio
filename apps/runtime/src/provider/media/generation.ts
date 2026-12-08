import { setTimeout as delay } from 'node:timers/promises'
import {
  GeneratedImageResponseSchema,
  GeneratedVideoJobSchema,
  invalidMediaOption,
  mediaKind,
  type ApiFormat,
  MAX_GENERATED_IMAGE_BYTES,
} from '@reflexion-os-studio/contracts'
import { generateConfigured } from './configured-generation.js'
import { generateHappyHorse } from './dashscope-happyhorse.js'
import { recoverableTask } from './task-recovery.js'
import { downloadMedia, downloadVideo } from './download.js'
import { providerEndpoint } from '../endpoint.js'
import { StreamCallbackError } from '../shared.js'
import { ProviderError } from '../provider-error.js'
import type {
  StreamChatOptions,
  StreamChatResult,
  VideoDownload,
} from '../types.js'
import { readMediaJson, requestMedia } from './transport.js'

export async function generateMedia(
  options: StreamChatOptions,
  format: ApiFormat,
): Promise<StreamChatResult> {
  const video = mediaKind(format) === 'video'
  const media = options.mediaOptions ?? {}
  if (invalidMediaOption(format, options.model, media, options.mediaRoute))
    throw new ProviderError('configuration', '所选模型不支持当前生成参数')
  const timeout = AbortSignal.timeout(
    options.timeoutMs ?? (video ? 900_000 : 180_000),
  )
  const signal = AbortSignal.any([options.signal, timeout])
  const message = options.messages[0]
  if (
    message?.role !== 'user' ||
    !message.content.trim() ||
    options.messages.length !== 1
  )
    throw new ProviderError('configuration', '请输入媒体生成提示词')
  const images = message.images ?? []
  const body = { model: options.model, prompt: message.content }
  const completed: StreamChatResult = {
    content: '',
    reasoning: '',
    finishReason: 'stop',
    toolCalls: [],
  }
  try {
    if (format === 'configured-images' || format === 'configured-videos') {
      if (!options.mediaRoute)
        throw new ProviderError('configuration', '模型缺少生成协议')
      const result = await generateConfigured(
        options,
        signal,
        message,
        options.mediaRoute,
        video,
      )
      return result.video
        ? withVideo(completed, result.video)
        : { ...completed, generatedImages: result.images }
    }
    if (format === 'dashscope-happyhorse') {
      return withVideo(
        completed,
        await generateHappyHorse(options, signal, message),
      )
    }
    if (video) {
      if (
        images.length > 1 ||
        images.some((image) => !image.base64 || image.mimeType === 'image/gif')
      )
        throw new ProviderError(
          'configuration',
          '视频生成支持一张 PNG、JPEG 或 WebP 参考图',
        )
      const reference = images[0]
      const endpoint = providerEndpoint(options.baseUrl, 'videos', {
        mode: options.endpointMode,
        version: 'root',
      })
      const payload = {
        ...body,
        size: media.size,
        seconds: media.seconds,
        ...(reference
          ? {
              input_reference: {
                image_url:
                  'data:' + reference.mimeType + ';base64,' + reference.base64,
              },
            }
          : {}),
      }
      const recovery = recoverableTask(options, [format, endpoint, payload])
      let jobId = recovery.id
      let job = jobId
        ? undefined
        : await parseVideoJob(
            await requestMedia(options, signal, endpoint, payload),
          )
      if (!jobId && job) {
        jobId = job.id
        recovery.save(jobId)
      }
      const status = new URL(endpoint)
      status.pathname = status.pathname.replace(/\/+$/, '') + '/' + jobId
      job ??= await parseVideoJob(
        await requestMedia(options, signal, status.href),
      )
      if (job.id !== jobId)
        throw new ProviderError('provider_protocol', '视频任务 ID 不一致')
      while (job.status === 'queued' || job.status === 'in_progress') {
        await delay(2500, undefined, { signal })
        job = await parseVideoJob(
          await requestMedia(options, signal, status.href),
        )
        if (job.id !== jobId)
          throw new ProviderError('provider_protocol', '视频任务 ID 不一致')
      }
      if (job.status !== 'completed') {
        recovery.clear()
        throw new ProviderError('provider', '供应商未能完成视频生成')
      }
      status.pathname += '/content'
      const bytes = await downloadVideo(options, signal, status)
      return withVideo(completed, bytes)
    }
    const resource = images.length ? 'images/edits' : 'images/generations'
    const endpoint = new URL(
      providerEndpoint(options.baseUrl, resource, {
        mode: options.endpointMode,
        version: 'root',
      }),
    )
    const imageBody = {
      ...body,
      size: media.size,
      quality: media.quality,
      output_format: media.outputFormat,
      n: media.count ? Number(media.count) : undefined,
    }
    let payload: FormData | typeof imageBody = imageBody
    if (images.length) {
      const form = new FormData()
      for (const [name, value] of Object.entries(imageBody)) {
        if (value !== undefined) form.set(name, String(value))
      }
      for (const [index, image] of images.entries()) {
        if (!image.base64)
          throw new ProviderError('configuration', '参考图尚未加载')
        form.append(
          'image[]',
          new Blob([new Uint8Array(Buffer.from(image.base64, 'base64'))], {
            type: image.mimeType,
          }),
          'reference-' + (index + 1) + '.' + image.mimeType.split('/')[1],
        )
      }
      payload = form
    }
    const response = await requestMedia(options, signal, endpoint.href, payload)
    const parsed = GeneratedImageResponseSchema.safeParse(
      await readMediaJson(response, 24 * 1024 * 1024),
    )
    if (!parsed.success)
      throw new ProviderError(
        'provider_protocol',
        '图片 API 需要返回 data[].b64_json 或 data[].url',
      )
    const generatedImages: string[] = []
    for (const image of parsed.data.data) {
      const base64 =
        'b64_json' in image
          ? image.b64_json
          : (
              await downloadMedia(
                options,
                signal,
                new URL(image.url),
                MAX_GENERATED_IMAGE_BYTES,
              )
            ).toString('base64')
      if (Buffer.byteLength(base64, 'base64') > MAX_GENERATED_IMAGE_BYTES)
        throw new ProviderError('provider_protocol', '生成图片超过大小上限')
      generatedImages.push(base64)
    }
    return { ...completed, generatedImages }
  } catch (error) {
    options.signal.throwIfAborted()
    if (timeout.aborted)
      throw new ProviderError('timeout', '等待媒体生成结果超时')
    if (error instanceof ProviderError || error instanceof StreamCallbackError)
      throw error
    throw new ProviderError('provider', '读取媒体生成结果失败')
  }
}

async function parseVideoJob(response: Response) {
  const parsed = GeneratedVideoJobSchema.safeParse(
    await readMediaJson(response, 1024 * 1024),
  )
  if (!parsed.success)
    throw new ProviderError(
      'provider_protocol',
      '视频 API 返回了无效的任务状态',
    )
  return parsed.data
}

function withVideo(
  result: StreamChatResult,
  bytes: Buffer | VideoDownload,
): StreamChatResult {
  if (!Buffer.isBuffer(bytes))
    return { ...result, generatedVideoDownload: bytes }
  if (bytes.byteLength < 16 || bytes.toString('ascii', 4, 8) !== 'ftyp')
    throw new ProviderError(
      'provider_protocol',
      '视频接口没有返回有效的 MP4 文件',
    )
  return { ...result, generatedVideo: bytes }
}
