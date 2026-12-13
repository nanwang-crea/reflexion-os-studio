import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { BrowserIcon } from '../browser/BrowserIcon'
import { FileIcon } from '../../ui/icons'
import { useSurfaceTabDrag } from './useSurfaceTabDrag'
import type { SurfaceTab } from './useSurfaceTabOrder'
import '../browser/browser-menu.css'
import './surface-tabs.css'

interface SurfaceTabsProps {
  tabs: SurfaceTab[]
  activeId: string | undefined
  onReorder: (ids: string[]) => void
  newPageRef?: RefObject<HTMLButtonElement | null>
}

function TabIcon({ icon }: { icon: SurfaceTab['icon'] }) {
  return icon === 'file' ? <FileIcon /> : <BrowserIcon name={icon} />
}

export function SurfaceTabs({
  tabs,
  activeId,
  onReorder,
  newPageRef,
}: SurfaceTabsProps) {
  const { tabsScrollRef, dragId, insertLineX, handleTabPointerDown } =
    useSurfaceTabDrag(tabs, onReorder)
  const [overflow, setOverflow] = useState(false)
  const lastFocused = useRef<HTMLElement | null>(null)
  const membership = JSON.stringify(tabs.map(({ id }) => id))

  useLayoutEffect(() => {
    const scroller = tabsScrollRef.current
    if (!scroller) return
    const controls = scroller.querySelectorAll<HTMLElement>('[data-tab-id]')
    const measure = () =>
      setOverflow(scroller.scrollWidth > scroller.clientWidth)
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    controls.forEach((control) => observer.observe(control))
    measure()
    return () => observer.disconnect()
  }, [membership, tabsScrollRef])

  useLayoutEffect(() => {
    const scroller = tabsScrollRef.current
    if (!scroller || activeId === undefined) return
    // The overflow button may change the viewport width on the same update.
    const frame = requestAnimationFrame(() => {
      const tab = scroller
        .querySelector('[aria-selected="true"]')
        ?.closest<HTMLElement>('[data-tab-id]')
      if (!tab) return
      const start = tab.offsetLeft
      const end = start + tab.offsetWidth
      if (start < scroller.scrollLeft) scroller.scrollLeft = start
      else if (end > scroller.scrollLeft + scroller.clientWidth)
        scroller.scrollLeft = end - scroller.clientWidth
    })
    return () => cancelAnimationFrame(frame)
  }, [activeId, tabsScrollRef])

  useLayoutEffect(() => {
    const scroller = tabsScrollRef.current
    if (!scroller) return
    const onWheel = (event: WheelEvent) => {
      if (
        event.defaultPrevented ||
        !event.cancelable ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.deltaX !== 0 ||
        event.deltaY === 0
      )
        return
      const maxScroll = scroller.scrollWidth - scroller.clientWidth
      if (maxScroll <= 0) return
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? scroller.clientWidth
            : 1
      const current = scroller.scrollLeft
      if (
        (event.deltaY < 0 && current <= 0) ||
        (event.deltaY > 0 && current >= maxScroll - 0.5)
      )
        return
      event.preventDefault()
      scroller.scrollLeft = Math.max(
        0,
        Math.min(maxScroll, current + event.deltaY * unit),
      )
    }
    scroller.addEventListener('wheel', onWheel, { passive: false })
    return () => scroller.removeEventListener('wheel', onWheel)
  }, [tabsScrollRef])

  useLayoutEffect(() => {
    const focused = lastFocused.current
    if (!focused || focused.isConnected) return
    lastFocused.current = null
    // Closing a focused tab moves focus to the document body. Preserve focus
    // when the user has already moved elsewhere during an asynchronous close.
    queueMicrotask(() => {
      if (document.activeElement !== document.body) return
      const next = tabsScrollRef.current?.querySelector<HTMLButtonElement>(
        '[role="tab"][tabindex="0"]',
      )
      const target = next ?? newPageRef?.current
      target?.focus()
    })
  }, [membership, newPageRef, tabsScrollRef])

  const focusId = activeId ?? tabs[0]?.id
  return (
    <>
      <div
        className="surface-tabs-scroll"
        data-overflow={overflow || undefined}
        data-tauri-drag-region="false"
        ref={tabsScrollRef}
        role="tablist"
        aria-label="右侧标签页"
        onFocusCapture={(event) => {
          lastFocused.current = event.target
        }}
      >
        {dragId !== null && insertLineX !== null && (
          <div
            className="surface-tabs-drop-line"
            aria-hidden="true"
            style={{ transform: `translateX(${insertLineX}px)` }}
          />
        )}
        {tabs.map((tab, index) => (
          <div
            key={tab.id}
            data-tab-id={tab.id}
            data-tauri-drag-region="false"
            className={`surface-tab${tab.id === activeId ? ' active' : ''}${
              tab.id === dragId ? ' dragging' : ''
            }${tab.dirty ? ' dirty' : ''}`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab.id === activeId}
              aria-label={tab.dirty ? `${tab.title}（未保存）` : undefined}
              tabIndex={tab.id === focusId ? 0 : -1}
              className="surface-tab-main"
              title={tab.tooltip ?? tab.title}
              onClick={tab.select}
              onPointerDown={(event) => {
                // Capture on the tab button's parent so a completed drag does not click it.
                handleTabPointerDown(event, tab.id)
              }}
              onKeyDown={(event) => {
                const offsets = { ArrowLeft: -1, ArrowRight: 1 }
                const key = event.key
                let next: number
                if (key === 'Home') next = 0
                else if (key === 'End') next = tabs.length - 1
                else if (key === 'ArrowLeft' || key === 'ArrowRight')
                  next = (index + offsets[key] + tabs.length) % tabs.length
                else return
                event.preventDefault()
                tabsScrollRef.current
                  ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                  [next]?.focus()
                tabs[next]?.select()
              }}
            >
              <span className="surface-tab-icon" aria-hidden="true">
                <TabIcon icon={tab.icon} />
              </span>
              <span className="surface-tab-name">{tab.title}</span>
            </button>
            {tab.dirty && (
              <span className="surface-tab-dirty" aria-hidden="true" />
            )}
            {tab.close && (
              <button
                type="button"
                className="surface-tab-close"
                title={`关闭 ${tab.title}`}
                aria-label={`关闭 ${tab.title}`}
                onClick={tab.close}
              >
                ×
              </button>
            )}
          </div>
        ))}
      </div>
      {overflow && (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              className="browser-icon-button"
              title="查看全部标签"
              aria-label="查看全部标签"
            >
              <BrowserIcon name="more" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={5}
              collisionPadding={8}
              className="browser-menu surface-tabs-overflow"
            >
              {tabs.map((tab) => (
                <DropdownMenu.Item
                  key={tab.id}
                  title={tab.tooltip}
                  className="browser-menu-item"
                  onSelect={tab.select}
                >
                  <TabIcon icon={tab.icon} />
                  <span>
                    {tab.title}
                    {tab.dirty ? '（未保存）' : ''}
                  </span>
                  {tab.id === activeId && <span aria-label="当前标签">✓</span>}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      )}
    </>
  )
}
