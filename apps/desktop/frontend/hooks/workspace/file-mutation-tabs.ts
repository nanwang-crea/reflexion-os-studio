import type { WorkspaceFileMutation } from '@reflexion-os-studio/contracts'
import type { OpenFileTab } from '../../features/workspace/types'
import { tabIdOf } from '../../features/workspace/types'

/** 目录动作必须同步全部后代标签，避免旧路径保存把已删除文件重新创建。 */
export function applyFileMutation(
  tabs: OpenFileTab[],
  activeId: string | null,
  dirtyPaths: Set<string>,
  mutation: WorkspaceFileMutation,
) {
  if (mutation.action !== 'move' && mutation.action !== 'delete')
    return { tabs, activeId, dirtyPaths }
  const affected = (path: string) =>
    path === mutation.path || path.startsWith(`${mutation.path}/`)
  const nextPath = (path: string) =>
    mutation.action === 'move' && affected(path)
      ? mutation.to + path.slice(mutation.path.length)
      : path
  const active = tabs.find((tab) => tabIdOf(tab) === activeId)
  const next = tabs
    .filter((tab) => mutation.action !== 'delete' || !affected(tab.path))
    .map((tab) => ({ ...tab, path: nextPath(tab.path) }))
  const nextActive =
    active && affected(active.path)
      ? mutation.action === 'move'
        ? tabIdOf({ ...active, path: nextPath(active.path) })
        : next[0]
          ? tabIdOf(next[0])
          : null
      : activeId
  return {
    tabs: next,
    activeId: nextActive,
    dirtyPaths: new Set([...dirtyPaths].filter((path) => !affected(path))),
  }
}
