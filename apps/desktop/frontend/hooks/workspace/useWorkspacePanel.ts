import { nextSurfaceTabSequence } from '../../features/right-surface/tab-order'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type {
  DiffOpenOptions,
  OpenFileTab,
  WorkspaceOpenRequest,
} from '../../features/workspace/types'
import { applyFileMutation } from './file-mutation-tabs'
import { subscribeFileMutations } from '../../lib/workspace-file-events'
import { transport } from '../../lib/transport'
import { isSameFileTabInstance, tabIdOf } from '../../features/workspace/types'

export interface WorkspacePanelState {
  workspaceOpen: boolean
  setWorkspaceOpen: Dispatch<SetStateAction<boolean>>
  workspaceWidth: number
  setWorkspaceWidth: Dispatch<SetStateAction<number>>
  openTabs: OpenFileTab[]
  /** 当前激活标签的 ID，由 tabIdOf 生成。 */
  activeTabId: string | null
  /** 当前激活标签对应的文件路径（侧栏树高亮、保存快捷键用）。 */
  activeFilePath: string | null
  filesFocusAssetId: string | null
  setFilesFocusAssetId: Dispatch<SetStateAction<string | null>>
  workspaceRequest: WorkspaceOpenRequest | null
  setWorkspaceRequest: Dispatch<SetStateAction<WorkspaceOpenRequest | null>>
  /** 在右侧查看器打开/激活一个文件标签；重复点击只切标签不重复创建。 */
  openFile: (path: string, line?: number) => void
  openDiff: (path: string, options?: DiffOpenOptions) => void
  /** 按 tabId 关闭标签（同路径的 content 与 diff 标签互不影响）。 */
  closeTab: (id: string, expected?: OpenFileTab) => void
  /** 按 tabId 激活标签。 */
  selectTab: (id: string) => void
  /** 切换项目时清空属于上一个项目的文件标签与聚焦。 */
  resetWorkspaceFiles: () => void
  /** 重载磁盘内容，保留仍有未保存修改的编辑器。 */
  reloadAllTextTabs: (
    preserve?: ReadonlySet<string>,
    discard?: ReadonlySet<string>,
  ) => void
  /** 已修改未保存的文件路径集合（按 path 键控，仅 content 标签会脏）。 */
  dirtyPaths: Set<string>
  /** 编辑内核脏状态上抛入口（值不变时 no-op，防键击级重渲染）。 */
  setTabDirty: (path: string, dirty: boolean) => void
}

interface FileTabState {
  tabs: OpenFileTab[]
  activeId: string | null
  dirtyPaths: Set<string>
}

function initialFileTabs(): FileTabState {
  return { tabs: [], activeId: null, dirtyPaths: new Set() }
}

function closeFileTab(
  state: FileTabState,
  id: string,
  expected?: OpenFileTab,
): FileTabState {
  const index = state.tabs.findIndex((tab) => tabIdOf(tab) === id)
  if (index === -1) return state
  const closing = state.tabs[index]
  if (expected && !isSameFileTabInstance(closing, expected)) return state
  const tabs = state.tabs.filter((tab) => tab !== closing)
  const neighbor = tabs[Math.min(index, tabs.length - 1)]
  const activeId =
    state.activeId === id
      ? neighbor
        ? tabIdOf(neighbor)
        : null
      : state.activeId
  let dirtyPaths = state.dirtyPaths
  if (closing.mode !== 'diff' && dirtyPaths.has(closing.path)) {
    dirtyPaths = new Set(dirtyPaths)
    dirtyPaths.delete(closing.path)
  }
  return { tabs, activeId, dirtyPaths }
}

/**
 * 对话右侧文件工作区面板状态：开合/宽度偏好持久化，文件标签、激活标签、
 * 资产聚焦与资源定位请求只在内存中维护（标签跟随当前项目生命周期）。
 * 标签身份包含类型和路径，同一路径允许同时存在
 * content 与 diff 两个标签，互不串扰；dirtyPaths 仍按 path 键控。
 */
