import { useRef, type ComponentProps, type Ref } from 'react'
import { BrowserIcon } from '../browser/BrowserIcon'
import { SurfaceTabs } from './SurfaceTabs'

export function SurfaceHeader({
  expanded,
  onToggleExpanded,
  onCollapse,
  onNewPage,
  newPageDisabled,
  fileActionsRef,
  externalActionRef,
  ...tabs
}: Omit<ComponentProps<typeof SurfaceTabs>, 'newPageRef'> & {
  expanded: boolean
  onToggleExpanded: () => void
  onCollapse: () => void
  onNewPage: () => void
  newPageDisabled: boolean
  fileActionsRef?: Ref<HTMLDivElement>
  externalActionRef?: Ref<HTMLDivElement>
}) {
  const newPageRef = useRef<HTMLButtonElement>(null)
  return (
    <nav
      aria-label="右侧面板"
      className="browser-tabstrip right-surface-browser-header"
      data-tauri-drag-region="deep"
    >
      <SurfaceTabs {...tabs} newPageRef={newPageRef} />
      <div className="browser-tabstrip-spacer" />
      <div className="surface-header-actions">
        <div className="surface-file-action" ref={fileActionsRef} />
        <button
          type="button"
          className="browser-icon-button"
          ref={newPageRef}
          title="新建网页标签"
          aria-label="新建网页标签"
          disabled={newPageDisabled}
          onClick={onNewPage}
        >
          +
        </button>
        <div className="surface-file-action" ref={externalActionRef} />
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
      </div>
    </nav>
  )
}
