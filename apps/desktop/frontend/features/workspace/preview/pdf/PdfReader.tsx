import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { PDFDocumentProxy } from 'unpdf/pdfjs'
import { IS_MAC } from '../../../../lib/platform'
import {
  changePreviewZoom,
  getZoomShortcut,
  PreviewZoom,
  type ZoomAction,
} from '../../../../components/preview/PreviewZoom'
import { PdfPageSlot } from './PdfPageSlot'
import { PdfPageNavigation } from './PdfPageNavigation'
import { PdfSearch } from './PdfSearch'
import {
  layoutPdfPages,
  PDF_PAGE_PADDING,
  pdfPageAtOffset,
  restorePdfOffset,
  type PdfPageSize,
  type PdfZoom,
} from './pdf-page-layout'

export function PdfReader({
  document,
  name,
}: {
  document: PDFDocumentProxy
  name: string
}): React.JSX.Element {
  const [position, setPosition] = useState({ top: 0, offset: 0 })
  const [sizes, setSizes] = useState(() => new Map<number, PdfPageSize>())
  const [zoom, setZoom] = useState<PdfZoom>('page-width')
  const [turns, setTurns] = useState(0)
  const [finding, setFinding] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [available, setAvailable] = useState({ width: 0, height: 0 })
  const scrollRef = useRef<HTMLDivElement>(null)
  const expandRef = useRef<HTMLButtonElement>(null)
  const searchButton = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const layout = useMemo(
    () => layoutPdfPages(document.numPages, sizes, available, zoom, turns),
    [document.numPages, sizes, available, zoom, turns],
  )
  const previousLayout = useRef(layout)
  const positionRef = useRef(position)
  const { top, offset } = position
  const pageIndex = pdfPageAtOffset(layout.pages, offset + 0.5)
  const pageNumber = pageIndex + 1
  const scale = layout.pages[pageIndex]?.scale ?? 1
  // Mount only the visible pages and one screen of pages on each side.
  const renderFrom = pdfPageAtOffset(layout.pages, offset - available.height)
  const renderTo = pdfPageAtOffset(layout.pages, offset + 2 * available.height)

  const reportPageSize = useCallback((number: number, size: PdfPageSize) => {
    setSizes((current) => {
      const previous = current.get(number)
      if (previous?.width === size.width && previous.height === size.height)
        return current
      return new Map(current).set(number, size)
    })
  }, [])

  const updatePosition = useCallback((top: number, offset: number) => {
    const next = { top, offset }
    positionRef.current = next
    setPosition(next)
  }, [])

  const trackScroll = useCallback(
    (scroll: HTMLDivElement) => {
      const layout = previousLayout.current
      const top = Math.max(0, scroll.scrollTop)
      if (top === positionRef.current.top) return
      // Scrollbars can round their end position. Always make the entire range reachable.
      const physicalEnd = scroll.scrollHeight - scroll.clientHeight
      const offset =
        top > 0 && top >= physicalEnd - 0.5
          ? layout.maxOffset
          : Math.min(layout.maxOffset, top * layout.scrollRatio)
      updatePosition(top, offset)
    },
    [updatePosition],
  )

  const scrollToOffset = useCallback(
    (scroll: HTMLDivElement, target: number) => {
      const layout = previousLayout.current
      const offset = Math.min(target, layout.maxOffset)
      scroll.scrollTop = offset / layout.scrollRatio
      // Keep jumps exact even when a single scrollbar pixel maps to several document pixels.
      updatePosition(Math.max(0, scroll.scrollTop), offset)
    },
    [updatePosition],
  )

  useLayoutEffect(() => {
    const scroll = scrollRef.current
    const page = layout.pages[pageIndex]
    if (!scroll || !page) return
    const width = Math.max(1, available.width - PDF_PAGE_PADDING * 2)
    const maxLeft = Math.max(0, page.width - width)
    if (scroll.scrollLeft > maxLeft) scroll.scrollLeft = maxLeft
  }, [available.width, layout, pageIndex])

  useLayoutEffect(() => {
    const scroll = scrollRef.current
    const previous = previousLayout.current
    previousLayout.current = layout
    if (!scroll || previous === layout || positionRef.current.offset === 0)
      return
    // Keep the same page and progress through it when zoom or page sizes change.
    scrollToOffset(
      scroll,
      restorePdfOffset(
        previous.pages,
        layout.pages,
        positionRef.current.offset,
      ),
    )
  }, [layout, scrollToOffset])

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

  const goToPage = useCallback(
    (next: number): void => {
      const scroll = scrollRef.current
      const pages = previousLayout.current.pages
      const page = pages[Math.min(pages.length - 1, Math.max(0, next - 1))]
      if (scroll && page) {
        scroll.scrollLeft = 0
        scrollToOffset(scroll, page.top)
      }
    },
    [scrollToOffset],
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
        onScroll={(event) => trackScroll(event.currentTarget)}
      >
        {available.width > 0 && (
          <div className="pdf-pages" style={{ height: layout.scrollHeight }}>
            {layout.pages.slice(renderFrom, renderTo + 1).map((page, index) => {
              const number = renderFrom + index + 1
              return (
                <PdfPageSlot
                  key={number}
                  document={document}
                  number={number}
                  top={top + (page.top - offset)}
                  height={page.height}
                  scale={page.scale}
                  turns={turns}
                  onMeasure={reportPageSize}
                />
              )
            })}
          </div>
        )}
      </div>
    </dialog>
  )
}
