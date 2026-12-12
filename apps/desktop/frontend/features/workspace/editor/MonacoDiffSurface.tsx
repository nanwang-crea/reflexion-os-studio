import { useContext, useEffect, useRef } from 'react'
import * as monaco from 'monaco-editor'
import { useTheme } from '../../../lib/theme/useTheme'
import { getResolvedTheme } from '../../../lib/theme'
import { registerThemes } from './monaco'
import { getLanguageForFile } from './language'
import { FileFitWidthContext } from '../FileDisplayLayout'
import './monaco-worker'

interface MonacoDiffSurfaceProps {
  original: string
  modified: string
  path: string
}

export function MonacoDiffSurface({
  original,
  modified,
  path,
}: MonacoDiffSurfaceProps): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  const { resolved } = useTheme()
  const fitWidth = useContext(FileFitWidthContext)
  const language = getLanguageForFile(path)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    registerThemes(monaco)
    const diff = monaco.editor.createDiffEditor(host, {
      theme: `reflexion-${getResolvedTheme()}`,
      readOnly: true,
      renderSideBySide: true,
      useInlineViewWhenSpaceIsLimited: fitWidth,
      renderSideBySideInlineBreakpoint: 640,
      diffWordWrap: fitWidth ? 'on' : 'off',
      automaticLayout: true,
      scrollBeyondLastLine: false,
      fontSize: 13,
      minimap: { enabled: false },
    })
    const originalModel = monaco.editor.createModel(original, language)
    const modifiedModel = monaco.editor.createModel(modified, language)
    diff.setModel({ original: originalModel, modified: modifiedModel })

    return () => {
      // 先解绑模型，再释放编辑器和模型，避免 DiffEditorWidget 收到仍在使用的模型的销毁事件。
      diff.setModel(null)
      diff.dispose()
      originalModel.dispose()
      modifiedModel.dispose()
    }
  }, [original, modified, language, fitWidth])

  useEffect(() => {
    monaco.editor.setTheme(`reflexion-${resolved}`)
  }, [resolved])

  return <div ref={hostRef} className="monaco-editor-instance" />
}
