import path from 'node:path'
import type { ToolCallRequest, ToolResult } from './types.js'

/** Host-owned tool semantics; the core only applies declared invalidations. */
export interface FailureTrackingPolicy {
  invalidateToolPrefixes?: Readonly<Record<string, readonly string[]>>
  stateOnlyTools?: ReadonlySet<string>
}

/** 同一操作/资源/错误累计四次后拦截；参数变化不代表进展。 */
export class FailureTracker {
  private readonly failures = new Map<string, Map<string, number>>()
  private readonly revisions = new Map<string, string>()

  constructor(private readonly policy: FailureTrackingPolicy = {}) {}

  clear(): void {
    this.failures.clear()
  }

  key(request: ToolCallRequest): string | null {
    const resource = resourceFor(request)
    return resource === null ? null : `${request.name}:${resource}`
  }

  exhausted(request: ToolCallRequest): boolean {
    const resource = resourceFor(request)
    return (
      resource !== null &&
      [
        ...(this.failures.get(`${request.name}:${resource}`)?.values() ?? []),
      ].some((count) => count >= 4)
    )
  }

  record(
    request: ToolCallRequest,
    result: ToolResult,
    mutation: boolean,
  ): void {
    // Admission failures are tracked by diagnostics in the loop. Counting them
    // against a resource would also block the next correctly formed request.
    if (
      result.isError &&
      result.code === 'invalid_request' &&
      result.argumentIssues?.length &&
      !result.replayUnsafe
    )
      return
    if (!result.isError) {
      const invalidations = this.policy.invalidateToolPrefixes
      const prefixes =
        invalidations && Object.hasOwn(invalidations, request.name)
          ? invalidations[request.name]
          : []
      for (const operation of this.failures.keys()) {
        if (prefixes.some((prefix) => operation.startsWith(prefix)))
          this.failures.delete(operation)
      }
    }
    const resource = resourceFor(request)
    if (resource === null) return
    const key = `${request.name}:${resource}`
    if (result.isError) {
      const category = result.code ?? 'tool_error'
      const categories = this.failures.get(key) ?? new Map<string, number>()
      categories.set(category, (categories.get(category) ?? 0) + 1)
      this.failures.set(key, categories)
      return
    }
    let revision: string | undefined
    try {
      const data = JSON.parse(result.content)
      if (typeof data?.revision?.sha256 === 'string')
        revision = data.revision.sha256
    } catch {
      // 非文件结果不以正文变化作为外部状态变化的证据。
    }
    const previousRevision = this.revisions.get(resource)
    if (revision !== undefined) this.revisions.set(resource, revision)
    if (
      (mutation && !this.policy.stateOnlyTools?.has(request.name)) ||
      (revision !== undefined &&
        previousRevision !== undefined &&
        revision !== previousRevision)
    ) {
      for (const operation of this.failures.keys()) {
        if (operation.endsWith(`:${resource}`)) this.failures.delete(operation)
      }
    } else {
      // 成功只清除此操作；file.read 成功不会清除 file.edit 的失败。
      this.failures.delete(key)
    }
  }
}

function resourceFor(request: ToolCallRequest): string | null {
  try {
    const args = JSON.parse(request.arguments)
    if (typeof args.path === 'string') {
      const normalized = path.posix.normalize(args.path.replaceAll('\\', '/'))
      return process.platform === 'win32'
        ? normalized.toLowerCase()
        : normalized
    }
    if (typeof args.page?.tabId === 'string') return `tabId=${args.page.tabId}`
    for (const key of ['url', 'tabId', 'serverId', 'sessionId', 'planId']) {
      if (typeof args[key] === 'string') return `${key}=${args[key]}`
    }
  } catch {
    // 无法识别资源时仅使用既有精确指纹保护。
  }
  return null
}
