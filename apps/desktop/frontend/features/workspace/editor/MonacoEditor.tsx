import { PreviewZoom } from '../../../components/preview/PreviewZoom'
import { useTextZoom } from '../../../components/preview/useTextZoom'
import { FileViewActions } from '../files/FileViewActions'
/**
 * Monaco 单文件编辑器完整视图：轻量状态/操作栏 + 无头内核
 * MonacoSurface。文件身份与关闭入口由上层标签栏统一承载；加载、编辑、
 * 脏跟踪和保存逻辑都在 Surface，状态与句柄经 props 上抛给标签层。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { LazyMonacoSurface } from './LazyMonacoSurface'
import type { MonacoSurfaceHandle, MonacoSurfaceState } from './MonacoSurface'
import { getFileName } from './language'
import type { MonacoEditorProps } from './types'
import { useSaveFeedback } from './useSaveFeedback'

export function MonacoEditor({
  actionTarget,
  confirm,
  onDirtyChange,
  registerSurface,
  ...props
}: MonacoEditorProps): React.JSX.Element {
  const { onKeyDown, ...zoom } = useTextZoom()
  const [surface, setSurface] = useState<MonacoSurfaceState>({
    loading: true,
    error: null,
    dirty: false,
    saving: false,
    saveVersion: 0,
    externalChanged: false,
    externalReloadVersion: 0,
    canEdit: false,
    editMode: false,
  })
  const surfaceRef = useRef<MonacoSurfaceHandle>(null)
  const fileName = getFileName(props.path)
  const editable = props.readOnly !== true
  const savedRecently = useSaveFeedback(surface.saveVersion)

  const handleDiscard = useCallback((): void => {
    if (!surface.dirty) return
    void (async () => {
      const confirmed =
        confirm === undefined ||
        (await confirm({
          title: '还原未保存的修改？',
          message: `${fileName} 将恢复为上次保存的内容。`,
          confirmLabel: '还原修改',
          danger: true,
        }))
      if (confirmed) surfaceRef.current?.discardChanges()
    })()
  }, [confirm, fileName, surface.dirty])

  const handleReload = useCallback((): void => {
    void (async () => {
      const confirmed =
        !surface.dirty ||
        confirm === undefined ||
        (await confirm({
          title: '重新加载磁盘内容？',
          message: `${fileName} 已在外部发生变化。重新加载会放弃当前未保存的修改。`,
          confirmLabel: '重新加载',
          danger: true,
        }))
      if (confirmed) surfaceRef.current?.reloadFromDisk()
    })()
  }, [confirm, fileName, surface.dirty])

  const handleStateChange = useCallback(
    (state: MonacoSurfaceState): void => {
      setSurface(state)
      onDirtyChange?.(props.path, state.dirty)
    },
    [onDirtyChange, props.path],
  )

  // 注册句柄 getter：标签层经它在任意时刻拿到最新 handle（useImperativeHandle
  // 随内容变化重建 handle，getter 延迟解引用规避陈旧闭包）。
  useEffect(() => {
    registerSurface?.(props.path, () => surfaceRef.current)
    return () => registerSurface?.(props.path, null)
  }, [props.path, registerSurface])

  return (
    <div
      className="content-view monaco-editor-container"
      onKeyDownCapture={onKeyDown}
    >
      <FileViewActions
        target={actionTarget}
        state={surface}
        saved={savedRecently}
        editing={surface.editMode}
        onModeChange={
          editable && surface.canEdit
            ? (edit) => surfaceRef.current?.setEditMode(edit)
            : undefined
        }
        onCopy={() => void surfaceRef.current?.copyText()}
        onReload={surface.externalChanged ? handleReload : undefined}
        onDiscard={handleDiscard}
        onSave={() => void surfaceRef.current?.save()}
      />
      <div className="workspace-text-view-tools">
        <PreviewZoom {...zoom} />
      </div>
      <LazyMonacoSurface
        zoom={zoom.scale}
        projectId={props.projectId}
        path={props.path}
        initialLine={props.initialLine}
        initialLineNonce={props.initialLineNonce}
        readOnly={props.readOnly}
        ref={surfaceRef}
        onStateChange={handleStateChange}
        onContentChange={props.onContentChange}
      />
    </div>
  )
}
