import type { ToolResult } from '@reflexion-os-studio/agent-core'
import { PluginPackageError } from '../../plugins/package-error.js'
import { SkillUpdateVersionError } from '../../plugins/update-version-error.js'

/** Preserve actionable errors at the tool boundary without exposing unexpected exceptions. */
export function skillLifecycleFailure(error: unknown): ToolResult {
  if (error instanceof PluginPackageError)
    return {
      isError: true,
      code: 'tool_error',
      content: error.message,
      data: {
        reason: error.reason,
        ...(error.entry ? { entry: error.entry } : {}),
      },
    }
  if (error instanceof SkillUpdateVersionError)
    return {
      isError: true,
      code: 'tool_error',
      content: error.message,
      data: {
        reason: 'version_conflict',
        candidateVersion: error.candidateVersion,
        installedVersion: error.installedVersion,
      },
    }
  throw error
}
