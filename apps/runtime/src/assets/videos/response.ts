import type { IncomingMessage, ServerResponse } from 'node:http'
import { pipeline } from 'node:stream/promises'
import type { AssetService } from '../service.js'

export function byteRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header)
  if (size === 0 || !match || (!match[1] && !match[2])) return
  if (
    match
      .slice(1)
      .some((value) => value && !Number.isSafeInteger(Number(value)))
  )
    return
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]))
  const end =
    match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  if (start < size && start <= end) return { start, end }
}

export async function serveGeneratedVideo(
  assets: AssetService,
  assetId: string,
  request: IncomingMessage,
  response: ServerResponse,
) {
  const opened = await assets.openVideo(assetId)
  if (!opened) {
    response.writeHead(404).end()
    return
  }
  const { file, size } = opened
  let reading = false
  try {
    if (response.destroyed) return
    const header = request.headers.range
    const range = header ? byteRange(header, size) : undefined
    response.setHeader('Accept-Ranges', 'bytes')
    response.setHeader('Cache-Control', 'private, no-store')
    if (header && !range) {
      response.writeHead(416, { 'Content-Range': 'bytes */' + size }).end()
      return
    }
    response.setHeader('Content-Type', 'video/mp4')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    if (range)
      response.setHeader(
        'Content-Range',
        `bytes ${range.start}-${range.end}/${size}`,
      )
    response.setHeader(
      'Content-Length',
      range ? range.end - range.start + 1 : size,
    )
    response.writeHead(range ? 206 : 200)
    if (request.method === 'HEAD') {
      response.end()
      return
    }
    const stream = file.createReadStream(range)
    reading = true
    await pipeline(stream, response)
  } catch {
    response.destroy()
  } finally {
    if (!reading) await file.close()
  }
}
