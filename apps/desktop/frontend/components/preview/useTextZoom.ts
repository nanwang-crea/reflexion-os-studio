import { useCallback, useState, type KeyboardEvent } from 'react'
import {
  changePreviewZoom,
  getZoomShortcut,
  type ZoomAction,
} from './PreviewZoom'

export function useTextZoom() {
  const min = 0.5
  const max = 2
  const [scale, setScale] = useState(1)
  const onZoom = useCallback((action: ZoomAction): void => {
    setScale((scale) => changePreviewZoom(scale, action, min, max))
  }, [])
  const onKeyDown = useCallback(
    (event: KeyboardEvent): void => {
      const action = getZoomShortcut(event)
      if (!action) return
      event.preventDefault()
      event.stopPropagation()
      onZoom(action)
    },
    [onZoom],
  )
  return { scale, onZoom, onKeyDown, min, max }
}
