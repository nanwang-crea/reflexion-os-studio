import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import { IS_MAC } from '../../lib/platform'
import {
  changePreviewZoom,
  getZoomShortcut,
  type ZoomAction,
} from './PreviewZoom'

export function useTextZoom(gestures = false) {
  const min = 0.5
  const max = 2
  const [scale, setScale] = useState(1)
  const [showScale, setShowScale] = useState(false)
  const viewRef = useRef<HTMLDivElement>(null)
  const feedbackTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const onZoom = useCallback(
    (action: ZoomAction): void => {
      setScale((scale) => changePreviewZoom(scale, action, min, max))
      if (!gestures) return
      setShowScale(true)
      clearTimeout(feedbackTimer.current)
      feedbackTimer.current = setTimeout(() => setShowScale(false), 850)
    },
    [gestures],
  )

  useEffect(() => {
    const view = viewRef.current
    if (!gestures || !view) return
    let lastStep = -Infinity
    const zoomOnWheel = (event: WheelEvent) => {
      if (
        !(IS_MAC ? event.metaKey : event.ctrlKey) ||
        event.altKey ||
        !event.deltaY ||
        !event.cancelable
      )
        return
      event.preventDefault()
      event.stopPropagation()
      // Trackpads can send dozens of wheel events in one gesture.
      const now = performance.now()
      if (now - lastStep < 110) return
      lastStep = now
      onZoom(event.deltaY < 0 ? 'in' : 'out')
    }
    view.addEventListener('wheel', zoomOnWheel, {
      passive: false,
      capture: true,
    })
    return () => {
      view.removeEventListener('wheel', zoomOnWheel, true)
      clearTimeout(feedbackTimer.current)
    }
  }, [gestures, onZoom])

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
  return { zoom: { scale, onZoom, min, max }, viewRef, showScale, onKeyDown }
}
