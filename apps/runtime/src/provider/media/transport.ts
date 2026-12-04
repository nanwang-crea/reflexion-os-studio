import { ProviderError } from '../provider-error.js'
import { StreamCallbackError } from '../shared.js'
import type { StreamChatOptions } from '../types.js'

export async function requestMedia(
  options: StreamChatOptions,
  signal: AbortSignal,
  url: string,
  body?: FormData | Record<string, unknown>,
  allowRedirect = false,
): Promise<Response> {
  const headers = new Headers(
    options.headers?.map(({ name, value }) => [name, value]),
  )
  headers.set('authorization', 'Bearer ' + options.apiKey)
  const json = body !== undefined && !(body instanceof FormData)
  if (json) headers.set('content-type', 'application/json')
  else headers.delete('content-type')
  let response: Response
  try {
    const fetchAttempt = options.attemptTracker?.fetch ?? fetch
    response = await fetchAttempt(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      signal,
      redirect: allowRedirect ? 'manual' : 'error',
      body: json ? JSON.stringify(body) : (body as FormData | undefined),
    })
  } catch (error) {
    if (error instanceof StreamCallbackError) throw error
    options.signal.throwIfAborted()
    throw new ProviderError(
      signal.aborted ? 'timeout' : 'provider',
      signal.aborted
        ? '媒体请求超时'
        : '媒体 API 请求失败，请检查地址和网络连接',
    )
  }
  if (!response.ok && !(allowRedirect && isMediaRedirect(response.status))) {
    await response.body?.cancel().catch(() => {})
    const status = response.status
    throw new ProviderError(
      status === 401 || status === 403
        ? 'authentication'
        : status === 429
          ? 'rate_limit'
          : 'provider',
      '媒体 API 请求失败（HTTP ' + status + '）',
    )
  }
  options.attemptTracker?.finish('completed')
  return response
}

export async function readMediaBytes(
  response: Response,
  limit: number,
): Promise<Buffer> {
  const reader = response.body?.getReader()
  if (!reader)
    throw new ProviderError('provider_protocol', '媒体 API 返回了空响应')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return Buffer.concat(chunks, size)
      size += value.byteLength
      if (size > limit)
        throw new ProviderError('provider_protocol', '生成结果超过媒体大小上限')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export async function readMediaJson(
  response: Response,
  limit: number,
): Promise<unknown> {
  const bytes = await readMediaBytes(response, limit)
  try {
    return JSON.parse(bytes.toString('utf8'))
  } catch {
    throw new ProviderError('provider_protocol', '媒体 API 返回了无效的 JSON')
  }
}

export function isMediaRedirect(status: number): boolean {
  return [301, 302, 303, 307, 308].includes(status)
}
