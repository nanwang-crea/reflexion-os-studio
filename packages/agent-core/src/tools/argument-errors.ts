import type { JsonValue } from '@reflexion-os-studio/contracts'
import type { ToolArgumentIssue, ToolDefinition, ToolResult } from '../types.js'

/** One error shape for JSON, JSON Schema and original-schema validation. */
export function invalidArguments(
  tool: ToolDefinition,
  issues: ToolArgumentIssue[],
): ToolResult {
  const schema = record(tool.parameters)
  const example = Array.isArray(schema?.examples)
    ? schema.examples[0]
    : undefined
  const guidance =
    typeof schema?.description === 'string' ? schema.description : ''
  const fields = [...new Set(issues.map((issue) => issue.path[0]))].flatMap(
    (key) => {
      const description = record(
        record(schema?.properties)?.[key ?? ''],
      )?.description
      return typeof description === 'string' ? [`${key}: ${description}`] : []
    },
  )
  const hint =
    example === undefined
      ? ''
      : ` 示例（必须替换为任务真实值，不能照抄标识或路径）：${JSON.stringify(example).slice(0, 800)}`
  return {
    content: `invalid tool arguments (invalid_request; execution=not_started): ${issues
      .map((issue) => `${['$', ...issue.path].join('.')} ${issue.message}`)
      .join(
        '; ',
      )}。${[guidance, ...fields].filter(Boolean).join('；')}。请在工具调用的 arguments 中提交完整 JSON，修改失败字段及其关联约束后重新调用，不要原样重试；仅修改无关字段不能修复错误。${hint}`,
    isError: true,
    code: 'invalid_request',
    argumentIssues: issues,
  }
}

function record(
  value: JsonValue | undefined,
): Record<string, JsonValue> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value
    : undefined
}
