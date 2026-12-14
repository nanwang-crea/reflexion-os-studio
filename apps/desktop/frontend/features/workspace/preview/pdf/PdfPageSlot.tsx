import { memo, useEffect, useState } from 'react'
import type { PDFDocumentProxy, PDFPageProxy } from 'unpdf/pdfjs'
import { PdfPage } from './PdfPage'
import { PDF_CSS_SCALE, type PdfPageSize } from './pdf-page-layout'

export const PdfPageSlot = memo(function PdfPageSlot({
  document,
  number,
  top,
  height,
  scale,
  turns,
  onMeasure,
}: {
  document: PDFDocumentProxy
  number: number
  top: number
  height: number
  scale: number
  turns: number
  onMeasure: (number: number, size: PdfPageSize) => void
}): React.JSX.Element {
  const [page, setPage] = useState<PDFPageProxy | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    void document.getPage(number).then(
      (page) => {
        if (!active) return
        const { width, height } = page.getViewport({ scale: PDF_CSS_SCALE })
        onMeasure(number, { width, height })
        setPage(page)
      },
      () => {
        if (active) setFailed(true)
      },
    )
    return () => {
      active = false
    }
  }, [document, number, onMeasure])

  return (
    <section
      className="pdf-page-slot"
      style={{ top, height }}
      aria-label={`第 ${number} 页`}
    >
      {page ? (
        <PdfPage
          page={page}
          scale={scale * PDF_CSS_SCALE}
          rotation={(page.rotate + turns * 90) % 360}
        />
      ) : (
        <div
          className="workspace-panel-empty pdf-page-placeholder"
          role="status"
        >
          {failed ? '无法读取此页。' : '正在加载页面…'}
        </div>
      )}
    </section>
  )
})
