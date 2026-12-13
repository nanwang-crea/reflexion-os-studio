import type { WorkspaceTabGuard } from '../../../../hooks/workspace/useWorkspaceTabGuard'
import type { DirtyDrafts, ReloadWorkspaceTabs } from '../../types'
import * as ContextMenu from '@radix-ui/react-context-menu'
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { mutateWorkspaceFile } from '../../../../api/workspace-files'
import { copyTextToClipboard } from '../../../../lib/clipboard'
import { showToast } from '../../../../components/Toast'
import {
  CopyIcon,
  FileIcon,
  FolderIcon,
  PencilIcon,
  RefreshIcon,
  TrashIcon,
} from '../../../../ui/icons'
import type { WorkspaceFileMutation } from '@reflexion-os-studio/contracts'
import { DeleteTreeDialog } from './DeleteTreeDialog'
type TreeAction = WorkspaceFileMutation['action']
import { InlineTreeEditor } from './InlineTreeEditor'
import './tree-actions.css'

const parent = (path: string) =>
  path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.'
const child = (path: string, name: string) =>
  path === '.' ? name : `${path}/${name}`

export function FileTreeContextMenu({
  projectId,
  systemReady,
  children,
  guardDirtyBuffersThen,
  onRefresh,
  onOpenFile,
  reloadAllTextTabs,
}: {
  projectId: string
  systemReady: boolean
  children: ReactNode
  guardDirtyBuffersThen: WorkspaceTabGuard['guardDirtyBuffersThen']
  onRefresh: () => void
  onOpenFile: (path: string) => void
  reloadAllTextTabs?: ReloadWorkspaceTabs
}) {
  const [target, setTarget] = useState({ path: '.', directory: true })
  const [action, setAction] = useState<TreeAction | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const alive = useRef(true)
  const renameDialog = useRef<HTMLDialogElement>(null)
  const [renameCompletion, setRenameCompletion] = useState(0)
  useLayoutEffect(() => {
    // 等路径更新提交后再恢复输入，避免旧编辑器接收最后一次输入。
    renameDialog.current?.close()
  }, [renameCompletion])
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const container = target.directory ? target.path : parent(target.path)
  const targetLabel =
    target.path === '.' ? '工作区根目录' : target.path.split('/').at(-1)
  function selectTarget(element: EventTarget | null) {
    const row =
      element instanceof Element
        ? element.closest<HTMLElement>('[data-directory], [data-file]')
        : null
    setTarget(
      row?.dataset.file
        ? { path: row.dataset.file, directory: false }
        : { path: row?.dataset.directory ?? '.', directory: true },
    )
  }
  async function submit(name: string) {
    if (action === null) return
    if (action === 'move' && name === target.path.split('/').pop()) return
    const destructive = action === 'move' || action === 'delete'
    let discardedDrafts: DirtyDrafts | undefined
    if (
      destructive &&
      !(await guardDirtyBuffersThen({
        onDiscard: (drafts) => {
          discardedDrafts = drafts
        },
      }))
    )
      return
    if (!alive.current) return
    const path =
      action === 'create' || action === 'mkdir'
        ? child(container, name)
        : target.path
    const mutation =
      action === 'move'
        ? ({ action, path, to: child(parent(path), name) } as const)
        : { action, path }
    if (mutation.action === 'move') {
      const dialog = renameDialog.current
      if (!dialog) return
      dialog.showModal()
    }
    try {
      await mutateWorkspaceFile(projectId, mutation)
      if (!alive.current) return
      if (destructive) reloadAllTextTabs?.(discardedDrafts)
      onRefresh()
      if (action === 'create') onOpenFile(path)
      showToast('文件操作已完成', 'success')
    } finally {
      if (mutation.action === 'move' && alive.current)
        setRenameCompletion((completion) => completion + 1)
    }
  }
  return (
    <>
      <dialog
        ref={renameDialog}
        className="dialog-overlay confirm-dialog-modal"
        aria-label="正在重命名"
        onCancel={(event) => event.preventDefault()}
      >
        <div className="dialog" role="status">
          正在重命名…
        </div>
      </dialog>
      <ContextMenu.Root>
        <ContextMenu.Trigger asChild disabled={!systemReady}>
          <div
            ref={root}
            className="file-tree-context"
            onContextMenuCapture={(event) => selectTarget(event.target)}
            onKeyDownCapture={(event) => {
              if (
                !systemReady ||
                (event.key !== 'ContextMenu' &&
                  !(event.shiftKey && event.key === 'F10'))
              )
                return
              event.preventDefault()
              if (!(event.target instanceof HTMLElement)) return
              const rect = event.target.getBoundingClientRect()
              event.target.dispatchEvent(
                new MouseEvent('contextmenu', {
                  bubbles: true,
                  cancelable: true,
                  clientX: rect.left + 12,
                  clientY: rect.bottom,
                }),
              )
            }}
          >
            {children}
          </div>
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content
            className="tree-context-menu"
            aria-label="文件操作菜单"
            collisionPadding={8}
            onCloseAutoFocus={(event) => {
              if (action !== null) event.preventDefault()
            }}
          >
            <ContextMenu.Label
              className="tree-context-label"
              title={target.path}
            >
              {target.directory ? <FolderIcon /> : <FileIcon />}
              <span>{targetLabel}</span>
            </ContextMenu.Label>
            <ContextMenu.Item
              className="tree-context-item"
              onSelect={() => setAction('create')}
            >
              <FileIcon />
              新建文件…
            </ContextMenu.Item>
            <ContextMenu.Item
              className="tree-context-item"
              onSelect={() => setAction('mkdir')}
            >
              <FolderIcon />
              新建目录…
            </ContextMenu.Item>
            <ContextMenu.Separator className="tree-context-separator" />
            <ContextMenu.Item
              className="tree-context-item"
              onSelect={() => {
                void copyTextToClipboard(target.path).then((ok) =>
                  showToast(
                    ok ? '已复制相对路径' : '复制失败',
                    ok ? 'success' : 'error',
                  ),
                )
              }}
            >
              <CopyIcon />
              复制相对路径
            </ContextMenu.Item>
            <ContextMenu.Item
              className="tree-context-item"
              onSelect={onRefresh}
            >
              <RefreshIcon />
              刷新文件树
            </ContextMenu.Item>
            {target.path !== '.' && (
              <>
                <ContextMenu.Separator className="tree-context-separator" />
                <ContextMenu.Item
                  className="tree-context-item"
                  onSelect={() => setAction('move')}
                >
                  <PencilIcon />
                  重命名…
                </ContextMenu.Item>
                <ContextMenu.Item
                  className="tree-context-item danger"
                  onSelect={() => setAction('delete')}
                >
                  <TrashIcon />
                  删除…
                </ContextMenu.Item>
              </>
            )}
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
      {action === 'delete' && (
        <DeleteTreeDialog
          path={target.path}
          onSubmit={() => submit('')}
          onClose={() => setAction(null)}
        />
      )}
      {action !== null && action !== 'delete' && (
        <InlineTreeEditor
          key={`${action}:${target.path}`}
          root={root}
          action={action}
          path={action === 'move' ? target.path : container}
          directory={target.directory}
          onSubmit={submit}
          onClose={() => setAction(null)}
        />
      )}
    </>
  )
}
