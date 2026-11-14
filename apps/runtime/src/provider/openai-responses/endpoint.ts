/** Responses profiles accept the service root or its versioned API base. */
export function responsesEndpoint(
  baseUrl: string,
  resource: 'responses' | 'models',
): string {
  const base = baseUrl.replace(/\/+$/, '')
  return `${base}${base.endsWith('/v1') ? '' : '/v1'}/${resource}`
}
