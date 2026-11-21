import { WorkspaceFileMutationSchema } from '@reflexion-os-studio/contracts'
import type { CommandHandler } from '../command-utils.js'
import { requireString } from '../command-utils.js'
import {
  assertRelativePath,
  requestSystem,
  requireWorkspaceProject,
} from './shared.js'

export const workspaceFileMutationHandlers: Record<string, CommandHandler> = {
  'workspace.file_mutate': async (params, { store, system }) => {
    const project = requireWorkspaceProject(
      store,
      requireString(params, 'projectId'),
    )
    const mutation = WorkspaceFileMutationSchema.parse(params.mutation)
    const path = assertRelativePath(mutation.path)
    await requestSystem(system, 'workspace.file_mutate', {
      workspaceRoot: project.folderPath,
      ...mutation,
      path,
      ...(mutation.action === 'move'
        ? { to: assertRelativePath(mutation.to) }
        : {}),
    })
    return { ok: true }
  },
}
