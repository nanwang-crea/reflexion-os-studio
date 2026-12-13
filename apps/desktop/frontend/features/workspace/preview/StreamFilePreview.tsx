import type { WorkspacePreview } from '@reflexion-os-studio/contracts'
import { lazy, Suspense, useEffect, useState } from 'react'
import {
  openWorkspacePreview,
  releaseWorkspacePreview,
} from '../../../api/workspace'

const PdfFilePreview = lazy(() => import('./pdf/PdfFilePreview'))

type StreamState =
  | { status: 'loading' }
  | { status: 'ready'; preview: WorkspacePreview }
  | { status: 'error'; message: string }

export function StreamFilePreview({
  projectId,
  path,
  name,
  mode = 'file',
}: {
  projectId: string
  path: string
  name: string
  mode?: 'file' | 'layout'
}): React.JSX.Element {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<StreamState>({ status: 'loading' })

  useEffect(() => {
    let disposed = false
    let token: string | undefined
    const release = (value: string) => {
      void releaseWorkspacePreview(value).catch(() => {})
    }
    void openWorkspacePreview(projectId, path, mode).then(
      (preview) => {
        if (disposed) {
          release(preview.token)
          return
        }
        token = preview.token
        setState({ status: 'ready', preview })
      },
      (error: unknown) => {
        if (!disposed)
          setState({
            status: 'error',
            message: error instanceof Error ? error.message : String(error),
          })
      },
    )
    return () => {
      disposed = true
      if (token) release(token)
    }
  }, [attempt, mode, path, projectId])

  const loading = (
    <div className="workspace-panel-empty" role="status">
      {mode === 'layout' ? '正在生成版式预览…' : `正在打开 ${name}…`}
    </div>
  )
  if (state.status === 'loading') return loading
  if (state.status === 'error') {
    return (
      <div className="workspace-panel-empty workspace-preview-error">
        <div role="status">
          <p className="workspace-preview-error-title">
            {mode === 'layout' ? '无法生成版式预览' : '无法预览此文件'}
          </p>
          <p className="workspace-preview-error-detail">{state.message}</p>
        </div>
        <button
          type="button"
          className="workspace-preview-mode"
          onClick={() => {
            setState({ status: 'loading' })
            setAttempt((value) => value + 1)
          }}
        >
          重试
        </button>
      </div>
    )
  }
  const { preview } = state
  if (preview.kind === 'pdf') {
    return (
      <Suspense fallback={loading}>
        <PdfFilePreview
          token={preview.token}
          sizeBytes={preview.sizeBytes}
          name={name}
        />
      </Suspense>
    )
  }
  return (
    <div className="binary-preview binary-preview-media">
      <video
        controls
        preload="metadata"
        src={preview.url}
        aria-label={name}
        onError={() =>
          setState({
            status: 'error',
            message: '无法播放此视频，文件可能已更改或编码不受支持。',
          })
        }
      />
    </div>
  )
}
