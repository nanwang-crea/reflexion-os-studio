import { EmptyState } from '../../../components/feedback/EmptyState'
import { useCallback, useImperativeHandle, useRef, useState } from 'react'
import type { Ref } from 'react'
import type { Project, ResourceLink } from '@reflexion-os-studio/runtime-client'
import type { ConfirmDialogState } from '../../../components/ConfirmDialog'
import { FolderIcon } from '../../../ui/icons'
import { ContentView } from './ContentView'
import { DiffViewer } from '../git/DiffViewer'
import { isDesktopHost, isRemoteClient } from '../../../lib/environment'
import { FileBreadcrumbs } from './FileBreadcrumbs'
import { workspaceFileUri } from '@reflexion-os-studio/runtime-client'
import { ExternalEditorMenu } from './ExternalEditorMenu'
import { MarkdownFilePreview } from '../preview/MarkdownFilePreview'
import { DelimitedFileView } from './DelimitedFileView'
import { BinaryFilePreview } from '../preview/BinaryFilePreview'
import { getPreviewKind } from '../preview/preview'
import type { MonacoSurfaceHandle } from '../editor/MonacoSurface'
import type { DirtyDrafts, OpenFileTab } from '../types'
import { tabIdOf } from '../types'
import { FileDisplayLayout } from '../FileDisplayLayout'

/** surface 句柄 getter：调用时解引用，规避 useImperativeHandle 重建导致的陈旧闭包。 */
type SurfaceGetter = () => MonacoSurfaceHandle | null

export interface FileViewerPanelHandle {
  /** 保存指定文件；句柄缺失（非文本标签/未挂载）或保存失败返回 false。 */
  saveDirty: (path: string) => Promise<boolean>
  /** 逐个保存所有脏文件，返回成功/失败清单（全部尝试，不提前终止）。 */
  saveAllDirty: () => Promise<{ saved: string[]; failed: string[] }>
  getDirtyDrafts: () => DirtyDrafts
}

interface FileViewerPanelProps {
  visible?: boolean
  /** 当前激活项目；null 时展示占位提示。 */
  project: Project | null
  /** Rust System Runtime 可用性：文件读取依赖它。 */
  systemReady: boolean
  /** 已打开的标签（有序，前端保证不重复）。 */
  openTabs: OpenFileTab[]
  /** 当前激活标签的 ID，由 tabIdOf 生成。 */
  activeTabId: string | null
  /** 已修改未保存的文件路径集合。 */
  dirtyPaths: Set<string>
  /** 关闭请求：经 App 层守卫（脏文件弹确认）后才真正 closeTab。 */
  onRequestCloseTab: (id: string) => void
  /** 编辑内核脏状态上抛（App 存入 dirtyPaths）。 */
  onDirtyChange: (path: string, dirty: boolean) => void
  /** Markdown 源码→预览切换守卫用的应用级确认弹窗。 */
  confirm: (state: ConfirmDialogState) => Promise<boolean>
  /** Markdown 预览内资源引用（相对路径 / workspace:// / asset://）分发。 */
  onResourceClick?: (link: ResourceLink) => void
  /** React 19 ref-as-prop：保存命令句柄（快捷键/守卫流程用）。 */
  ref?: Ref<FileViewerPanelHandle>
}

/**
 * 对话右侧的文件查看器：多文件标签 + 内容区。文本类标签（Monaco /
 * Markdown 预览）**保活**：全部保持挂载、非激活 display:none 隐藏，
 * 未保存内容跨标签切换存活（修复此前切换即卸载导致修改丢失的缺陷），
 * 后台脏标签也可经句柄保存。diff / binary 标签无脏状态，维持仅渲染
 * 激活项。关闭一律走 onRequestCloseTab（App 层守卫）。
 */
