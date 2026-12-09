import { useEffect, useRef, useState } from 'react'
import { TextLayer, type PDFPageProxy } from 'unpdf/pdfjs'

const MAX_CANVAS_PIXELS = 8_000_000
export const PDF_PAGE_PADDING = 12

export function PdfPage({
  page,
  scale,
  rotation,
}: {
  page: PDFPageProxy
  scale: number
  rotation: number
}): React.JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  const text = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<'rendering' | 'ready' | 'error'>(
    'rendering',
  )
  const viewport = page.getViewport({ scale, rotation })
  const { width, height } = viewport

  useEffect(() => {
    const target = canvas.current
    const container = text.current
    if (!target || !container) return

    setStatus('rendering')
    let active = true
    const viewport = page.getViewport({ scale, rotation })
    const { width, height } = viewport
    const ratio = Math.min(
      window.devicePixelRatio || 1,
      Math.sqrt(MAX_CANVAS_PIXELS / (width * height)),
      4096 / Math.max(width, height),
    )
    target.width = Math.max(1, Math.floor(width * ratio))
    target.height = Math.max(1, Math.floor(height * ratio))
    const task = page.render({
      canvas: target,
      viewport,
      transform: [target.width / width, 0, 0, target.height / height, 0, 0],
    })

    let layer: TextLayer | undefined
    void task.promise
      .then(() => {
        if (!active) return
        setStatus('ready')
        layer = new TextLayer({
          textContentSource: page.streamTextContent(),
          container,
          viewport,
        })
        // Text selection is optional for PDFs whose page images render normally.
        return layer.render().catch(() => {})
      })
      .catch(() => {
        if (active) setStatus('error')
      })

    return () => {
      active = false
      task.cancel()
      layer?.cancel()
      container.replaceChildren()
      target.width = 0
      target.height = 0
    }
  }, [page, rotation, scale])

  useEffect(() => {
    return () => {
      page.cleanup()
    }
  }, [page])

  return (
    <div
      className="pdf-sheet"
      style={
        {
          width,
          height,
          '--total-scale-factor': scale * page.userUnit,
        } as React.CSSProperties
      }
      aria-busy={status === 'rendering'}
    >
      <canvas ref={canvas} aria-hidden="true" />
      <div ref={text} className="pdf-text-layer" />
      {status === 'error' && (
        <p className="pdf-page-error" role="status">
          此页渲染失败。
        </p>
      )}
    </div>
  )
}
