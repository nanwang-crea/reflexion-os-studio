import type { WorkspaceFileMutation } from '@reflexion-os-studio/contracts'

export interface FileMutationNotice {
  projectId: string
  mutation: WorkspaceFileMutation
}
const listeners = new Set<(notice: FileMutationNotice) => void>()
export function subscribeFileMutations(
  listener: (notice: FileMutationNotice) => void,
): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export function publishFileMutation(notice: FileMutationNotice): void {
  for (const listener of listeners) listener(notice)
}
