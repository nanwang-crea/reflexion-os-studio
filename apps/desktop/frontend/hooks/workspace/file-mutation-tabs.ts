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
  const movedIds = new Set(
    mutation.action === 'move'
      ? tabs
          .filter((tab) => affected(tab.path))
          .map((tab) => tabIdOf({ ...tab, path: nextPath(tab.path) }))
      : [],
  )
  const nextDirty = new Set([...dirtyPaths].filter((path) => !affected(path)))
  const next = tabs.flatMap((tab) => {
    if (affected(tab.path))
      return mutation.action === 'move'
        ? [{ ...tab, path: nextPath(tab.path) }]
        : []
    // 磁盘目标不存在时仍可能有上一次打开的标签，保留本次移动的标签。
    if (movedIds.has(tabIdOf(tab))) {
      if (tab.mode !== 'diff') nextDirty.delete(tab.path)
      return []
    }
    return [tab]
  })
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
    dirtyPaths: nextDirty,
  }
}
