import { ImagePreview } from '../../../components/images/ImagePreview'
import './image-preview.css'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import type { RuntimeEvent } from '@reflexion-os-studio/runtime-client'
import { readBinary, unwatchDir, watchDir } from '../../../api/workspace'
import { transport } from '../../../lib/transport'
import type { PreviewKind } from './preview'
import { formatBytes } from './preview'
import { StreamFilePreview } from './StreamFilePreview'

const OfficeFilePreview = lazy(() => import('./documents/OfficeFilePreview'))

interface BinaryFilePreviewProps {
  projectId: string
  path: string
  kind: Exclude<PreviewKind, 'markdown' | 'text'>
}

export function BinaryFilePreview(
  props: BinaryFilePreviewProps,
): React.JSX.Element {
  const [reload, setReload] = useState(0)
  const [layout, setLayout] = useState(false)
  const directory = useMemo(() => parentDirectory(props.path), [props.path])

  useEffect(() => {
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
  }, [directory, props.path, props.projectId])

  const fileName = props.path.split('/').pop() ?? props.path
  const { kind, projectId, path } = props
  if (kind === 'pdf' || kind === 'video') {
    return (
      <StreamFilePreview
        key={reload}
        projectId={props.projectId}
        path={props.path}
        name={fileName}
      />
    )
  }
  if (props.kind === 'binary') {
    return (
      <div className="workspace-panel-empty">
        <p>「{fileName}」是二进制文件，暂不支持预览。</p>
      </div>
    )
  }
  if (kind === 'document' || kind === 'office-legacy') {
    const showLayout = kind === 'office-legacy' || layout
    return (
      <div className="workspace-tab-page">
        {kind === 'document' && (
          <button
            type="button"
            className="workspace-preview-mode"
            onClick={() => setLayout(!showLayout)}
          >
            {showLayout ? '内容预览' : '版式预览'}
          </button>
        )}
        {showLayout ? (
          <StreamFilePreview
            key={reload}
            projectId={projectId}
            path={path}
            name={fileName}
            mode="layout"
          />
        ) : (
          <BinaryContentPreview
            {...props}
            fileName={fileName}
            reload={reload}
          />
        )}
      </div>
    )
  }
  return <BinaryContentPreview {...props} fileName={fileName} reload={reload} />
}

function BinaryContentPreview({
  projectId,
  path,
  kind,
  reload,
  fileName,
}: BinaryFilePreviewProps & {
  fileName: string
  reload: number
}): React.JSX.Element {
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

  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    setExpanded(false)
    void readBinary(projectId, path)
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
  }, [path, projectId, reload])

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
  if (kind === 'image') {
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
  if (kind === 'document' || kind === 'spreadsheet' || kind === 'delimited') {
    return (
      <Suspense
        fallback={
          <div className="workspace-panel-empty">正在打开 {fileName}…</div>
        }
      >
        <OfficeFilePreview
          dataUrl={state.dataUrl}
          name={fileName}
          spreadsheet={kind !== 'document'}
        />
      </Suspense>
    )
  }
  if (kind === 'audio') {
    return (
      <div className="binary-preview binary-preview-media">
        <audio controls src={state.dataUrl} aria-label={fileName} />
      </div>
    )
  }
  return <div className="workspace-panel-empty">无法预览「{fileName}」。</div>
}

function parentDirectory(path: string): string {
  const index = path.lastIndexOf('/')
  return index < 0 ? '.' : path.slice(0, index) || '.'
}
