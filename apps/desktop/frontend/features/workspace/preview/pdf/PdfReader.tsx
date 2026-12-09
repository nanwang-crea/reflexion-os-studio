import { useCallback, useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy, PDFPageProxy } from 'unpdf/pdfjs'
import { IS_MAC } from '../../../../lib/platform'
import {
  changePreviewZoom,
  getZoomShortcut,
  PreviewZoom,
  type ZoomAction,
} from '../../../../components/preview/PreviewZoom'
import { PdfPage, PDF_PAGE_PADDING } from './PdfPage'
import { PdfPageNavigation } from './PdfPageNavigation'
import { PdfSearch } from './PdfSearch'

type Zoom = number | 'page-width' | 'page-fit'

// PDF points are 1/72 in; CSS pixels are 1/96 in.
const PDF_CSS_SCALE = 96 / 72

export function PdfReader({
  document,
  name,
}: {
  document: PDFDocumentProxy
  name: string
}): React.JSX.Element {
  const [pageNumber, setPageNumber] = useState(1)
  const [page, setPage] = useState<PDFPageProxy | null>(null)
  const [failedPage, setFailedPage] = useState<number | null>(null)
  const [zoom, setZoom] = useState<Zoom>('page-width')
  const [turns, setTurns] = useState(0)
  const [finding, setFinding] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [available, setAvailable] = useState({ width: 0, height: 0 })
  const scrollRef = useRef<HTMLDivElement>(null)
  const expandRef = useRef<HTMLButtonElement>(null)
  const searchButton = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const visiblePage = page?.pageNumber === pageNumber ? page : null
  const rotation = ((visiblePage?.rotate ?? 0) + turns * 90) % 360
  const natural = visiblePage?.getViewport({ scale: PDF_CSS_SCALE, rotation })
  const fitWidth = natural
    ? Math.max(0.01, (available.width - PDF_PAGE_PADDING * 2) / natural.width)
    : 1
  const scale =
    typeof zoom === 'number'
      ? zoom
      : Math.min(
          4,
          fitWidth,
          zoom === 'page-fit' && natural
            ? Math.max(
                0.01,
                (available.height - PDF_PAGE_PADDING * 2) / natural.height,
              )
            : Infinity,
        )

  useEffect(() => {
    const dialog = dialogRef.current
    if (!expanded || !dialog) return
    const expandButton = expandRef.current
    dialog.close()
    dialog.showModal()
    expandButton?.focus()
    return () => {
      dialog.close()
      dialog.setAttribute('open', '')
      expandButton?.focus()
    }
  }, [expanded])

  useEffect(() => {
    const scroll = scrollRef.current
    if (!scroll) return
    const resize = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = scroll
      setAvailable((current) =>
        current.width === width && current.height === height
          ? current
          : { width, height },
      )
    })
    resize.observe(scroll)
    return () => resize.disconnect()
  }, [])

  useEffect(() => {
    let current = true
    void document.getPage(pageNumber).then(
      (page) => {
        if (current) setPage(page)
      },
      () => {
        if (current) setFailedPage(pageNumber)
      },
    )
    return () => {
      current = false
    }
  }, [document, pageNumber])

  const goToPage = useCallback(
    (next: number): void => {
      const page = Math.min(document.numPages, Math.max(1, next))
      scrollRef.current?.scrollTo(0, 0)
      setPageNumber(page)
    },
    [document.numPages],
  )

  const adjustZoom = (action: ZoomAction): void => {
    const next = changePreviewZoom(scale, action)
    if (next !== scale || action === 'reset') setZoom(next)
  }

  const toggleSearch = (): void => {
    if (finding) searchButton.current?.focus()
    setFinding(!finding)
  }

  return (
    <dialog
      ref={dialogRef}
      open
      className="pdf-reader"
      aria-label={`PDF 预览 ${name}`}
      onCancel={(event) => {
        event.preventDefault()
        setExpanded(false)
      }}
      onKeyDown={(event) => {
        const zoomAction = getZoomShortcut(event)
        const mod = IS_MAC ? event.metaKey : event.ctrlKey
        if (zoomAction) {
          event.preventDefault()
          event.stopPropagation()
          adjustZoom(zoomAction)
        } else if (mod && event.key.toLowerCase() === 'f') {
          event.preventDefault()
          event.stopPropagation()
          if (finding) {
            dialogRef.current
              ?.querySelector<HTMLInputElement>('input[type="search"]')
              ?.focus()
          } else setFinding(true)
        } else if (event.key === 'Escape' && finding) {
          event.preventDefault()
          event.stopPropagation()
          toggleSearch()
        }
      }}
    >
      <div className="pdf-toolbar" role="group" aria-label="PDF 查看工具">
        <PdfPageNavigation
          page={pageNumber}
          count={document.numPages}
          onChange={goToPage}
        />
        <PreviewZoom scale={scale} onZoom={adjustZoom} />
        <div className="preview-control-group">
          <button
            type="button"
            aria-pressed={zoom === 'page-width'}
            onClick={() => setZoom('page-width')}
          >
            适应宽度
          </button>
          <button
            type="button"
            aria-pressed={zoom === 'page-fit'}
            onClick={() => setZoom('page-fit')}
          >
            整页
          </button>
        </div>
        <div className="preview-control-group">
          <button
            type="button"
            onClick={() => setTurns((turns) => (turns + 1) % 4)}
          >
            旋转
          </button>
          <button
            ref={searchButton}
            type="button"
            aria-expanded={finding}
            onClick={toggleSearch}
          >
            查找
          </button>
          <button
            ref={expandRef}
            type="button"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? '退出放大' : '放大预览区'}
          </button>
        </div>
      </div>
      {finding && (
        <PdfSearch
          document={document}
          page={pageNumber}
          onPageChange={goToPage}
        />
      )}
      <div
        ref={scrollRef}
        className="pdf-scroll"
        role="region"
        aria-label={`第 ${pageNumber} 页，共 ${document.numPages} 页`}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key !== 'PageDown' && event.key !== 'PageUp') return
          event.preventDefault()
          goToPage(pageNumber + (event.key === 'PageDown' ? 1 : -1))
        }}
      >
        {visiblePage && available.width > 0 ? (
          <PdfPage
            page={visiblePage}
            scale={scale * PDF_CSS_SCALE}
            rotation={rotation}
          />
        ) : (
          <div className="workspace-panel-empty" role="status">
            {failedPage === pageNumber ? '无法读取此页。' : '正在加载页面…'}
          </div>
        )}
      </div>
    </dialog>
  )
}
