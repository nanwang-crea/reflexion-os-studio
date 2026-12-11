import type { KeyboardEvent } from 'react'
import { IS_MAC } from '../../lib/platform'
import './preview-zoom.css'

export type ZoomAction = 'in' | 'out' | 'reset'

export function getZoomShortcut(event: KeyboardEvent): ZoomAction | undefined {
  if (!(IS_MAC ? event.metaKey : event.ctrlKey) || event.altKey) return
  if (event.key === '+' || event.key === '=') return 'in'
  if (event.key === '-') return 'out'
  if (event.key === '0') return 'reset'
}

const zoomSteps = [0.25, 0.33, 0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 2.5, 3, 4]

export function changePreviewZoom(
  scale: number,
  action: ZoomAction,
  min = 0.25,
  max = 4,
): number {
  if (action === 'reset') return 1
  if (action === 'out' ? scale <= min : scale >= max) return scale
  const next =
    action === 'in'
      ? (zoomSteps.find((step) => step > scale + 0.001) ?? max)
      : (zoomSteps.filter((step) => step < scale - 0.001).at(-1) ?? min)
  return Math.min(max, Math.max(min, next))
}

export function PreviewZoom({
  scale,
  onZoom,
  min = 0.25,
  max = 4,
}: {
  scale: number
  onZoom: (action: ZoomAction) => void
  min?: number
  max?: number
}): React.JSX.Element {
  const modifier = IS_MAC ? '⌘' : 'Ctrl+'
  return (
    <div className="preview-control-group" role="group" aria-label="缩放">
      <button
        type="button"
        aria-label="缩小"
        title={`缩小（${modifier}−）`}
        disabled={scale <= min}
        onClick={() => onZoom('out')}
      >
        −
      </button>
      <button
        type="button"
        aria-label={`实际大小，当前 ${Math.round(scale * 100)}%`}
        title={`实际大小（${modifier}0）`}
        onClick={() => onZoom('reset')}
      >
        {Math.round(scale * 100)}%
      </button>
      <button
        type="button"
        aria-label="放大"
        title={`放大（${modifier}+）`}
        disabled={scale >= max}
        onClick={() => onZoom('in')}
      >
        +
      </button>
    </div>
  )
}

export function PreviewZoomFeedback({ scale }: { scale: number }) {
  return (
    <output className="preview-zoom-feedback" aria-label="缩放比例">
      {Math.round(scale * 100)}%
    </output>
  )
}