export function useWorkspacePanel(
  projectId: string | null,
): WorkspacePanelState {
  const [workspaceOpen, setWorkspaceOpen] = useState(
    () => localStorage.getItem('reflexion.workspacePanel') === '1',
  )
  const [workspaceWidth, setWorkspaceWidth] = useState(() => {
    const stored = Number(localStorage.getItem('reflexion.workspaceWidth'))
    return Number.isFinite(stored) && stored >= 280 ? stored : 420
  })
  // 标签列表、激活项和脏标记按同一队列更新，连续操作读取上一次操作的结果。
  const [{ tabs: openTabs, activeId: activeTabId, dirtyPaths }, setFileTabs] =
    useState<FileTabState>(initialFileTabs)
  // 激活标签对应的 path：侧栏文件树高亮与保存快捷键按 path 消费。
  const activeFilePath =
    openTabs.find((tab) => tabIdOf(tab) === activeTabId)?.path ?? null
  // 资源链接里的 asset:// 定位请求，转发给侧栏资产视图聚焦。
  const [filesFocusAssetId, setFilesFocusAssetId] = useState<string | null>(
    null,
  )
  // 资源链接点击产生的面板定位请求；nonce 区分每次点击。
  const [workspaceRequest, setWorkspaceRequest] =
    useState<WorkspaceOpenRequest | null>(null)

  const projectIdRef = useRef(projectId)
  projectIdRef.current = projectId

  const setTabDirty = useCallback((path: string, dirty: boolean): void => {
    setFileTabs((state) => {
      if (state.dirtyPaths.has(path) === dirty) return state
      const dirtyPaths = new Set(state.dirtyPaths)
      if (dirty) dirtyPaths.add(path)
      else dirtyPaths.delete(path)
      return { ...state, dirtyPaths }
    })
  }, [])

  useEffect(() => {
    localStorage.setItem('reflexion.workspacePanel', workspaceOpen ? '1' : '0')
  }, [workspaceOpen])

  useEffect(() => {
    localStorage.setItem('reflexion.workspaceWidth', String(workspaceWidth))
  }, [workspaceWidth])

  const openFile = useCallback((path: string, line?: number): void => {
    const nonce = nextSurfaceTabSequence()
    const activeId = tabIdOf({ path })
    setFileTabs((state) => {
      // 只在 content 标签里找同路径项：仅有 diff 标签时应新建 content 标签。
      const existing = state.tabs.find((tab) => tabIdOf(tab) === activeId)
      // 每次打开都发出导航意图；无行号时保留编辑器位置，不沿用旧定位请求。
      const tabs = existing
        ? state.tabs.map((tab) =>
            tab === existing ? { ...tab, line, nonce } : tab,
          )
        : [...state.tabs, { path, line, nonce, openedAt: nonce }]
      return { ...state, tabs, activeId }
    })
    setWorkspaceOpen(true)
  }, [])

  const openDiff = useCallback(
    (path: string, options: DiffOpenOptions = {}): void => {
      const nonce = nextSurfaceTabSequence()
      const activeId = tabIdOf({ path, mode: 'diff' })
      setFileTabs((state) => {
        const existing = state.tabs.find((tab) => tabIdOf(tab) === activeId)
        // 本次参数完整替换旧 diff，避免历史快照残留在实时 Git 差异里。
        const next: OpenFileTab = {
          ...options,
          path,
          mode: 'diff',
          nonce,
          openedAt: existing ? existing.openedAt : nonce,
        }
        const tabs = existing
          ? state.tabs.map((tab) => (tab === existing ? next : tab))
          : [...state.tabs, next]
        return { ...state, tabs, activeId }
      })
      setWorkspaceOpen(true)
    },
    [],
  )

  const closeTab = useCallback((id: string, expected?: OpenFileTab): void => {
    setFileTabs((state) => closeFileTab(state, id, expected))
  }, [])

  useEffect(
    () =>
      transport.onEvent((event) => {
        if (
          event.type !== 'workspace.changed' ||
          event.projectId !== projectIdRef.current ||
          !event.kind.startsWith('Remove') ||
          !/^\.reflexion-studio\/plans\/[a-f0-9-]{36}\.md$/i.test(event.path)
        )
          return
        const id = tabIdOf({ path: event.path })
        setFileTabs((state) =>
          state.dirtyPaths.has(event.path) ? state : closeFileTab(state, id),
        )
      }),
    [],
  )

  useEffect(
    () =>
      subscribeFileMutations(({ projectId: changedProject, mutation }) => {
        if (
          changedProject !== projectIdRef.current ||
          (mutation.action !== 'move' && mutation.action !== 'delete')
        )
          return
        setFileTabs((state) =>
          applyFileMutation(
            state.tabs,
            state.activeId,
            state.dirtyPaths,
            mutation,
          ),
        )
      }),
    [],
  )

  const selectTab = useCallback((id: string): void => {
    setFileTabs((state) =>
      state.activeId !== id && state.tabs.some((tab) => tabIdOf(tab) === id)
        ? { ...state, activeId: id }
        : state,
    )
  }, [])

  const resetWorkspaceFiles = useCallback((): void => {
    setFileTabs(initialFileTabs())
    setFilesFocusAssetId(null)
  }, [])

  const reloadAllTextTabs = useCallback(
    (preserve?: ReadonlySet<string>, discard?: ReadonlySet<string>): void => {
      setFileTabs((state) => ({
        ...state,
        dirtyPaths: discard?.size
          ? new Set(
              [...state.dirtyPaths].filter(
                (path) => !discard.has(path) || preserve?.has(path),
              ),
            )
          : state.dirtyPaths,
        tabs: state.tabs.map((tab) =>
          tab.mode === 'diff' ||
          preserve?.has(tab.path) ||
          (state.dirtyPaths.has(tab.path) && !discard?.has(tab.path))
            ? tab
            : { ...tab, reloadNonce: (tab.reloadNonce ?? 0) + 1 },
        ),
      }))
    },
    [],
  )

  return {
    workspaceOpen,
    setWorkspaceOpen,
    workspaceWidth,
    setWorkspaceWidth,
    openTabs,
    activeTabId,
    activeFilePath,
    filesFocusAssetId,
    setFilesFocusAssetId,
    workspaceRequest,
    setWorkspaceRequest,
    openFile,
    openDiff,
    closeTab,
    selectTab,
    resetWorkspaceFiles,
    reloadAllTextTabs,
    dirtyPaths,
    setTabDirty,
  }
}
