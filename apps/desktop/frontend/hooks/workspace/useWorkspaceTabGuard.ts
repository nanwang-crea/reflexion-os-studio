import { useCallback, useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { isDesktopHost } from '../../lib/environment'
import type { FileViewerPanelHandle } from '../../features/workspace/files/FileViewerPanel'
import type { DirtyDrafts, OpenFileTab } from '../../features/workspace/types'
import { isSameFileTabInstance, tabIdOf } from '../../features/workspace/types'
import type { ConfirmDialogState } from '../../components/ConfirmDialog'
import type { ConfirmResult } from '../useConfirmDialog'

interface WorkspaceTabGuardDeps {
  projectId: string | null
  openTabs: OpenFileTab[]
  dirtyPaths: Set<string>
  closeTab: (id: string, expected?: OpenFileTab) => void
  resetWorkspaceFiles: () => void
  confirmAction: (state: ConfirmDialogState) => Promise<ConfirmResult>
  setNotice: (message: string) => void
  filePanelRef: RefObject<FileViewerPanelHandle | null>
}

interface DirtyBufferGuardOptions {
  message?: string
  confirmLabel?: string
  tertiaryLabel?: string
  onDiscard?: (drafts: DirtyDrafts) => void
}

export interface WorkspaceTabGuard {
  /** 关闭标签请求（按 tabId）：脏文件先弹三键确认（保存并关闭/不保存/取消）。 */
  requestCloseTab: (id: string) => Promise<void>
  /** 缓冲守卫：dirtyPaths 非空时三键（保存全部/放弃/取消），返回是否可继续。 */
  /** 通用缓冲守卫（切分支/拉取前用）：文案可按场景覆盖。 */
  guardDirtyBuffersThen: (options?: DirtyBufferGuardOptions) => Promise<boolean>
  /** 切项目/会话前的清空守卫：返回 false 表示用户取消切换。 */
  guardedResetWorkspaceFiles: () => Promise<boolean>
}

/**
 * 文件标签关闭/切换守卫：脏文件的三类数据丢失口子（关标签、切项目、
 * 关窗口）统一在此编排确认弹窗；deps 经 latest-ref 读取，回调身份稳定。
 * 关闭以 tabId 定位标签；dirtyPaths 按 path 键控，脏判断用标签的 path。
 */
export function useWorkspaceTabGuard(
  deps: WorkspaceTabGuardDeps,
): WorkspaceTabGuard {
  const latest = useRef(deps)
  latest.current = deps

  const requestCloseTab = useCallback(async (id: string): Promise<void> => {
    const {
      openTabs,
      projectId,
      dirtyPaths,
      closeTab,
      confirmAction,
      setNotice,
      filePanelRef,
    } = latest.current
    const tab = openTabs.find((item) => tabIdOf(item) === id)
    if (tab === undefined) return
    const { path } = tab
    // diff 标签无编辑内核永不脏：不能被同 path 的 content 标签脏状态误拦。
    const draft =
      tab.mode === 'diff'
        ? undefined
        : filePanelRef.current?.getDirtyDrafts().get(path)
    if (tab.mode === 'diff' || (!dirtyPaths.has(path) && !draft)) {
      closeTab(id, tab)
      return
    }
    const isCurrent = () =>
      latest.current.projectId === projectId &&
      latest.current.openTabs.some(
        (current) =>
          tabIdOf(current) === id && isSameFileTabInstance(current, tab),
      )
    const fileName = path.split('/').pop() ?? path
    const result = await confirmAction({
      title: '有未保存的修改',
      message: `${fileName} 有未保存的修改，关闭后将丢失。`,
      confirmLabel: '保存并关闭',
      tertiaryLabel: '不保存',
    })
    if (result === 'cancel' || !isCurrent()) return
    if (result === 'confirm') {
      const ok = (await filePanelRef.current?.saveDirty(path)) ?? false
      if (!isCurrent()) return
      if (!ok) {
        setNotice('保存失败，已保留标签页；请在编辑器中查看错误。')
        return
      }
    }
    const currentDraft = latest.current.filePanelRef.current
      ?.getDirtyDrafts()
      .get(path)
    if (currentDraft && (result === 'confirm' || currentDraft !== draft)) {
      setNotice('操作期间有新的未保存修改，已保留标签页。')
      return
    }
    latest.current.closeTab(id, tab)
  }, [])

  /** 缓冲守卫：dirtyPaths 非空时三键（保存全部/放弃/取消），返回是否可继续。 */
  const guardDirtyBuffersThen = useCallback(
    async (options?: DirtyBufferGuardOptions): Promise<boolean> => {
      const { dirtyPaths, confirmAction, setNotice, filePanelRef } =
        latest.current
      const drafts: DirtyDrafts =
        filePanelRef.current?.getDirtyDrafts() ?? new Map()
      const dirtyCount = new Set([...dirtyPaths, ...drafts.keys()]).size
      if (dirtyCount === 0) return true
      const result = await confirmAction({
        title: '有未保存的修改',
        message:
          options?.message ??
          `接下来将改变工作区文件，${dirtyCount} 个未保存文件需先处理。`,
        confirmLabel: options?.confirmLabel ?? '保存全部并继续',
        tertiaryLabel: options?.tertiaryLabel ?? '放弃修改并继续',
      })
      if (result === 'cancel') return false
      if (result === 'tertiary') options?.onDiscard?.(drafts)
      if (result === 'confirm') {
        const { failed } = (await filePanelRef.current?.saveAllDirty()) ?? {
          saved: [],
          failed: ['（文件句柄不可用）'],
        }
        if (failed.length > 0) {
          setNotice(`保存失败：${failed.join('、')}，已中止操作。`)
          return false
        }
      }
      return true
    },
    [],
  )

  const guardedResetWorkspaceFiles = useCallback(async (): Promise<boolean> => {
    let discarded: DirtyDrafts | undefined
    const ok = await guardDirtyBuffersThen({
      message: '切换项目将关闭当前文件，未保存的修改需先处理。',
      confirmLabel: '保存全部并切换',
      tertiaryLabel: '放弃修改并切换',
      onDiscard: (drafts) => {
        discarded = drafts
      },
    })
    if (!ok) return false
    const currentDrafts = latest.current.filePanelRef.current?.getDirtyDrafts()
    if (
      currentDrafts &&
      [...currentDrafts].some(([path, draft]) => draft !== discarded?.get(path))
    ) {
      latest.current.setNotice('操作期间有新的未保存修改，已取消切换。')
      return false
    }
    // await 之后重新读取最新身份，避免用过期的 resetWorkspaceFiles 闭包。
    latest.current.resetWorkspaceFiles()
    return true
  }, [guardDirtyBuffersThen])

  // 浏览器/手机没有 Tauri 窗口对象，使用浏览器原生离开提示保护脏缓冲。
  // 两种宿主都只在挂载时接线，回调经 latest-ref 读取最新状态。
  useEffect(() => {
    if (!isDesktopHost) {
      const beforeUnload = (event: BeforeUnloadEvent): void => {
        if (latest.current.dirtyPaths.size === 0) return
        event.preventDefault()
        event.returnValue = ''
      }
      window.addEventListener('beforeunload', beforeUnload)
      return () => window.removeEventListener('beforeunload', beforeUnload)
    }

    let disposed = false
    let closing = false
    let unlisten: (() => void) | null = null
    const close = async (): Promise<void> => {
      // 连续点击关闭只弹一次确认，防止替换未决弹窗或重复请求退出。
      if (disposed || closing) return
      closing = true
      try {
        const { dirtyPaths, confirmAction } = latest.current
        if (dirtyPaths.size > 0) {
          const result = await confirmAction({
            title: '有未保存的修改',
            message: `有 ${dirtyPaths.size} 个文件未保存，退出后将丢失。`,
            confirmLabel: '放弃修改并退出',
            danger: true,
          })
          if (result !== 'confirm') return
        }
        if (!disposed) await invoke('close_application')
      } catch {
        if (!disposed) {
          latest.current.setNotice('退出失败，窗口已保留，请重试。')
        }
      } finally {
        closing = false
      }
    }
    // 将窗口对象获取也置于 Promise 内，捕获同步异常和异步注册失败。
    void Promise.resolve()
      .then(() => {
        if (disposed) return undefined
        return getCurrentWindow().onCloseRequested((event) => {
          event.preventDefault()
          void close()
        })
      })
      .then((fn) => {
        if (disposed) fn?.()
        else unlisten = fn ?? null
      })
      .catch(() => {
        if (!disposed) {
          latest.current.setNotice('窗口关闭保护注册失败，请先保存修改再退出。')
        }
      })
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  return {
    requestCloseTab,
    guardDirtyBuffersThen,
    guardedResetWorkspaceFiles,
  }
}
