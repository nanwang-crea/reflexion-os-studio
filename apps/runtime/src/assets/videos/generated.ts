import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { MAX_STREAMED_VIDEO_BYTES } from '@reflexion-os-studio/contracts'
import type { AssetRef, Run, VideoPart } from '@reflexion-os-studio/contracts'
import { CommandError } from '../../agent/errors.js'
import type { Store } from '../../store/index.js'
import type { VideoDownload } from '../../provider/types.js'
import { writeGeneratedVideo } from './write.js'
import { nowIso } from '../../store/shared.js'

export async function persistGeneratedVideo(
  store: Store,
  run: Run,
  video: Buffer | VideoDownload,
  signal: AbortSignal,
  persistMessage: (part: VideoPart) => void,
): Promise<void> {
  signal.throwIfAborted()
  const session = store.sessions.get(run.sessionId)
  if (!session) throw new CommandError('not_found', '会话已删除')
  const assetId = randomUUID()
  const dir = join(store.dataDir, 'assets', 'sessions', session.id)
  const path = join(dir, assetId)
  await mkdir(dir, { recursive: true })
  try {
    const content = await writeGeneratedVideo(
      path,
      video,
      signal,
      MAX_STREAMED_VIDEO_BYTES,
    )
    const asset: AssetRef = {
      assetId,
      projectId: session.projectId,
      sessionId: session.id,
      uri: 'asset://' + assetId,
      kind: 'video',
      mimeType: 'video/mp4',
      ...content,
      fileName: 'generated-video.mp4',
      runId: run.id,
      nodeRunId: null,
      createdBy: 'agent',
      createdAt: nowIso(),
      metadata: { type: 'generated-video' },
      preview: 'ready',
    }
    signal.throwIfAborted()
    if (!store.sessions.get(session.id))
      throw new CommandError('not_found', '会话已删除')
    store.transaction(() => {
      store.assetStore.create(asset)
      persistMessage({ type: 'video', assetId })
    })
  } catch (error) {
    await rm(path, { force: true }).catch(() => {})
    throw error
  }
}
