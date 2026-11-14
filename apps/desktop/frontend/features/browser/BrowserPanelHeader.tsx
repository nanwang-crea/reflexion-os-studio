import type { ComponentProps } from 'react'
import { BrowserTabs } from './BrowserTabs'
import { BrowserIcon } from './BrowserIcon'

export function BrowserPanelHeader({
  state,
  control,
  expanded,
  onToggleExpanded,
  onCollapse,
}: ComponentProps<typeof BrowserTabs> & {
  expanded: boolean
  onToggleExpanded: () => void
  onCollapse: () => void
}): React.JSX.Element {
  return (
    <header
      className="browser-tabstrip right-surface-browser-header"
      data-tauri-drag-region
    >
      <BrowserTabs state={state} control={control} />
      <div className="browser-tabstrip-spacer" />
      <button
        type="button"
        className="browser-icon-button"
        title={expanded ? '还原分栏' : '放大右侧面板'}
        aria-label={expanded ? '还原分栏' : '放大右侧面板'}
        onClick={onToggleExpanded}
      >
        <BrowserIcon name={expanded ? 'restore' : 'expand'} />
      </button>
      <button
        type="button"
        className="browser-icon-button"
        title="收起右侧面板"
        aria-label="收起右侧面板"
        onClick={onCollapse}
      >
        <BrowserIcon name="panel" />
      </button>
    </header>
  )
}
