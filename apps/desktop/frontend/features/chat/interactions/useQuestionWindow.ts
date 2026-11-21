import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type KeyboardEvent,
} from 'react'
import {
  constrainQuestionWindow,
  type QuestionWindowFrame,
} from './question-window-geometry'

type Gesture = {
  kind: 'move' | 'resize'
  pointerId: number
  x: number
  y: number
  origin: QuestionWindowFrame
}

export function useQuestionWindow() {
  const cardRef = useRef<HTMLElement>(null)
  const [frame, setFrame] = useState<QuestionWindowFrame | null>(null)
  const current = useRef(frame)
  const gesture = useRef<Gesture | null>(null)
  const focusTarget = useRef<'move' | 'resize' | null>(null)
  const animation = useRef<number | null>(null)
  const commit = useCallback((next: QuestionWindowFrame) => {
    const viewport = window.visualViewport
    const offsetLeft = viewport?.offsetLeft ?? 0
    const offsetTop = viewport?.offsetTop ?? 0
    const bounded = constrainQuestionWindow(
      { ...next, left: next.left - offsetLeft, top: next.top - offsetTop },
      viewport?.width ?? window.innerWidth,
      viewport?.height ?? window.innerHeight,
    )
    current.current = {
      ...bounded,
      left: bounded.left + offsetLeft,
      top: bounded.top + offsetTop,
    }
    if (animation.current === null)
      animation.current = requestAnimationFrame(() => {
        animation.current = null
        setFrame(current.current)
      })
  }, [])
  const readFrame = useCallback(() => {
    const rect = cardRef.current?.getBoundingClientRect()
    return (
      current.current ??
      (rect
        ? {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
          }
        : null)
    )
  }, [])
  const start = useCallback(
    (event: PointerEvent<HTMLElement>, kind: Gesture['kind']) => {
      if (event.button !== 0 || !event.isPrimary) return
      if (
        kind === 'move' &&
        event.target instanceof Element &&
        event.target.closest('button')
      )
        return
      const origin = readFrame()
      if (!origin) return
      event.preventDefault()
      gesture.current = {
        kind,
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        origin,
      }
      commit(origin)
    },
    [commit, readFrame],
  )
  const move = useCallback(
    (event: globalThis.PointerEvent) => {
      const active = gesture.current
      if (!active || active.pointerId !== event.pointerId) return
      const dx = event.clientX - active.x
      const dy = event.clientY - active.y
      commit(
        active.kind === 'move'
          ? {
              ...active.origin,
              left: active.origin.left + dx,
              top: active.origin.top + dy,
            }
          : {
              ...active.origin,
              width: active.origin.width + dx,
              height: active.origin.height + dy,
            },
      )
    },
    [commit],
  )
  const stop = useCallback(() => {
    gesture.current = null
  }, [])
  const reset = useCallback(() => {
    focusTarget.current = 'move'
    gesture.current = null
    current.current = null
    if (animation.current !== null) cancelAnimationFrame(animation.current)
    animation.current = null
    setFrame(null)
  }, [])
  const keyboard = useCallback(
    (event: KeyboardEvent<HTMLElement>, kind: Gesture['kind']) => {
      if (
        event.target !== event.currentTarget ||
        !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
      )
        return
      const origin = readFrame()
      if (!origin) return
      event.preventDefault()
      focusTarget.current = kind
      const dx =
        event.key === 'ArrowLeft' ? -16 : event.key === 'ArrowRight' ? 16 : 0
      const dy =
        event.key === 'ArrowUp' ? -16 : event.key === 'ArrowDown' ? 16 : 0
      commit(
        kind === 'move'
          ? { ...origin, left: origin.left + dx, top: origin.top + dy }
          : { ...origin, width: origin.width + dx, height: origin.height + dy },
      )
    },
    [commit, readFrame],
  )
  useEffect(() => {
    const resize = () => {
      if (current.current) commit(current.current)
    }
    window.addEventListener('resize', resize)
    window.visualViewport?.addEventListener('resize', resize)
    window.visualViewport?.addEventListener('scroll', resize)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('blur', stop)
    return () => {
      window.removeEventListener('resize', resize)
      window.visualViewport?.removeEventListener('resize', resize)
      window.visualViewport?.removeEventListener('scroll', resize)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      window.removeEventListener('blur', stop)
      if (animation.current !== null) cancelAnimationFrame(animation.current)
    }
  }, [commit, move, stop])
  const floating = frame !== null
  useEffect(() => {
    const target = focusTarget.current
    if (target) {
      cardRef.current
        ?.querySelector<HTMLElement>(
          target === 'move'
            ? '.user-question-heading'
            : '.user-question-resize',
        )
        ?.focus()
      focusTarget.current = null
    }
  }, [floating])
  return { cardRef, frame, start, reset, keyboard }
}
