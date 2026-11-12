import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject, WheelEvent } from 'react'

/** Follow layout changes until the user deliberately scrolls away. */
export function useTranscriptFollow(
  scrollRef: RefObject<HTMLDivElement | null>,
  sessionId: string | null,
) {
  const [pinned, setPinned] = useState(true)
  const position = useRef({ top: 0, height: 0, viewport: 0 })
  const recordPosition = useCallback((): void => {
    const el = scrollRef.current
    if (el)
      position.current = {
        top: el.scrollTop,
        height: el.scrollHeight,
        viewport: el.clientHeight,
      }
  }, [scrollRef])
  const pause = useCallback((): void => {
    setPinned(false)
  }, [])
  const handleWheel = useCallback(
    (event: WheelEvent<HTMLDivElement>): void => {
      if (event.deltaY >= 0 || event.ctrlKey) return
      const container = event.currentTarget
      let target = event.target instanceof Element ? event.target : null
      // Wheel bubbles through nested tool/message scroll areas. Pause only if
      // the gesture can reach the transcript, including chaining at their edge.
      while (target && target !== container) {
        const style = getComputedStyle(target)
        if (
          /^(auto|scroll|overlay)$/.test(style.overflowY) &&
          (target.scrollTop > 0 ||
            style.overscrollBehaviorY === 'contain' ||
            style.overscrollBehaviorY === 'none')
        )
          return
        target = target.parentElement
      }
      if (container.scrollTop > 0) pause()
    },
    [pause],
  )
  const handleScroll = useCallback((): void => {
    const el = scrollRef.current
    if (!el) return
    const previous = position.current
    // Native clamping after collapse/resize is not a user scrolling upward.
    const layoutChanged =
      previous.height !== el.scrollHeight ||
      previous.viewport !== el.clientHeight
    const moved = el.scrollTop !== previous.top
    const movingUp = el.scrollTop < previous.top
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    if (moved && !movingUp && distance < 80) {
      // 主动向下滚进贴底区：即使记录的高度已过期（流式增长一直在改
      // scrollHeight）也要立刻恢复贴底，否则这次手势会被当成原生钳位而
      // 吞掉，用户得再滚一次才生效。
      setPinned(true)
    } else if (!layoutChanged && moved) {
      // 尺寸未变时的上滚或停在半途，才是用户真的离开了底部。
      setPinned(false)
    }
    recordPosition()
  }, [recordPosition, scrollRef])
  const scrollToBottom = useCallback((): void => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
    recordPosition()
    setPinned(true)
  }, [recordPosition, scrollRef])
  useLayoutEffect(scrollToBottom, [sessionId, scrollToBottom])

  return {
    pinned,
    handleScroll,
    handleWheel,
    recordPosition,
    pause,
    scrollToBottom,
  }
}
