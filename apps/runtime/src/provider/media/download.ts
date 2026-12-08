import { lookup } from 'node:dns/promises'
import { get } from 'node:https'
import { Readable } from 'node:stream'
import { MAX_GENERATED_VIDEO_BYTES } from '@reflexion-os-studio/contracts'
import { isPublicIp } from '../../network/address-policy.js'
import { ProviderError } from '../provider-error.js'
import type { StreamChatOptions, VideoDownload } from '../types.js'
import { isMediaRedirect, readMediaBytes, requestMedia } from './transport.js'

/** Signed CDN requests carry only their own URL. DNS answers are pinned to a public address. */
async function requestPublicMedia(
  url: URL,
  signal: AbortSignal,
): Promise<Response> {
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  const { address, family } = await lookup(hostname)
  signal.throwIfAborted()
  if (!isPublicIp(address))
    throw new ProviderError('provider_protocol', '媒体下载地址必须指向公网')
  return new Promise((resolve, reject) => {
    const request = get(
      url,
      {
        signal,
        // Use a fresh connection so an existing socket cannot bypass the pinned address.
        agent: false,
        family,
        lookup: (_name, _options, done) => done(null, address, family),
      },
      (response) => {
        const status = response.statusCode ?? 500
        const headers = response.headers.location
          ? { location: response.headers.location }
          : undefined
        if (status !== 200) {
          response.destroy()
          resolve(
            new Response(null, {
              status: status >= 200 && status <= 599 ? status : 500,
              headers,
            }),
          )
          return
        }
        resolve(
          new Response(Readable.toWeb(response) as ReadableStream<Uint8Array>),
        )
      },
    )
    request.once('error', reject)
  })
}

async function mediaResponse(
  options: StreamChatOptions,
  signal: AbortSignal,
  initial: URL,
): Promise<Response> {
  const origin = new URL(options.baseUrl).origin
  let url = initial
  let trusted = url.origin === origin
  for (let redirects = 0; redirects < 5; redirects++) {
    if (url.username || url.password || (!trusted && url.protocol !== 'https:'))
      throw new ProviderError('provider_protocol', '媒体下载地址无效')
    const response = trusted
      ? await requestMedia(options, signal, url.href, undefined, true)
      : await requestPublicMedia(url, signal)
    if (!isMediaRedirect(response.status)) {
      if (!response.ok)
        throw new ProviderError(
          'provider',
          '媒体下载失败（HTTP ' + response.status + '）',
        )
      return response
    }
    const location = response.headers.get('location')
    await response.body?.cancel()
    if (!location) break
    url = new URL(location, url)
    trusted = trusted && url.origin === origin
  }
  throw new ProviderError('provider_protocol', '媒体下载重定向无效')
}

export async function downloadMedia(
  options: StreamChatOptions,
  signal: AbortSignal,
  url: URL,
  limit: number,
): Promise<Buffer> {
  return readMediaBytes(await mediaResponse(options, signal, url), limit)
}

export async function downloadVideo(
  options: StreamChatOptions,
  signal: AbortSignal,
  url: URL,
): Promise<Buffer | VideoDownload> {
  const response = await mediaResponse(options, signal, url)
  if (!options.streamVideo)
    return readMediaBytes(response, MAX_GENERATED_VIDEO_BYTES)
  if (!response.body)
    throw new ProviderError('provider_protocol', '视频下载接口返回空内容')
  return { stream: response.body, signal }
}
