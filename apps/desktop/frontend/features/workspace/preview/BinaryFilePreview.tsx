import { ImagePreview } from '../../../components/images/ImagePreview'
import './image-preview.css'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import type { RuntimeEvent } from '@reflexion-os-studio/runtime-client'
import { readBinary, unwatchDir, watchDir } from '../../../api/workspace'
import { transport } from '../../../lib/transport'
import type { PreviewKind } from './preview'
import { formatBytes } from './preview'

const OfficeFilePreview = lazy(() => import('./documents/OfficeFilePreview'))
const PdfFilePreview = lazy(() => import('./pdf/PdfFilePreview'))

interface BinaryFilePreviewProps {
  projectId: string
  path: string
  kind: Exclude<PreviewKind, 'markdown' | 'text'>
}

export function BinaryFilePreview(
  props: BinaryFilePreviewProps,
): React.JSX.Element {
  const [reload, setReload] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [state, setState] = useState<
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | {
        status: 'ready'
        dataUrl: string
        sizeBytes: number
      }
  >({ status: 'loading' })
  const directory = useMemo(() => parentDirectory(props.path), [props.path])

  useEffect(() => {
    if (props.kind === 'office-legacy') return
    let cancelled = false
    setState({ status: 'loading' })
    setExpanded(false)
    void readBinary(props.projectId, props.path)
      .then((result) => {
        if (cancelled) return
        setState({
          status: 'ready',
          dataUrl: `data:${result.mimeType};base64,${result.dataBase64}`,
          sizeBytes: result.sizeBytes,
        })
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setState({
            status: 'error',
            message: error instanceof Error ? error.message : String(error),
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [props.kind, props.path, props.projectId, reload])

  useEffect(() => {
    if (props.kind === 'office-legacy') return
    let watchId: string | null = null
    let disposed = false
    void watchDir(props.projectId, directory)
      .then((result) => {
        if (disposed) void unwatchDir(result.watchId).catch(() => {})
        else watchId = result.watchId
      })
      .catch(() => {})
    const unlisten = transport.onEvent((event: RuntimeEvent) => {
      if (
        event.type === 'workspace.changed' &&
        event.projectId === props.projectId &&
        event.path === props.path
      ) {
        setReload((value) => value + 1)
      }
    })
    return () => {
      disposed = true
      unlisten()
      if (watchId !== null) void unwatchDir(watchId).catch(() => {})
    }
  }, [directory, props.kind, props.path, props.projectId])

  const fileName = props.path.split('/').pop() ?? props.path
  if (props.kind === 'office-legacy') {
    return (
      <div className="workspace-panel-empty">
        <p>此文件使用旧版 Office 格式，另存为 .pptx 或 PDF 后即可预览。</p>
      </div>
    )
  }
  if (state.status === 'loading') {
    return <div className="workspace-panel-empty">正在加载 {fileName}…</div>
  }
  if (state.status === 'error') {
    return (
      <div className="workspace-panel-empty">
        <p>
          无法预览「{fileName}」：{state.message}
        </p>
      </div>
    )
  }
  if (props.kind === 'image') {
    return (
      <div className="binary-preview binary-preview-image">
        <button
          type="button"
          className="workspace-image-open"
          aria-label={`预览 ${fileName}`}
          onClick={() => setExpanded(true)}
        >
          <img src={state.dataUrl} alt={fileName} />
        </button>
        {expanded && (
          <ImagePreview
            src={state.dataUrl}
            name={fileName}
            onClose={() => setExpanded(false)}
          />
        )}
        <span>{formatBytes(state.sizeBytes)}</span>
      </div>
    )
  }
  if (
    props.kind === 'document' ||
    props.kind === 'spreadsheet' ||
    props.kind === 'delimited'
  ) {
    return (
      <Suspense
        fallback={
          <div className="workspace-panel-empty">正在打开 {fileName}…</div>
        }
      >
        <OfficeFilePreview
          dataUrl={state.dataUrl}
          name={fileName}
          spreadsheet={props.kind !== 'document'}
        />
      </Suspense>
    )
  }
  if (props.kind === 'pdf') {
    return (
      <Suspense
        fallback={
          <div className="workspace-panel-empty">正在打开 {fileName}…</div>
        }
      >
        <PdfFilePreview dataUrl={state.dataUrl} name={fileName} />
      </Suspense>
    )
  }
  if (props.kind === 'audio') {
    return (
      <div className="binary-preview binary-preview-media">
        <audio controls src={state.dataUrl} aria-label={fileName} />
      </div>
    )
  }
  if (props.kind === 'video') {
    return (
      <div className="binary-preview binary-preview-media">
        <video controls src={state.dataUrl} aria-label={fileName} />
      </div>
    )
  }
  return (
    <div className="workspace-panel-empty">
      <p>「{fileName}」是二进制文件，暂不支持预览。</p>
    </div>
  )
}

function parentDirectory(path: string): string {
  const index = path.lastIndexOf('/')
  return index < 0 ? '.' : path.slice(0, index) || '.'
}
