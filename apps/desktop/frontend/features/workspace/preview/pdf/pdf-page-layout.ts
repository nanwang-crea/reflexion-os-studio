export type PdfZoom = number | 'page-width' | 'page-fit'
export type PdfPageSize = { width: number; height: number }
export type PdfPagePosition = PdfPageSize & { top: number; scale: number }

// PDF points are 1/72 in; CSS pixels are 1/96 in.
export const PDF_CSS_SCALE = 96 / 72
export const PDF_PAGE_PADDING = 12
const PDF_PAGE_GAP = 12
const DEFAULT_PAGE_SIZE = { width: 816, height: 1056 }
// Leave room below WebView layout limits. Only the scrollbar coordinates shrink.
const MAX_SCROLL_HEIGHT = 8_000_000

export function layoutPdfPages(
  count: number,
  sizes: ReadonlyMap<number, PdfPageSize>,
  available: PdfPageSize,
  zoom: PdfZoom,
  turns: number,
) {
  const estimate = sizes.get(1) ?? DEFAULT_PAGE_SIZE
  const widthAvailable = Math.max(1, available.width - PDF_PAGE_PADDING * 2)
  const heightAvailable = Math.max(1, available.height - PDF_PAGE_PADDING * 2)
  let top = 0
  const pages = Array.from({ length: count }, (_, index) => {
    const size = sizes.get(index + 1) ?? estimate
    const { width, height } =
      turns % 2 === 0 ? size : { width: size.height, height: size.width }
    const scale =
      typeof zoom === 'number'
        ? zoom
        : Math.min(
            4,
            Math.max(
              0.01,
              Math.min(
                widthAvailable / width,
                zoom === 'page-fit' ? heightAvailable / height : Infinity,
              ),
            ),
          )
    const page = { top, width: width * scale, height: height * scale, scale }
    top += page.height + PDF_PAGE_GAP
    return page
  })
  const last = pages.at(-1)
  // Let the last page align with the viewport even if it is shorter.
  const height = last ? last.top + Math.max(last.height, heightAvailable) : 0
  const scrollHeight = Math.min(height, MAX_SCROLL_HEIGHT)
  const scrollRatio =
    height > scrollHeight
      ? (height - heightAvailable) / (scrollHeight - heightAvailable)
      : 1
  return {
    pages,
    height,
    scrollHeight,
    scrollRatio,
    maxOffset: Math.max(0, height - heightAvailable),
  }
}

export function pdfPageAtOffset(
  pages: readonly PdfPagePosition[],
  offset: number,
): number {
  let first = 0
  let last = pages.length - 1
  while (first < last) {
    const middle = Math.ceil((first + last) / 2)
    if (pages[middle].top <= offset) first = middle
    else last = middle - 1
  }
  return first
}

export function restorePdfOffset(
  previous: readonly PdfPagePosition[],
  next: readonly PdfPagePosition[],
  offset: number,
): number {
  const index = pdfPageAtOffset(previous, offset + 0.5)
  const from = previous[index]
  const to = next[index]
  if (!from || !to) return 0
  const progress = Math.min(1, Math.max(0, (offset - from.top) / from.height))
  return to.top + progress * to.height
}
