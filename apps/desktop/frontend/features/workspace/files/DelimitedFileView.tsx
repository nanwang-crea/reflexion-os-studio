import { useCallback, useEffect, useState, type ComponentProps } from 'react'
import { FileViewActions } from './FileViewActions'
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
      {!editorOpened && (
        <FileViewActions
          target={props.actionTarget}
          editing={false}
          modeLabel="文本编辑"
          onModeChange={() => {
            setEditorOpened(true)
            setSource(true)
          }}
        />
      )}
      {editorOpened && (
        <div
          className="content-view"
          style={{ display: source ? 'flex' : 'none' }}
        >
          <ContentView
            {...props}
            onDirtyChange={reportDirty}
            tableView={{
              showingPreview: !source,
              setShowingPreview: (preview) => setSource(!preview),
            }}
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
