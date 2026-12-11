import { PreviewZoomFeedback } from '../../../components/preview/PreviewZoom'
import { useTextZoom } from '../../../components/preview/useTextZoom'
import { FileViewActions } from '../files/FileViewActions'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ResourceLink } from '@reflexion-os-studio/runtime-client'
import type { ConfirmDialogState } from '../../../components/ConfirmDialog'
import { EditableMarkdown } from './EditableMarkdown'
import { locateMdChunks } from './md-chunks'
import { LazyMonacoSurface } from '../editor/LazyMonacoSurface'
import type {
  MonacoSurfaceHandle,
  MonacoSurfaceState,
} from '../editor/MonacoSurface'
import { relativeWorkspaceResource } from './links'
import { friendlyReadError, MD_PREVIEW_MAX_LINES } from './preview'
import { useMdIncrementalFeed } from './useMdIncrementalFeed'
import { useSaveFeedback } from '../editor/useSaveFeedback'

/** 预览视图形态：默认富预览，可无损切换到编辑器。 */
export type MarkdownPreviewViewMode = 'preview' | 'source'

interface MarkdownFilePreviewProps {
  actionTarget: HTMLDivElement | null
  projectId: string
  path: string
  initialLine?: number
  initialLineNonce?: number
  /** 资源引用（workspace:// asset:// https://）点击回调；宿主按类型分发。 */
  onResourceClick?: (link: ResourceLink) => void
  /** 编辑内核脏状态上抛。 */
  onDirtyChange?: (path: string, dirty: boolean) => void
  /** 注册 surface 句柄 getter（null 注销），供标签层保存/守卫使用。 */
  registerSurface?: (
    path: string,
    getter: (() => MonacoSurfaceHandle | null) | null,
  ) => void
  /** 应用级确认弹窗（promise 风格），还原草稿时使用。 */
  confirm?: (state: ConfirmDialogState) => Promise<boolean>
}

/**
 * Markdown 文件富预览：默认渲染富文本（与聊天消息同一套 react-markdown
 * 内核 MarkdownCore，支持 GFM 表格/任务列表/自动链接），头部可一键切换
 * 编辑视图。富预览按块增量加载（useMdIncrementalFeed：首批 + 触底追加，
 * fence-aware 分块保证围栏/列表跨批不切散），达行数硬上限后停止并提示。
 * 编辑视图为可编辑 Monaco（小文件默认可编辑，超限/截断自动只读），
 * 保存经 workspace.write_file 落盘。编辑器打开后保持挂载，预览未保存
 * 草稿时直接渲染内存内容，模式切换不会丢失修改。
 * 预览内的资源引用：workspace:// 与指向工作区文件的相对路径链接
 * （含 ../ 目录跳跃）统一换算后经 onResourceClick 分发；图片预览
 * 与 MD 文内锚点属后续迭代，锚点当前点击吞掉、图片渲染为占位芯片。
 */
