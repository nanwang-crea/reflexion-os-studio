import { useState } from 'react'

export function PdfPageNavigation({
  page,
  count,
  onChange,
}: {
  page: number
  count: number
  onChange: (page: number) => void
}): React.JSX.Element {
  const [entry, setEntry] = useState<string | null>(null)
  return (
    <form
      className="preview-control-group"
      aria-label="PDF 页码"
      onSubmit={(event) => {
        event.preventDefault()
        if (entry && /^\d+$/.test(entry)) onChange(Number(entry))
        setEntry(null)
      }}
    >
      <button
        type="button"
        aria-label="上一页"
        title="上一页（Page Up）"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        ‹
      </button>
      <input
        aria-label="跳转到页码"
        title="输入页码后按 Enter"
        inputMode="numeric"
        value={entry ?? page}
        style={{ width: `${String(count).length + 2}ch` }}
        onChange={(event) => setEntry(event.target.value)}
        onBlur={() => setEntry(null)}
      />
      <span>/ {count}</span>
      <button
        type="button"
        aria-label="下一页"
        title="下一页（Page Down）"
        disabled={page >= count}
        onClick={() => onChange(page + 1)}
      >
        ›
      </button>
    </form>
  )
}
