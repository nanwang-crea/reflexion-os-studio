import { useMemo, useState } from 'react'
import type { SpreadsheetContent } from './document-content'

const ROWS_PER_PAGE = 50

export function SpreadsheetPreviewBody({
  sheet,
  query,
}: {
  sheet: SpreadsheetContent['sheets'][number]
  query: string
}): React.JSX.Element {
  const [page, setPage] = useState(0)
  const matches = useMemo(() => {
    const term = query.toLowerCase()
    return term
      ? sheet.rows.filter((row) =>
          row.cells.some((cell) => cell.toLowerCase().includes(term)),
        )
      : sheet.rows
  }, [query, sheet.rows])
  const pages = Math.ceil(matches.length / ROWS_PER_PAGE)
  const active = Math.max(0, Math.min(page, pages - 1))
  if (!matches.length) {
    return (
      <p className="content-hint">
        {query ? '没有匹配的行。' : '此工作表为空。'}
      </p>
    )
  }
  const start = active * ROWS_PER_PAGE
  return (
    <>
      <div
        className="office-sheet-pagination preview-control-group"
        role="group"
        aria-label="表格分页"
      >
        <button
          type="button"
          disabled={active === 0}
          onClick={() => setPage(active - 1)}
        >
          上一页
        </button>
        <span role="status">
          {active + 1} / {pages} · {matches.length} 行
        </span>
        <button
          type="button"
          disabled={active + 1 >= pages}
          onClick={() => setPage(active + 1)}
        >
          下一页
        </button>
      </div>
      <table className="office-sheet" aria-label={sheet.name}>
        <thead>
          <tr>
            <th scope="col" aria-label="行号">
              #
            </th>
            {sheet.columns.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matches.slice(start, start + ROWS_PER_PAGE).map((row) => (
            <tr key={row.index}>
              <th scope="row">{row.index}</th>
              {row.cells.map((cell, index) => (
                <td key={index}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}
