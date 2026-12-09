import { CloseButton } from '../../../components/dialogs/CloseButton'
import { lazy, Suspense, useEffect, useState } from 'react'
import { gitDiff } from '../../../api/workspace'
import { getFileName } from './language'
import type { MonacoDiffEditorProps } from './types'

const MonacoDiffSurface = lazy(async () => ({
  default: (await import('./MonacoDiffSurface')).MonacoDiffSurface,
}))

/** 只读 Monaco DiffEditor：展示 Git diff 或 before/after 内容对比。 */
export function MonacoDiffEditor(
  props: MonacoDiffEditorProps,
): React.JSX.Element {
  const {
    projectId,
    path,
    oldPath,
    staged,
    source,
    before,
    after,
    binary: binaryProp,
    truncated: truncatedProp,
    label,
    onClose,
  } = props
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [original, setOriginal] = useState('')
  const [modified, setModified] = useState('')
  const [loading, setLoading] = useState(true)
  const [binary, setBinary] = useState(false)
  const [truncated, setTruncated] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const title = oldPath ? `${oldPath} → ${path}` : path
  const fileName = getFileName(path)

  useEffect(() => {
    setError(null)

    if (before !== undefined || after !== undefined) {
      setBinary(binaryProp === true)
      setTruncated(truncatedProp === true)
      setOriginal(before ?? '')
      setModified(after ?? '')
      setLoading(false)
      return
    }

    let current = true
    setLoading(true)
    setBinary(false)
    setTruncated(false)

    void gitDiff(projectId, path, staged)
      .then((result) => {
        if (!current) return
        if (!result.repo) {
          setError('当前目录不是 Git 仓库')
          return
        }
        setBinary(result.binary)
        setTruncated(result.truncated)
        setOriginal(result.original)
        setModified(result.modified)
      })
      .catch((err: unknown) => {
        if (current) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (current) setLoading(false)
      })

    return () => {
      current = false
    }
  }, [
    projectId,
    path,
    staged,
    before,
    after,
    binaryProp,
    truncatedProp,
    refreshVersion,
  ])

  const headerTitle =
    label ?? (source === 'chat' ? '本次编辑' : staged ? '暂存区' : '工作区')

  return (
    <div className="content-view monaco-editor-container">
      <header className="content-head" data-tauri-drag-region="deep">
        <span className="content-name" title={title}>
          {fileName}
        </span>
        <span className="diff-mode">{headerTitle}</span>
        {truncated && <span className="diff-mode">内容过长已截断</span>}
        <button
          className="ghost"
          onClick={() => setRefreshVersion((version) => version + 1)}
          title="刷新 Diff"
        >
          刷新
        </button>
        <CloseButton label="关闭 Diff" onClick={onClose} />
      </header>
      <div className="content-body monaco-body">
        {loading ? (
          <div className="content-hint">加载 Diff…</div>
        ) : error !== null ? (
          <div className="content-error">{error}</div>
        ) : binary ? (
          <div className="content-hint">二进制文件，暂不支持对比显示。</div>
        ) : original === modified ? (
          <div className="content-hint">没有可显示的变更。</div>
        ) : (
          <Suspense
            fallback={<div className="content-hint">正在加载编辑器…</div>}
          >
            <MonacoDiffSurface
              original={original}
              modified={modified}
              path={path}
            />
          </Suspense>
        )}
      </div>
    </div>
  )
}
