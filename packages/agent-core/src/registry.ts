import type { JsonValue, ToolSpec } from '@reflexion-os-studio/contracts'
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js'
import { invalidArguments } from './tools/argument-errors.js'
import type {
  ToolCallRequest,
  ToolDefinition,
  ToolExecutionArgs,
  ToolResult,
} from './types.js'

/**
 * 工具注册表：统一的工具声明与执行入口。
 * 未知工具、非 JSON 参数都以 isError 结果回传模型（可自纠），
 * 而不是打断整个 Run；工具内部异常同样折叠为错误结果。
 * 参数在权限判断与执行前统一按 ToolDefinition.parameters 校验；工具内部仍可
 * 承担跨字段状态约束，但不再各自重复基础形状校验。
 */
export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>()
  private readonly validators = new Map<string, ValidateFunction>()
  private readonly ajv = new Ajv2020({ allErrors: true, strict: false })

  constructor(
    private readonly availableTools?: () => ReadonlySet<string> | null,
  ) {}

  register(definition: ToolDefinition): void {
    if (this.tools.has(definition.name)) {
      throw new Error(`tool already registered: ${definition.name}`)
    }
    this.validators.set(
      definition.name,
      this.ajv.compile(definition.parameters as object),
    )
    this.tools.set(definition.name, definition)
  }

  list(): ToolDefinition[] {
    const allowed = this.availableTools?.()
    return [...this.tools.values()].filter(
      (tool) => allowed == null || allowed.has(tool.name),
    )
  }

  specs(): ToolSpec[] {
    return this.list().map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    }))
  }

  has(name: string): boolean {
    return this.tools.has(name) && (this.availableTools?.()?.has(name) ?? true)
  }

  validateRequest(
    request: ToolCallRequest,
  ):
    | { ok: true; tool: ToolDefinition; args: JsonValue }
    | { ok: false; result: ToolResult } {
    const tool = this.tools.get(request.name)
    if (!tool || !this.has(request.name)) {
      return {
        ok: false,
        result: {
          content: `unknown tool: ${request.name}`,
          isError: true,
          code: 'unsupported',
        },
      }
    }
    let args: JsonValue
    try {
      args = parseJsonArgs(request.arguments)
    } catch {
      return {
        ok: false,
        result: invalidArguments(tool, [
          {
            path: [],
            message:
              'not valid JSON: arguments 必须是完整 JSON 对象，不要使用 Markdown 代码围栏或只在正文描述参数。',
          },
        ]),
      }
    }
    const validator = this.validators.get(request.name)!
    if (!validator(args)) {
      const issues = (validator.errors ?? []).map((error) => {
        const path = error.instancePath
          .split('/')
          .slice(1)
          .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'))
        if (error.keyword === 'required')
          path.push(String(error.params.missingProperty))
        if (error.keyword === 'additionalProperties')
          path.push(String(error.params.additionalProperty))
        return {
          path,
          message: (error.message ?? 'is invalid').replace(
            /^must be (string|number|integer|object|array|boolean|null)$/,
            'must be a $1',
          ),
        }
      })
      return { ok: false, result: invalidArguments(tool, issues) }
    }
    if (tool.argumentSchema) {
      try {
        const parsed = tool.argumentSchema.safeParse(args)
        if (!parsed.success)
          return {
            ok: false,
            result: invalidArguments(
              tool,
              parsed.error.issues.map((issue) => ({
                path: issue.path.map(String),
                message: issue.message,
              })),
            ),
          }
      } catch {
        return {
          ok: false,
          result: {
            content: '工具参数校验内部异常，尚未执行；不要原样重试。',
            isError: true,
            code: 'internal_error',
          },
        }
      }
    }
    return { ok: true, tool, args }
  }

  /** 解析并执行一次工具调用；仅任务取消上抛，其余错误折叠为 isError 结果。 */
  async call(
    request: ToolCallRequest,
    signal: AbortSignal,
    grant?: string,
    toolCallId = request.id,
  ): Promise<ToolResult> {
    signal.throwIfAborted()
    const validated = this.validateRequest(request)
    if (!validated.ok) return validated.result
    const executionArgs: ToolExecutionArgs = {
      args: validated.args,
      toolCallId,
      protocolToolCallId: request.id,
      signal,
      grant,
    }
    try {
      return await validated.tool.execute(executionArgs)
    } catch (error) {
      signal.throwIfAborted()
      if (
        error instanceof Error &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
      ) {
        return {
          content:
            '工具请求已中止或超时，任务仍在运行；请核对结果后选择其他来源或操作，不要自动重复可能已生效的操作',
          isError: true,
          code: 'tool_error',
          replayUnsafe: true,
        }
      }
      return {
        content:
          'tool failed because the runtime entered an inconsistent internal state; do not retry unchanged',
        isError: true,
        code: 'internal_error',
      }
    }
  }
}

function parseJsonArgs(arguments_: string): JsonValue {
  if (arguments_.trim() === '') return {}
  const parsed: unknown = JSON.parse(arguments_)
  return parsed as JsonValue
}