export function MarkdownFilePreview(
  props: MarkdownFilePreviewProps,
): React.JSX.Element {
  const { projectId, path, onResourceClick, confirm, onDirtyChange } = props
  const { onKeyDown, zoom, viewRef, showScale } = useTextZoom(true)
  const [mode, setMode] = useState<MarkdownPreviewViewMode>('preview')
  const [editorOpened, setEditorOpened] = useState(false)
  const [draft, setDraft] = useState<string | null>(null)
  const [paragraphTarget, setParagraphTarget] = useState<{
    line: number
    nonce: number
  }>()
  const openParagraph = useCallback((line: number) => {
    setParagraphTarget((previous) => ({
      line,
      nonce: (previous?.nonce ?? 0) + 1,
    }))
    setEditorOpened(true)
    setMode('source')
  }, [])
  // 显式重载计数：用户刷新或保存后重新读文件。
  const [reloadTick, setReloadTick] = useState(0)
  const [surfaceState, setSurfaceState] = useState<MonacoSurfaceState | null>(
    null,
  )
  useEffect(() => {
    setParagraphTarget(undefined)
    if (props.initialLine === undefined) return
    setEditorOpened(true)
    setMode('source')
  }, [props.initialLine, props.initialLineNonce])

  const surfaceRef = useRef<MonacoSurfaceHandle>(null)
  const wasDirtyRef = useRef(false)
  const { feed, loading, error, loadingMore, sentinelRef } =
    useMdIncrementalFeed(projectId, path, reloadTick)
  const blocks = feed?.blocks
  const positionedBlocks = useMemo(() => locateMdChunks(blocks ?? []), [blocks])

  const fileName = path.split('/').pop() ?? path
  const savedRecently = useSaveFeedback(surfaceState?.saveVersion ?? 0)

  const handleViewModeChange = useCallback(
    (next: MarkdownPreviewViewMode): void => {
      if (next === mode) return
      if (next === 'source') setEditorOpened(true)
      setMode(next)
    },
    [mode],
  )

  const handleDiscard = useCallback((): void => {
    if (surfaceState?.dirty !== true) return
    void (async () => {
      const confirmed =
        confirm === undefined ||
        (await confirm({
          title: '还原未保存的修改？',
          message: `${fileName} 将恢复为上次保存的内容。`,
          confirmLabel: '还原修改',
          danger: true,
        }))
      if (!confirmed) return
      surfaceRef.current?.discardChanges()
      setDraft(null)
    })()
  }, [confirm, fileName, surfaceState?.dirty])

  const handleReload = useCallback((): void => {
    void (async () => {
      const confirmed =
        surfaceState?.dirty !== true ||
        confirm === undefined ||
        (await confirm({
          title: '重新加载磁盘内容？',
          message: `${fileName} 已在外部发生变化。重新加载会放弃当前未保存的修改。`,
          confirmLabel: '重新加载',
          danger: true,
        }))
      if (!confirmed) return
      setDraft(null)
      surfaceRef.current?.reloadFromDisk()
      setReloadTick((tick) => tick + 1)
    })()
  }, [confirm, fileName, surfaceState?.dirty])

  // Cmd/Ctrl+S 由 MonacoSurface 内部处理；观察 dirty 回落，同步刷新富预览。
  useEffect(() => {
    const isDirty = surfaceState?.dirty === true
    if (wasDirtyRef.current && !isDirty && draft !== null) {
      setDraft(null)
      setReloadTick((tick) => tick + 1)
    }
    wasDirtyRef.current = isDirty
  }, [draft, surfaceState?.dirty])

  // 编辑器在干净状态下检测到外部更新时，富预览同步刷新磁盘内容。
  useEffect(() => {
    if ((surfaceState?.externalReloadVersion ?? 0) === 0) return
    setReloadTick((tick) => tick + 1)
  }, [surfaceState?.externalReloadVersion])

  // 缺省项目绑定当前项目；显式其他项目引用仍交给路由器校验。
  const handleResourceClick = useCallback(
    (link: ResourceLink): void => {
      if (link.kind !== 'workspaceFile') {
        onResourceClick?.(link)
        return
      }
      onResourceClick?.(
        link.projectId === '' || link.projectId === projectId
          ? { ...link, projectId }
          : link,
      )
    },
    [onResourceClick, projectId],
  )

  // 容器级捕获拦截（先于锚点默认行为）：
  // - 文内锚点（#…）点击吞掉，锚点定位属后续迭代；
  // - 相对路径链接（./ ../ sub/x.md /root）换算为 workspaceFile 引用
  //   后分发，与聊天消息同一条链路在右侧面板打开目标文件；
  // - 无法解析为工作区文件的外链（http 等）保留浏览器默认行为。
  const handlePreviewClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>): void => {
      const anchor = (event.target as HTMLElement | null)?.closest('a')
      if (!(anchor instanceof HTMLAnchorElement)) return
      const href = anchor.getAttribute('href')
      if (href === null || href === '') return
      if (href.startsWith('#')) {
        event.preventDefault()
        return
      }
      const resolved = relativeWorkspaceResource(projectId, path, href)
      if (resolved === null) return
      event.preventDefault()
      event.stopPropagation()
      handleResourceClick(resolved)
    },
    [handleResourceClick, path, projectId],
  )

  const handleSurfaceState = useCallback(
    (state: MonacoSurfaceState): void => {
      setSurfaceState(state)
      onDirtyChange?.(path, state.dirty)
    },
    [onDirtyChange, path],
  )

  const { registerSurface } = props
  useEffect(() => {
    registerSurface?.(path, () => surfaceRef.current)
    return () => registerSurface?.(path, null)
  }, [path, registerSurface])

  const previewBody =
    surfaceState?.dirty === true && draft !== null ? (
      <div
        className="md-preview-scroll md-draft-preview"
        onClickCapture={handlePreviewClick}
        tabIndex={0}
      >
        <div className="md" style={{ zoom: zoom.scale }}>
          <EditableMarkdown
            text={draft}
            onEditLine={openParagraph}
            onResourceClick={handleResourceClick}
          />
        </div>
      </div>
    ) : loading || feed === null ? (
      <div className="content-hint">加载中…</div>
    ) : error !== null && feed.blocks.length === 0 ? (
      <div className="content-hint">{friendlyReadError(error)}</div>
    ) : (
      <div
        className="md-preview-scroll"
        onClickCapture={handlePreviewClick}
        tabIndex={0}
      >
        {feed.blocks.length === 0 && feed.exhausted && (
          <div className="content-hint">空文件</div>
        )}
        <div className="md" style={{ zoom: zoom.scale }}>
          {positionedBlocks.map(({ text, lineOffset }) => (
            <EditableMarkdown
              key={lineOffset}
              text={text}
              lineOffset={lineOffset}
              onEditLine={feed.canEdit ? openParagraph : undefined}
              onResourceClick={handleResourceClick}
            />
          ))}
        </div>
        {!feed.exhausted && (
          <div className="md-preview-more" ref={sentinelRef}>
            {loadingMore ? '加载中…' : '下滑加载更多'}
          </div>
        )}
        {feed.capReached && (
          <div className="content-hint">
            已达富预览行数上限（{MD_PREVIEW_MAX_LINES.toLocaleString()} 行），
            后续内容未加载。
          </div>
        )}
      </div>
    )

  const refreshPreview =
    mode === 'preview' ? () => setReloadTick((tick) => tick + 1) : undefined

  return (
    <div className="content-view" ref={viewRef} onKeyDownCapture={onKeyDown}>
      {showScale && <PreviewZoomFeedback scale={zoom.scale} />}
      <FileViewActions
        target={props.actionTarget}
        state={surfaceState}
        saved={savedRecently}
        editing={mode === 'source'}
        modeLabel={
          mode === 'preview' && feed?.canEdit === false ? '查看源码' : undefined
        }
        zoom={zoom}
        onModeChange={(edit) =>
          handleViewModeChange(edit ? 'source' : 'preview')
        }
        onReload={surfaceState?.externalChanged ? handleReload : refreshPreview}
        refreshDisabled={!surfaceState?.externalChanged && loading}
        onDiscard={handleDiscard}
        onSave={() => void surfaceRef.current?.save()}
      />
      {editorOpened && (
        <div
          className="content-body md-source-body"
          style={{ display: mode === 'source' ? 'flex' : 'none' }}
        >
          <LazyMonacoSurface
            projectId={projectId}
            path={path}
            zoom={zoom.scale}
            initialLine={paragraphTarget?.line ?? props.initialLine}
            initialLineNonce={paragraphTarget?.nonce ?? props.initialLineNonce}
            focusRevealedLine={paragraphTarget !== undefined}
            ref={surfaceRef}
            onStateChange={handleSurfaceState}
            onContentChange={setDraft}
          />
        </div>
      )}
      {mode === 'preview' && (
        <div className="content-body md-preview-body">
          {surfaceState?.dirty && surfaceState.error && (
            <div className="content-hint" role="status">
              {surfaceState.error}
            </div>
          )}
          {error !== null && feed !== null && feed.blocks.length > 0 && (
            <div className="content-hint" role="status">
              {friendlyReadError(error)}
            </div>
          )}
          {previewBody}
        </div>
      )}
    </div>
  )
}
