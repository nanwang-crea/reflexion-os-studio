import type { ToolResult } from '../types.js'

/** Error codes must reach every provider, including dialects without isError. */
export function toolResultContent(
  result: Pick<ToolResult, 'content' | 'code' | 'isError'>,
): string {
  return result.isError && result.code
    ? `[工具错误 ${result.code}]\n${result.content}`
    : result.content
}
