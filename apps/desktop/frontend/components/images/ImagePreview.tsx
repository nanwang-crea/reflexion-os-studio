import { CloseButton } from '../dialogs/CloseButton'
import { useEffect, useRef, useState } from 'react'
import { useModalDialog } from '../../hooks/ui/useModalDialog'
import {
  changePreviewZoom,
  getZoomShortcut,
  PreviewZoom,
  type ZoomAction,
} from '../preview/PreviewZoom'
import './image-preview.css'

/** Mounted only while open; closing restores focus to the thumbnail. */
export function ImagePreview({
  src,
  name,
  onClose,
}: {
  src: string
  name: string
  onClose: () => void
}): React.JSX.Element {
  const closeRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useModalDialog(true, closeRef)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [natural, setNatural] = useState({ width: 0, height: 0 })
  const [viewport, setViewport] = useState({ width: 0, height: 0 })

  useEffect(() => {
    const scroll = scrollRef.current
    if (!scroll) return
    const observer = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = scroll
      setViewport((current) =>
        current.width === width && current.height === height
          ? current
          : { width, height },
      )
    })
    observer.observe(scroll)
    return () => observer.disconnect()
  }, [])

  const fit =
    natural.width && natural.height && viewport.width && viewport.height
      ? Math.min(
          1,
          viewport.width / natural.width,
          viewport.height / natural.height,
        )
      : 1
  const scale = zoom === 'fit' ? fit : zoom
  const onZoom = (action: ZoomAction): void => {
    const next = changePreviewZoom(scale, action)
    if (next !== scale || action === 'reset') setZoom(next)
  }

  return (
    <dialog
      ref={dialogRef}
      className="image-preview-dialog"
      aria-label={`预览 ${name}`}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onKeyDown={(event) => {
        const action = getZoomShortcut(event)
        if (!action) return
        event.preventDefault()
        event.stopPropagation()
        onZoom(action)
      }}
    >
      <CloseButton
        ref={closeRef}
        className="image-preview-close"
        label="关闭图片预览"
        onClick={onClose}
      />
      <div
        ref={scrollRef}
        className="image-preview-viewport"
        tabIndex={0}
        role="region"
        aria-label="图片"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose()
        }}
      >
        <img
          src={src}
          alt={name}
          onLoad={(event) => {
            const { naturalWidth: width, naturalHeight: height } =
              event.currentTarget
            setNatural({ width, height })
          }}
          style={
            natural.width && natural.height
              ? { width: natural.width * scale, height: natural.height * scale }
              : undefined
          }
          draggable={false}
        />
      </div>
      <div className="image-preview-tools">
        <PreviewZoom scale={scale} onZoom={onZoom} />
        <div className="preview-control-group">
          <button
            type="button"
            aria-pressed={zoom === 'fit'}
            onClick={() => setZoom('fit')}
          >
            适应窗口
          </button>
        </div>
      </div>
      <p>{name}</p>
    </dialog>
  )
}
