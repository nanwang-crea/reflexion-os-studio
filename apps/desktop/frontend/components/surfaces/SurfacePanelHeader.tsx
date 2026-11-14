import './surface-panel-tabs.css'

/** Navigation and window controls for the active right-hand surface. */
export function SurfacePanelHeader(props: {
  title: string
  expanded: boolean
  onBack: () => void
  onToggleExpanded: () => void
  onCollapse: () => void
}): React.JSX.Element {
  return (
    <nav
      className="right-surface-tabs"
      aria-label="右侧面板"
      data-tauri-drag-region
    >
      <button
        type="button"
        className="right-surface-action"
        onClick={props.onBack}
        aria-label="返回浏览器"
        title="返回浏览器"
      >
        ←
      </button>
      <span>{props.title}</span>
      <button
        type="button"
        className="right-surface-action right-surface-expand"
        title={props.expanded ? '还原分栏' : '放大右侧面板'}
        aria-label={props.expanded ? '还原分栏' : '放大右侧面板'}
        aria-pressed={props.expanded}
        onClick={props.onToggleExpanded}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path
            d={
              props.expanded
                ? 'M9 3v6H3m18 0h-6V3M3 15h6v6m6 0v-6h6'
                : 'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5'
            }
          />
        </svg>
      </button>
      <button
        type="button"
        className="right-surface-action"
        title="收起右侧面板"
        aria-label="收起右侧面板"
        onClick={props.onCollapse}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M15 4v16m-6-11 3 3-3 3" />
        </svg>
      </button>
    </nav>
  )
}
