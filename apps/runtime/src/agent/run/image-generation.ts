import {
  ImageMimeTypeSchema,
  type ImagePart,
  type Run,
} from '@reflexion-os-studio/contracts'
import { CommandError } from '../errors.js'
import { ProviderError } from '../../provider.js'
import {
  detectImageMime,
  uploadImageAsset,
} from '../../assets/images/upload.js'
import { AssetService } from '../../assets/service.js'
import type { Store } from '../../store/index.js'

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
