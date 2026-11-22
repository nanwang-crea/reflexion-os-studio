import { createHash } from 'node:crypto'
import type { ToolCallRequest, ToolResult } from '../types.js'

/** Only trusted pre-execution diagnostics count; execution errors never imply safe replay. */
export class ArgumentFailureTracker {
  private readonly failures = new Map<
    string,
    Map<string, { count: number; turn: number }>
  >()

  observe(call: ToolCallRequest, result: ToolResult, turn: number): boolean {
    if (!result.isError) {
      this.failures.delete(call.name)
      return false
    }
    if (
      result.code !== 'invalid_request' ||
      !result.argumentIssues?.length ||
      result.replayUnsafe
    )
      return false
    const issues = result.argumentIssues
    const signature = createHash('sha256')
      .update(
        JSON.stringify(issues.map((issue) => JSON.stringify(issue)).sort()),
      )
      .digest('hex')
    const counts =
      this.failures.get(call.name) ??
      new Map<string, { count: number; turn: number }>()
    const previous = counts.get(signature)
    const count = (previous?.count ?? 0) + (previous?.turn === turn ? 0 : 1)
    counts.set(signature, { count, turn })
    this.failures.set(call.name, counts)
    return count >= 5
  }
}
