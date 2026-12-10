import { WORKSPACE_PREVIEW_RANGE_BYTES } from '@reflexion-os-studio/contracts'
import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { CommandError } from '../../agent/errors.js'
import { byteRange } from '../../assets/videos/response.js'
import { requireString, type CommandHandler } from '../../command-utils.js'
import {
  assertRelativePath,
  requestSystem,
  requireWorkspaceProject,
} from '../shared.js'

export const workspacePreviewHandlers: Record<string, CommandHandler> = {
  'workspace.preview.open': async (params, { store, system, assets }) => {
    const project = requireWorkspaceProject(
      store,
      requireString(params, 'projectId'),
    )
    const path = assertRelativePath(requireString(params, 'path'))
    const id = randomBytes(24).toString('hex')
    const generation = system.currentGeneration
    const close = () => {
      if (generation === system.currentGeneration)
        void system.request('file.preview.release', { id }).catch(() => {})
    }

    try {
      const { sizeBytes, mimeType } = (await requestSystem(
        system,
        'file.preview.open',
        {
          workspaceRoot: project.folderPath,
          path,
          id,
          layout: params.mode === 'layout',
        },
      )) as { sizeBytes: number; mimeType: string }
      const read = async (
        offset: number,
        length: number,
        signal?: AbortSignal,
      ) => {
        if (system.currentGeneration !== generation)
          throw new CommandError('system_unavailable', '文件预览已失效')
        return (await system.request(
          'file.preview.read',
          { id, offset, length },
          { signal },
        )) as { dataBase64: string }
      }
      if (mimeType === 'application/pdf') {
        return {
          kind: 'pdf',
          sizeBytes,
          token: assets.localPreview.publishRange({ close, read }),
        }
      }
      return {
        kind: 'video',
        ...(await assets.localPreview.publish({
          close,
          serve: (request, response) =>
            servePreview(
              request,
              response,
              sizeBytes,
              mimeType,
              async (offset, length, signal) =>
                Buffer.from(
                  (await read(offset, length, signal)).dataBase64,
                  'base64',
                ),
            ),
        })),
      }
    } catch (error) {
      close()
      throw error
    }
  },
  'workspace.preview.read': (params, { assets }) =>
    assets.localPreview.readRange(
      requireString(params, 'token'),
      Number(params.offset),
      Number(params.length),
    ),
  'workspace.preview.release': (params, { assets }) => {
    assets.localPreview.release(requireString(params, 'token'))
    return { released: true }
  },
}

async function servePreview(
  request: IncomingMessage,
  response: ServerResponse,
  size: number,
  mimeType: string,
  read: (
    offset: number,
    length: number,
    signal: AbortSignal,
  ) => Promise<Buffer>,
): Promise<void> {
  const header = request.headers.range
  const range = header ? byteRange(header, size) : undefined
  response.setHeader('Accept-Ranges', 'bytes')
  response.setHeader('Cache-Control', 'private, no-store')
  response.setHeader('X-Content-Type-Options', 'nosniff')
  if (header && !range) {
    response.writeHead(416, { 'Content-Range': 'bytes */' + size }).end()
    return
  }
  const start = range?.start ?? 0
  const end = range?.end ?? size - 1
  if (range)
    response.setHeader('Content-Range', `bytes ${start}-${end}/${size}`)
  response.writeHead(range ? 206 : 200, {
    'Content-Type': mimeType,
    'Content-Length': end - start + 1,
  })
  if (request.method === 'HEAD' || size === 0) {
    response.end()
    return
  }
  const controller = new AbortController()
  const abort = () => controller.abort()
  response.once('close', abort)
  response.flushHeaders()
  try {
    await pipeline(async function* () {
      for (let offset = start; offset <= end;) {
        const length = Math.min(WORKSPACE_PREVIEW_RANGE_BYTES, end - offset + 1)
        const chunk = await read(offset, length, controller.signal)
        if (chunk.length !== length) throw new Error('Incomplete preview range')
        offset += length
        yield chunk
      }
    }, response)
  } finally {
    response.off('close', abort)
  }
}
