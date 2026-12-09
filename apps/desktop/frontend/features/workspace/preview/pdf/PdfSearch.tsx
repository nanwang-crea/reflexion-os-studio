import { useEffect, useState } from 'react'
import { normalizeUnicode, type PDFDocumentProxy } from 'unpdf/pdfjs'

const normalize = (text: string): string =>
  normalizeUnicode(text).toLowerCase().replace(/\s+/g, ' ').trim()

export function PdfSearch({
  document,
  page,
  onPageChange,
}: {
  document: PDFDocumentProxy
  page: number
  onPageChange: (page: number) => void
}): React.JSX.Element {
  const [text, setText] = useState('')
  const [request, setRequest] = useState<{
    query: string
    startPage: number
  } | null>(null)
  const [results, setResults] = useState<number[] | null>(null)
  const [failed, setFailed] = useState(false)
  const query = normalize(text)
  const submitted = query.length > 0 && query === request?.query

  useEffect(() => {
    if (!request) return
    let active = true
    void (async () => {
      const matches: number[] = []
      for (let index = 1; index <= document.numPages && active; index++) {
        const page = await document.getPage(index)
        const content = await page.getTextContent()
        const text = content.items
          .map((item) =>
            'str' in item ? item.str + (item.hasEOL ? ' ' : '') : '',
          )
          .join('')
        if (normalize(text).includes(request.query)) matches.push(index)
      }
      if (!active) return
      setResults(matches)
      const firstMatch =
        matches.find((match) => match >= request.startPage) ?? matches[0]
      if (firstMatch !== undefined) onPageChange(firstMatch)
    })().catch(() => {
      if (active) setFailed(true)
    })
    return () => {
      active = false
    }
  }, [document, onPageChange, request])

  const navigate = (direction: -1 | 1): void => {
    if (!results?.length) return
    const match =
      direction === 1
        ? (results.find((match) => match > page) ?? results[0])
        : (results.filter((match) => match < page).at(-1) ?? results.at(-1))
    if (match !== undefined) onPageChange(match)
  }

  const canNavigate = submitted && !!results?.length
  return (
    <form
      className="pdf-search preview-control-group"
      role="search"
      aria-label="查找 PDF 文字"
      onSubmit={(event) => {
        event.preventDefault()
        if (!query) return
        if (submitted && !failed) {
          navigate(1)
          return
        }
        setResults(null)
        setFailed(false)
        setRequest({ query, startPage: page })
      }}
    >
      <input
        autoFocus
        type="search"
        placeholder="查找文字"
        aria-label="查找 PDF 文字"
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setRequest(null)
          setResults(null)
          setFailed(false)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && event.shiftKey && canNavigate) {
            event.preventDefault()
            navigate(-1)
          }
        }}
      />
      <button type="submit" disabled={!query}>
        查找
      </button>
      <button
        type="button"
        aria-label="上一个匹配页"
        title="上一个匹配页"
        disabled={!canNavigate}
        onClick={() => navigate(-1)}
      >
        ‹
      </button>
      <button
        type="button"
        aria-label="下一个匹配页"
        title="下一个匹配页"
        disabled={!canNavigate}
        onClick={() => navigate(1)}
      >
        ›
      </button>
      <span role="status">
        {submitted &&
          (failed
            ? '查找失败'
            : results === null
              ? '查找中…'
              : results.length
                ? `匹配 ${results.length} 页`
                : '未找到匹配文字')}
      </span>
    </form>
  )
}