export function FileViewerPanel(
  props: FileViewerPanelProps,
): React.JSX.Element {
  const { project, visible = true } = props
  const [fileActions, setFileActions] = useState<HTMLDivElement | null>(null)
  const activeTab =
    props.openTabs.find((tab) => tabIdOf(tab) === props.activeTabId) ?? null
  // 仅当激活标签是 diff 时非空：narrow 到 const，规避闭包内 activeTab 收窄丢失。
  const diffTab =
    activeTab !== null && activeTab.mode === 'diff' ? activeTab : null

  const surfaceGettersRef = useRef(new Map<string, SurfaceGetter>())
  const dirtyPathsRef = useRef(props.dirtyPaths)
  dirtyPathsRef.current = props.dirtyPaths

  const registerSurface = useCallback(
    (path: string, getter: SurfaceGetter | null): void => {
      if (getter === null) surfaceGettersRef.current.delete(path)
      else surfaceGettersRef.current.set(path, getter)
    },
    [],
  )

  const saveDirty = useCallback(async (path: string): Promise<boolean> => {
    const getter = surfaceGettersRef.current.get(path)
    const handle = getter?.() ?? null
    if (handle === null) return false
    return handle.save()
  }, [])

  const getDirtyDrafts = useCallback((): DirtyDrafts => {
    const drafts = new Map<string, object>()
    for (const [path, getter] of surfaceGettersRef.current) {
      const draft = getter()?.dirtyDraft()
      if (draft) drafts.set(path, draft)
    }
    return drafts
  }, [])

  const saveAllDirty = useCallback(async (): Promise<{
    saved: string[]
    failed: string[]
  }> => {
    const saved = new Set<string>()
    const failed = new Set<string>()
    const paths = new Set([
      ...dirtyPathsRef.current,
      ...getDirtyDrafts().keys(),
    ])
    for (const path of paths) {
      if (await saveDirty(path)) saved.add(path)
      else failed.add(path)
    }
    for (const path of getDirtyDrafts().keys()) {
      saved.delete(path)
      failed.add(path)
    }
    for (const path of dirtyPathsRef.current) {
      if (!surfaceGettersRef.current.get(path)?.()) {
        saved.delete(path)
        failed.add(path)
      }
    }
    return { saved: [...saved], failed: [...failed] }
  }, [getDirtyDrafts, saveDirty])

  useImperativeHandle(
    props.ref,
    () => ({ saveDirty, saveAllDirty, getDirtyDrafts }),
    [saveDirty, saveAllDirty, getDirtyDrafts],
  )

  if (project === null) {
    return (
      <div className="workspace-panel">
        <div className="workspace-panel-empty">
          <EmptyState
            icon={<FolderIcon />}
            title="还未选择项目"
            description="从左侧选择项目，或新建项目以浏览文件、查看差异和编辑内容。"
          />
        </div>
      </div>
    )
  }

  return (
    <FileDisplayLayout fitWidth>
      {visible && activeTab && (
        <div
          key={`file-context:${tabIdOf(activeTab)}`}
          className="workspace-file-context"
          data-active-file={activeTab.path}
        >
          <FileBreadcrumbs
            key={`${project.id}:${activeTab.path}`}
            projectId={project.id}
            projectName={project.name ?? '项目'}
            path={activeTab.path}
            activeContentPath={diffTab === null ? activeTab.path : undefined}
            onOpenFile={
              props.onResourceClick &&
              ((path) =>
                props.onResourceClick?.({
                  kind: 'workspaceFile',
                  projectId: project.id,
                  path,
                  uri: workspaceFileUri(project.id, path),
                }))
            }
          />
          <div ref={setFileActions} />
          {activeTab.mode !== 'diff' && isDesktopHost && !isRemoteClient && (
            <ExternalEditorMenu
              key={`${project.id}:${activeTab.path}`}
              projectId={project.id}
              path={activeTab.path}
              disabled={!props.systemReady}
              beforeOpen={async () => {
                if (!props.dirtyPaths.has(activeTab.path)) return true
                const confirmed = await props.confirm({
                  title: '先保存文件？',
                  message:
                    '保存 Studio 中的修改后，再用外部应用打开同一个文件。',
                  confirmLabel: '保存并打开',
                })
                return confirmed && (await saveDirty(activeTab.path))
              }}
            />
          )}
        </div>
      )}
      {props.openTabs.length === 0 && (
        <div className="workspace-panel-empty">
          <EmptyState
            icon={<FolderIcon />}
            title="选择文件开始查看"
            description="在项目文件树中点击文件，内容会在这里打开；Git 变更可切换到差异预览。"
          />
        </div>
      )}

      {!props.systemReady && activeTab !== null && (
        <div className="workspace-degraded">
          工具 Runtime 不可用：文件预览暂不可用。
        </div>
      )}

      {props.openTabs.map((tab) => {
        if (tab.mode === 'diff') return null
        const kind = getPreviewKind(tab.path)
        if (kind !== 'text' && kind !== 'markdown' && kind !== 'delimited')
          return null
        const active = tabIdOf(tab) === props.activeTabId
        const Content = kind === 'delimited' ? DelimitedFileView : ContentView
        return (
          <div
            key={`${project.id}:${tab.openedAt ?? 0}:${tab.path}#${tab.reloadNonce ?? 0}`}
            className="workspace-tab-page"
            style={{ display: active ? 'flex' : 'none' }}
          >
            {kind === 'markdown' ? (
              <MarkdownFilePreview
                actionTarget={active && visible ? fileActions : null}
                projectId={project.id}
                path={tab.path}
                initialLine={tab.line}
                initialLineNonce={tab.nonce}
                onResourceClick={props.onResourceClick}
                onDirtyChange={props.onDirtyChange}
                registerSurface={registerSurface}
                confirm={props.confirm}
              />
            ) : (
              <Content
                active={active}
                actionTarget={active && visible ? fileActions : null}
                projectId={project.id}
                path={tab.path}
                initialLine={tab.line}
                initialLineNonce={tab.nonce}
                readOnly={false}
                onDirtyChange={props.onDirtyChange}
                registerSurface={registerSurface}
                confirm={props.confirm}
              />
            )}
          </div>
        )
      })}

      {diffTab !== null && (
        <DiffViewer
          key={`${project.id}:${diffTab.openedAt ?? 0}:${tabIdOf(diffTab)}`}
          projectId={project.id}
          path={diffTab.path}
          staged={diffTab.staged}
          oldPath={diffTab.oldPath}
          source={diffTab.source}
          before={diffTab.before}
          after={diffTab.after}
          binary={diffTab.binary}
          truncated={diffTab.truncated}
          label={diffTab.label}
          onClose={() => props.onRequestCloseTab(tabIdOf(diffTab))}
        />
      )}

      {activeTab !== null &&
        activeTab.mode !== 'diff' &&
        !['text', 'markdown', 'delimited'].includes(
          getPreviewKind(activeTab.path),
        ) && (
          <BinaryFilePreview
            key={`${project.id}:${activeTab.openedAt ?? 0}:${activeTab.path}#${activeTab.reloadNonce ?? 0}`}
            projectId={project.id}
            path={activeTab.path}
            kind={
              getPreviewKind(activeTab.path) as Exclude<
                ReturnType<typeof getPreviewKind>,
                'text' | 'markdown'
              >
            }
          />
        )}
    </FileDisplayLayout>
  )
}
