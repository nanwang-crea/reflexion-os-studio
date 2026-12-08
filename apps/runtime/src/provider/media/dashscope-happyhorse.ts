import { setTimeout as delay } from 'node:timers/promises'
import {
  DashScopeVideoJobSchema,
  happyHorseMode,
} from '@reflexion-os-studio/contracts'
import { providerEndpoint } from '../endpoint.js'
import { ProviderError } from '../provider-error.js'
import type { StreamChatOptions, VideoDownload } from '../types.js'
import { recoverableTask } from './task-recovery.js'
import { downloadVideo } from './download.js'
import { readMediaJson, requestMedia } from './transport.js'

type MediaMessage = Extract<
  StreamChatOptions['messages'][number],
  { role: 'user' }
>

export async function generateHappyHorse(
  options: StreamChatOptions,
  signal: AbortSignal,
  message: MediaMessage,
): Promise<Buffer | VideoDownload> {
  const mode = happyHorseMode(options.model)
  if (!mode)
    throw new ProviderError(
      'configuration',
      'HappyHorse 适配器支持 1.0 和 1.1 的 t2v 与 i2v 模型',
    )
  const images = message.images ?? []
  const image = images[0]
  if (mode === 't2v' && images.length)
    throw new ProviderError(
      'configuration',
      '此 HappyHorse 文生视频模型只接受文字描述，请选择 i2v 模型以使用首帧图片',
    )
  if (
    mode === 'i2v' &&
    (images.length !== 1 || !image?.base64 || image.mimeType === 'image/gif')
  )
    throw new ProviderError(
      'configuration',
      '请为 HappyHorse 图生视频添加一张 PNG、JPEG 或 WebP 首帧图片',
    )
  const endpoint = providerEndpoint(
    options.baseUrl,
    'api/v1/services/aigc/video-generation/video-synthesis',
    { mode: options.endpointMode },
  )
  const { ratio, resolution, seconds } = options.mediaOptions ?? {}
  const createOptions = {
    ...options,
    headers: [
      ...(options.headers ?? []).filter(
        ({ name }) => name.toLowerCase() !== 'x-dashscope-async',
      ),
      { name: 'X-DashScope-Async', value: 'enable' },
    ],
  }
  const payload = {
    model: options.model,
    input: {
      prompt: message.content,
      ...(image
        ? {
            media: [
              {
                type: 'first_frame',
                url: 'data:' + image.mimeType + ';base64,' + image.base64,
              },
            ],
          }
        : {}),
    },
    parameters: {
      resolution,
      ratio,
      ...(seconds ? { duration: Number(seconds) } : {}),
    },
  }
  const recovery = recoverableTask(options, ['dashscope', endpoint, payload])
  let id = recovery.id
  let job = id
    ? undefined
    : await parseJob(
        await requestMedia(createOptions, signal, endpoint, payload),
      )
  if (!id && job) {
    id = job.task_id
    recovery.save(id)
  }
  const status = new URL(endpoint)
  status.pathname = '/api/v1/tasks/' + id
  job ??= await parseJob(await requestMedia(options, signal, status.href))
  if (job.task_id !== id)
    throw new ProviderError('provider_protocol', '视频任务 ID 不一致')
  while (job.task_status === 'PENDING' || job.task_status === 'RUNNING') {
    await delay(5000, undefined, { signal })
    job = await parseJob(await requestMedia(options, signal, status.href))
    if (job.task_id !== id)
      throw new ProviderError('provider_protocol', '视频任务 ID 不一致')
  }
  if (job.task_status === 'FAILED' || job.task_status === 'CANCELED')
    recovery.clear()
  if (job.task_status !== 'SUCCEEDED' || !job.video_url)
    throw new ProviderError(
      'provider',
      'HappyHorse 未返回成功的视频结果（' + job.task_status + '）',
    )
  return downloadVideo(options, signal, new URL(job.video_url))
}

async function parseJob(response: Response) {
  const parsed = DashScopeVideoJobSchema.safeParse(
    await readMediaJson(response, 1024 * 1024),
  )
  if (!parsed.success)
    throw new ProviderError(
      'provider_protocol',
      'HappyHorse 返回了无效的任务状态',
    )
  return parsed.data.output
}
