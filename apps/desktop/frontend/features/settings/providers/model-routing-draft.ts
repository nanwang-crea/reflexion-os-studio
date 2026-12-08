import { ModelRoutingSchema } from '@reflexion-os-studio/runtime-client'

export function parseModelRouting(text: string) {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (error) {
    throw new Error(
      error instanceof Error
        ? 'JSON 语法错误 · ' + error.message
        : 'JSON 语法错误',
    )
  }
  const parsed = ModelRoutingSchema.safeParse(json)
  if (!parsed.success) {
    throw new Error(
      parsed.error.issues
        .map(
          ({ path, message }) =>
            (path.length ? path.join('.') : '模型协议') + ' · ' + message,
        )
        .join('\n'),
    )
  }
  return parsed.data
}
