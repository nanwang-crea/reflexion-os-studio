import type { ProviderEndpointMode } from '@reflexion-os-studio/contracts'

export function providerEndpoint(
  baseUrl: string,
  path: string,
  options: { mode?: ProviderEndpointMode; version?: 'always' | 'root' } = {},
): string {
  if (options.mode === 'exact') return baseUrl
  const url = new URL(baseUrl)
  const basePath = url.pathname.replace(/\/+$/, '')
  const version =
    (options.version === 'always' && !basePath.endsWith('/v1')) ||
    (options.version === 'root' && !basePath)
      ? '/v1'
      : ''
  url.pathname = basePath + version + '/' + path
  return url.toString()
}
