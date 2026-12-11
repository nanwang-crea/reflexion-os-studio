import { useCallback, useEffect, useRef, useState } from 'react'
import type { OrderedTab } from './tab-order'

/** Pointer capture keeps reorder behavior consistent across desktop WebViews. */
export function useSurfaceTabDrag(
  tabs: readonly OrderedTab[],
  onReorder: (ids: string[]) => void,
) {
  const tabsScrollRef = useRef<HTMLDivElement>(null)

  const windowHandlersRef = useRef<{
    move: (event: PointerEvent) => void
    up: (event: PointerEvent) => void
    cancel: (event: PointerEvent) => void
  } | null>(null)
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  const [dragId, setDragId] = useState<string | null>(null)
  const [insertLineX, setInsertLineX] = useState<number | null>(null)

  const computeDrop = (
    x: number,
    id: string,
  ): { index: number; lineX: number } => {
    const el = tabsScrollRef.current
    if (el === null) return { index: 0, lineX: 0 }
    const nodes = Array.from(
      el.querySelectorAll<HTMLElement>('[data-tab-id]'),
    ).filter((node) => node.dataset.tabId !== id)
    let insertAt = nodes.length
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i]
      const rect = node.getBoundingClientRect()
      if (x < rect.left + rect.width / 2) {
        insertAt = i
        break
      }
    }
    let lineX = 0
    if (insertAt === 0) {
      lineX = nodes[0]?.offsetLeft ?? 0
    } else if (insertAt >= nodes.length) {
      const last = nodes[nodes.length - 1]
      lineX = last !== undefined ? last.offsetLeft + last.offsetWidth : 0
    } else {
      const prev = nodes[insertAt - 1]
      const next = nodes[insertAt]
      lineX =
        prev !== undefined && next !== undefined
          ? (prev.offsetLeft + prev.offsetWidth + next.offsetLeft) / 2
          : 0
    }
    return { index: insertAt, lineX }
  }

  const commitDrag = (id: string, insertIndex: number): void => {
    const tabs = tabsRef.current
    const moved = tabs.find((tab) => tab.id === id)
    if (moved === undefined) return
    const next = tabs.filter((tab) => tab.id !== id)
    next.splice(insertIndex, 0, moved)
    const unchanged = next.every((tab, index) => tab.id === tabs[index].id)
    if (!unchanged) onReorder(next.map((tab) => tab.id))
  }

  const clearDragHandlers = useCallback((): void => {
    const handlers = windowHandlersRef.current
    if (handlers !== null) {
      window.removeEventListener('pointermove', handlers.move)
      window.removeEventListener('pointerup', handlers.up)
      window.removeEventListener('pointercancel', handlers.cancel)
      windowHandlersRef.current = null
    }
    setDragId(null)
    setInsertLineX(null)
  }, [])

  useEffect(() => clearDragHandlers, [clearDragHandlers])

  const handleTabPointerDown = (
    event: React.PointerEvent<HTMLButtonElement>,
    id: string,
  ): void => {
    if (windowHandlersRef.current !== null) clearDragHandlers()
    if (event.button !== 0 || tabs.length < 2) return
    const el = event.currentTarget.parentElement
    if (!el) return
    const { pointerId, clientX: startX, clientY: startY } = event
    let dragging = false

    const move = (moveEvent: PointerEvent): void => {
      if (moveEvent.pointerId !== pointerId) return
      if ((moveEvent.buttons & 1) === 0 || !el.isConnected) {
        clearDragHandlers()
        return
      }
      if (!dragging) {
        const dx = moveEvent.clientX - startX
        const dy = moveEvent.clientY - startY
        if (Math.hypot(dx, dy) < 5) return
        dragging = true
        el.setPointerCapture(pointerId)
        setDragId(id)
      }
      const drop = computeDrop(moveEvent.clientX, id)
      setInsertLineX(drop.lineX)
      const scroller = tabsScrollRef.current
      if (scroller !== null && scroller.scrollWidth > scroller.clientWidth) {
        if (drop.lineX < scroller.scrollLeft + 4) {
          scroller.scrollLeft = Math.max(0, drop.lineX - 4)
        } else if (
          drop.lineX >
          scroller.scrollLeft + scroller.clientWidth - 4
        ) {
          scroller.scrollLeft = drop.lineX - scroller.clientWidth + 4
        }
      }
    }

    const up = (upEvent: PointerEvent): void => {
      if (upEvent.pointerId !== pointerId) return
      if (dragging) commitDrag(id, computeDrop(upEvent.clientX, id).index)
      clearDragHandlers()
    }

    const cancel = (cancelEvent: PointerEvent): void => {
      if (cancelEvent.pointerId === pointerId) clearDragHandlers()
    }

    windowHandlersRef.current = { move, up, cancel }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
  }

  return { tabsScrollRef, dragId, insertLineX, handleTabPointerDown }
}
