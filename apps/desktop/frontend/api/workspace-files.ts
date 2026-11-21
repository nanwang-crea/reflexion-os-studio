import type { WorkspaceFileMutation } from '@reflexion-os-studio/contracts'
import { request } from './client'
import { publishFileMutation } from '../lib/workspace-file-events'

export async function mutateWorkspaceFile(
  projectId: string,
  mutation: WorkspaceFileMutation,
): Promise<void> {
  await request('workspace.file_mutate', { projectId, mutation })
  publishFileMutation({ projectId, mutation })
}
