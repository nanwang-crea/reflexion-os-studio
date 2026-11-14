import {
  IMAGE_GENERATION_COMMAND,
  ImageMimeTypeSchema,
  type ImagePart,
  type Run,
} from '@reflexion-os-studio/contracts'
import type { ModelMessage } from '@reflexion-os-studio/agent-core'
import type { ProviderRuntimeConfig } from '../context/budget.js'
import { CommandError } from '../errors.js'
import { ProviderError } from '../../provider.js'
import {
  detectImageMime,
  uploadImageAsset,
} from '../../assets/images/upload.js'
import { AssetService } from '../../assets/service.js'
import type { Store } from '../../store/index.js'

export function imageGenerationInput(
  store: Store,
  run: Run,
  provider: ProviderRuntimeConfig,
): ModelMessage[] | undefined {
  if (run.parentRunId !== null) return
  let original = run
  const seen = new Set([run.id])
  while (original.retryOfRunId !== null) {
    const previous = store.runs.get(original.retryOfRunId)
    if (
      !previous ||
      previous.sessionId !== run.sessionId ||
      seen.has(previous.id)
    )
      return
    seen.add(previous.id)
    original = previous
  }
  const user = store.messages.findUserByRun(run.sessionId, original.id)
  if (!user) return
  const [command] = user.content.trimStart().split(/\s+/, 1)
  if (command !== IMAGE_GENERATION_COMMAND) return
  const prompt = user.content.trimStart().slice(command.length).trim()
  if (!prompt)
    throw new CommandError('invalid_request', '请输入图片描述或修改要求')
  if (provider.apiFormat !== 'openai-responses')
    throw new CommandError(
      'invalid_request',
      '生成图片需要选择支持图片生成的 OpenAI Responses 模型',
    )
  if (user.parts.some((part) => part.type === 'file'))
    throw new CommandError('invalid_request', '生成图片只支持图片作为附件')
  const images = user.parts.filter((part) => part.type === 'image')
  return [
    { role: 'user', content: prompt, ...(images.length ? { images } : {}) },
  ]
}

export async function persistGeneratedImages(
  store: Store,
  run: Run,
  images: string[],
  signal: AbortSignal,
  persistMessage: (parts: ImagePart[]) => void,
): Promise<void> {
  const parts: ImagePart[] = []
  try {
    for (const [index, base64] of images.entries()) {
      signal.throwIfAborted()
      const mime = ImageMimeTypeSchema.safeParse(
        detectImageMime(Buffer.from(base64, 'base64')),
      )
      if (!mime.success)
        throw new ProviderError('provider_protocol', '生成图片的文件格式无效')
      const suffix = mime.data.split('/')[1]
      const asset = await uploadImageAsset(
        store,
        store.dataDir,
        {
          sessionId: run.sessionId,
          fileName: `generated-${index + 1}.${suffix}`,
          mimeType: mime.data,
          base64,
        },
        { runId: run.id, metadata: { type: 'generated-image' } },
      )
      parts.push({ type: 'image', assetId: asset.assetId, mimeType: mime.data })
    }
    signal.throwIfAborted()
    if (parts.some((part) => !store.assetStore.get(part.assetId)))
      throw new CommandError('not_found', '生成图片已删除')
    persistMessage(parts)
  } catch (error) {
    const assets = new AssetService(store, store.dataDir)
    await Promise.allSettled(parts.map((part) => assets.delete(part.assetId)))
    throw error
  }
}
