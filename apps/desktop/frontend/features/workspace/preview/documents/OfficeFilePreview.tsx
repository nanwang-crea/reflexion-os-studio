import { useEffect, useRef, useState } from 'react'
import { Select } from '../../../../components/forms/Select'
import { PreviewZoom } from '../../../../components/preview/PreviewZoom'
import { useTextZoom } from '../../../../components/preview/useTextZoom'
import { IS_MAC } from '../../../../lib/platform'
import { DocumentPreviewBody } from './DocumentPreviewBody'
import { SpreadsheetPreviewBody } from './SpreadsheetPreviewBody'
import { useDocumentPreview } from './useDocumentPreview'
import './office-preview.css'

export default function OfficeFilePreview({
  dataUrl,
  name,
  spreadsheet,
}: {
  dataUrl: string
  name: string
  spreadsheet: boolean
}): React.JSX.Element {
  const extension = name.split('.').pop()?.toLowerCase() ?? ''
  const [selection, setSelection] = useState(0)
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const { onKeyDown, ...zoom } = useTextZoom()
  const state = useDocumentPreview(dataUrl, extension, spreadsheet)
  const searchTerm = query.trim()
  const [matches, setMatches] = useState(0)
  useEffect(() => {
    if (state.status !== 'document' || !searchTerm || !scroll.current) return
    const viewport = scroll.current
    const found = viewport.querySelectorAll('mark')
    setMatches(found.length)
    const first = found[0]
    if (first) {
      viewport.scrollTop +=
        first.getBoundingClientRect().top - viewport.getBoundingClientRect().top
    }
  }, [searchTerm, selection, state.status])
  if (state.status === 'loading' || state.status === 'error') {
    return (
      <div className="workspace-panel-empty" role="status">
        {state.status === 'loading'
          ? `正在打开 ${name}…`
          : `无法预览「${name}」：${state.message}`}
      </div>
    )
  }
  const names = (
    state.status === 'spreadsheet'
      ? state.content.sheets
      : state.content.sections
  ).map(({ name }) => name)
  const active = Math.min(selection, names.length - 1)
  const label = spreadsheet ? '工作表' : '幻灯片'
  return (
    <section
      className="office-preview"
      aria-label={name}
      onKeyDownCapture={(event) => {
        if (
          (IS_MAC ? event.metaKey : event.ctrlKey) &&
          event.key.toLowerCase() === 'f'
        ) {
          event.preventDefault()
          event.stopPropagation()
          search.current?.focus()
          search.current?.select()
          return
        }
        onKeyDown(event)
      }}
    >
      <div className="office-preview-toolbar">
        {names.length > 1 && (
          <Select
            aria-label={label}
            value={String(active)}
            onValueChange={(value) => {
              setSelection(Number(value))
              scroll.current?.scrollTo(0, 0)
            }}
          >
            {names.map((name, index) => (
              <option key={index} value={String(index)}>
                {name}
              </option>
            ))}
          </Select>
        )}
        <input
          ref={search}
          type="search"
          aria-label={spreadsheet ? '筛选当前工作表的行' : '在当前内容中查找'}
          placeholder={spreadsheet ? '筛选行' : '查找'}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <PreviewZoom {...zoom} />
      </div>
      {state.status === 'document' && searchTerm && (
        <div className="content-hint" role="status">
          {matches ? `匹配 ${matches} 处内容` : '没有匹配内容。'}
        </div>
      )}
      {state.content.truncated && (
        <div className="content-hint" role="status">
          文件内容较多，预览仅显示部分内容。
        </div>
      )}
      <div
        className="office-preview-scroll"
        ref={scroll}
        tabIndex={0}
        role="region"
        aria-label="预览内容"
      >
        <div style={{ zoom: zoom.scale }}>
          {state.status === 'spreadsheet' ? (
            <SpreadsheetPreviewBody
              key={`${active}:${searchTerm}`}
              sheet={state.content.sheets[active]}
              query={searchTerm}
            />
          ) : (
            <DocumentPreviewBody
              content={state.content}
              section={active}
              query={searchTerm}
            />
          )}
        </div>
      </div>
    </section>
  )
}
