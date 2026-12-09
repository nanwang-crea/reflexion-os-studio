import { useCallback, useEffect, useState, type ComponentProps } from 'react'
import { ContentView } from './ContentView'
import { BinaryFilePreview } from '../preview/BinaryFilePreview'

export function DelimitedFileView({
  active,
  ...props
}: ComponentProps<typeof ContentView> & {
  active: boolean
}): React.JSX.Element {
  const [source, setSource] = useState(props.initialLine !== undefined)
  const [editorOpened, setEditorOpened] = useState(source)
  const [dirty, setDirty] = useState(false)
  const { initialLine, initialLineNonce, onDirtyChange } = props
  const reportDirty = useCallback(
    (path: string, value: boolean) => {
      setDirty(value)
      onDirtyChange?.(path, value)
    },
    [onDirtyChange],
  )
  useEffect(() => {
    if (initialLine === undefined) return
    setEditorOpened(true)
    setSource(true)
  }, [initialLine, initialLineNonce])

  return (
    <div className="content-view">
      <div className="workspace-text-view-tools">
        <div
          className="file-mode-switch"
          role="group"
          aria-label="表格或源文件"
        >
          <button
            type="button"
            aria-pressed={!source}
            onClick={() => setSource(false)}
          >
            表格预览
          </button>
          <button
            type="button"
            aria-pressed={source}
            onClick={() => {
              setEditorOpened(true)
              setSource(true)
            }}
          >
            文本编辑
          </button>
        </div>
      </div>
      {editorOpened && (
        <div
          className="content-view"
          style={{ display: source ? 'flex' : 'none' }}
        >
          <ContentView
            {...props}
            actionTarget={source ? props.actionTarget : null}
            onDirtyChange={reportDirty}
          />
        </div>
      )}
      {active && !source && dirty && (
        <div className="content-hint" role="status">
          表格显示已保存的内容，文本编辑中还有未保存的修改。
        </div>
      )}
      {active && !source && (
        <BinaryFilePreview
          projectId={props.projectId}
          path={props.path}
          kind="delimited"
        />
      )}
    </div>
  )
}
