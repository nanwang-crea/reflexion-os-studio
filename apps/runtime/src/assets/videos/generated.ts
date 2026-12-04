import { createHash, randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AssetRef, Run, VideoPart } from '@reflexion-os-studio/contracts'
import { CommandError } from '../../agent/errors.js'
import type { Store } from '../../store/index.js'
import { nowIso } from '../../store/shared.js'

export async function persistGeneratedVideo(
  store: Store,
  run: Run,
  bytes: Buffer,
  signal: AbortSignal,
  persistMessage: (part: VideoPart) => void,
): Promise<void> {
  signal.throwIfAborted()
  const session = store.sessions.get(run.sessionId)
  if (!session) throw new CommandError('not_found', '会话已删除')
  const assetId = randomUUID()
  const asset: AssetRef = {
    assetId,
    projectId: session.projectId,
    sessionId: session.id,
    uri: 'asset://' + assetId,
    kind: 'video',
    mimeType: 'video/mp4',
    size: bytes.length,
    hash: createHash('sha256').update(bytes).digest('hex'),
    fileName: 'generated-video.mp4',
    runId: run.id,
    nodeRunId: null,
    createdBy: 'agent',
    createdAt: nowIso(),
    metadata: { type: 'generated-video' },
    preview: 'ready',
  }
  const dir = join(store.dataDir, 'assets', 'sessions', session.id)
  const path = join(dir, assetId)
  await mkdir(dir, { recursive: true })
  try {
    await writeFile(path, bytes, { flag: 'wx', signal })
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
