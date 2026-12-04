import { useRef } from 'react'
import type {
  BrowserAction,
  BrowserSnapshot,
} from '@reflexion-os-studio/runtime-client'
import { BrowserIcon } from './BrowserIcon'

export interface SurfaceTab {
  id: string
  title: string
  icon: 'terminal' | 'folder' | 'chat' | 'settings'
  select: () => void
  close: () => void
}

export function BrowserTabs({
  state,
  control,
  browserActive = true,
  toolTabs = [],
  activeTool,
  onSelectBrowser,
}: {
  state: BrowserSnapshot | null
  control: (action: BrowserAction) => Promise<void>
  browserActive?: boolean
  toolTabs?: SurfaceTab[]
  activeTool?: string | null
  onSelectBrowser?: () => void
}) {
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  const browserTabs = state?.tabs ?? []
  const tabs: (Omit<SurfaceTab, 'icon' | 'close'> & {
    icon: SurfaceTab['icon'] | 'globe'
    active: boolean
    close?: () => void
  })[] = [
    ...toolTabs.map((tab) => ({
      ...tab,
      active: !browserActive && activeTool === tab.id,
    })),
    ...browserTabs.map((tab) => ({
      id: `browser-${tab.id}`,
      title: tab.title === 'about:blank' ? '新标签页' : tab.title,
      icon: 'globe' as const,
      active: browserActive && tab.id === state?.activeTabId,
      select: () => {
        onSelectBrowser?.()
        void control({ kind: 'selecttab', tabId: tab.id })
      },
      close: () => void control({ kind: 'closetab', tabId: tab.id }),
    })),
  ]
  if (!browserTabs.length && onSelectBrowser)
    tabs.push({
      id: 'browser-start',
      title: '新标签页',
      icon: 'globe',
      active: browserActive,
      select: onSelectBrowser,
    })
  const focusedId = tabs.find((tab) => tab.active)?.id ?? tabs[0]?.id
  return (
    <>
      <div className="browser-tabs" role="tablist" aria-label="右侧标签页">
        {tabs.map((tab, index) => (
          <div
            className={`browser-current-tab${tab.active ? ' active' : ''}`}
            key={tab.id}
          >
            <button
              type="button"
              ref={(button) => {
                if (button) buttons.current.set(tab.id, button)
                else buttons.current.delete(tab.id)
              }}
              tabIndex={tab.id === focusedId ? 0 : -1}
              onKeyDown={(event) => {
                if (
                  !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(
                    event.key,
                  )
                )
                  return
                event.preventDefault()
                const next =
                  tabs[
                    event.key === 'Home'
                      ? 0
                      : event.key === 'End'
                        ? tabs.length - 1
                        : (index +
                            (event.key === 'ArrowRight' ? 1 : -1) +
                            tabs.length) %
                          tabs.length
                  ]
                next?.select()
                if (next) buttons.current.get(next.id)?.focus()
              }}
              role="tab"
              aria-selected={tab.active}
              className="browser-tab-select"
              title={tab.title}
              onClick={(event) => {
                event.currentTarget.focus()
                tab.select()
              }}
            >
              <BrowserIcon name={tab.icon} />
              <span>{tab.title}</span>
            </button>
            {tab.close && (
              <button
                type="button"
                className="browser-icon-button"
                title={`关闭 ${tab.title}`}
                aria-label={`关闭标签 ${tab.title}`}
                onClick={tab.close}
              >
                <BrowserIcon name="close" />
              </button>
            )}
          </div>
        ))}
      </div>
      <button
        type="button"
        className="browser-icon-button"
        title="新标签页"
        aria-label="新标签页"
        disabled={
          browserTabs.length >= 24 || (!state?.available && !onSelectBrowser)
        }
        onClick={() => {
          onSelectBrowser?.()
          if (state?.available) void control({ kind: 'newtab' })
        }}
      >
        +
      </button>
    </>
  )
}
