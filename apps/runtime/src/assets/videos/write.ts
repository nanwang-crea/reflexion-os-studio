import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { VideoDownload } from '../../provider/types.js'
import { ProviderError } from '../../provider.js'

export async function writeGeneratedVideo(
  path: string,
  input: Buffer | VideoDownload,
  runSignal: AbortSignal,
  limit: number,
): Promise<{ size: number; hash: string }> {
  const signal = Buffer.isBuffer(input) ? runSignal : input.signal
  const source = Buffer.isBuffer(input)
    ? Readable.from([input])
    : Readable.fromWeb(
        input.stream as unknown as import('node:stream/web').ReadableStream<Uint8Array>,
      )
  const hash = createHash('sha256')
  let size = 0
  try {
    await pipeline(
      source,
      async function* (chunks: AsyncIterable<Uint8Array>) {
        const header = Buffer.alloc(16)
        let headerSize = 0
        for await (const chunk of chunks) {
          size += chunk.byteLength
          if (size > limit)
            throw new ProviderError('provider_protocol', '视频下载超过大小上限')
          if (headerSize < header.length) {
            const take = Math.min(chunk.byteLength, header.length - headerSize)
            header.set(chunk.subarray(0, take), headerSize)
            headerSize += take
            if (
              headerSize === header.length &&
              header.toString('ascii', 4, 8) !== 'ftyp'
            )
              throw new ProviderError(
                'provider_protocol',
                '视频接口没有返回有效的 MP4 文件',
              )
          }
          hash.update(chunk)
          yield chunk
        }
        if (headerSize < header.length)
          throw new ProviderError('provider_protocol', '视频下载内容不完整')
      },
      createWriteStream(path, { flags: 'wx' }),
      { signal },
    )
  } catch (error) {
    runSignal.throwIfAborted()
    if (error instanceof ProviderError) throw error
    if (signal.aborted)
      throw new ProviderError('timeout', '视频已生成，下载超时')
    throw new ProviderError('provider', '视频已生成，保存视频失败')
  }
  return { size, hash: hash.digest('hex') }
}
