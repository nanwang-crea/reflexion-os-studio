import type {
  Delegation,
  Run,
  ToolCall,
} from '@reflexion-os-studio/runtime-client'
import type { RunActivity } from '../../../hooks/session/useRunActivity'
import type { DelegationAttention } from './DelegationList'
import {
  ChevronIcon,
  FileIcon,
  SearchIcon,
  TerminalIcon,
  ThinkIcon,
} from '../../../ui/icons'
import {
  runDisplayModeLabel,
  type RunDisplayMode,
} from '../../../hooks/ui/runDisplayMode'
import { formatDurationLabel, runStatusLabel } from './run-status'
import { activityKind } from './activity-title'
import { formatRetryLabel, useRetryCountdown } from './useRetryCountdown'

export function RunActivityStatus(props: {
  active: boolean
  status?: Run['status']
  activity?: RunActivity
  calls: ToolCall[]
  delegations: Delegation[]
  attention?: ReadonlyMap<string, DelegationAttention>
  durationMs: number | null
  hasProcess: boolean
  /** 是否允许展开过程正文（紧凑视图下只展示状态行）。 */
  collapsible?: boolean
  open: boolean
  onToggle: () => void
  /** 覆盖状态文案（分组标题用动作摘要，而不是运行态标签）。 */
  label?: string
  /** 紧凑视图：追加当前活动详情（工具摘要/思考尾句）。 */
  detail?: string
  mode?: RunDisplayMode
  onToggleMode?: () => void
}): React.JSX.Element | null {
  const retry = props.active ? props.activity?.retry : undefined
  const countdown = useRetryCountdown(retry)
  const label =
    props.label ??
    runStatusLabel({
      ...props,
      retryLabel: formatRetryLabel(retry, countdown),
    })
  // 完成态：标题是"做了什么"，用时单独一段（DSH 的 TurnProcessNodeView 口径）。
  const durationText =
    !props.active &&
    props.status !== 'failed' &&
    props.status !== 'cancelled' &&
    props.status !== 'interrupted' &&
    props.durationMs !== null
      ? `用时 ${formatDurationLabel(props.durationMs)}`
      : null
  const completed = props.calls.filter(
    (call) => call.status === 'completed' && call.errorCode === null,
  ).length
  if (!props.active && !props.hasProcess) return null
  // 计数只在运行中给进度感；完成后标题已概括"做了什么"，再列数字是重复。
  const showCompletedCount = completed > 0 && props.active === true
  const relevantCall =
    props.calls.find((call) => call.status === 'running') ?? props.calls[0]
  const kind = relevantCall ? activityKind(relevantCall.toolName) : 'thinking'
  const Icon =
    kind === 'search' || kind === 'webFetch'
      ? SearchIcon
      : kind === 'commands'
        ? TerminalIcon
        : kind === 'read' || kind === 'write' || kind === 'edit'
          ? FileIcon
          : ThinkIcon
  const content = (
    <>
      <span className="run-process-heading">
        <Icon size={14} />
        <span className="run-process-label" role="status">
          <span
            className={
              props.activity?.phase === 'compacting'
                ? 'run-process-label shimmer'
                : props.active
                  ? 'run-process-label shimmer-text'
                  : undefined
            }
          >
            {label}
          </span>
        </span>
        {durationText !== null && (
          <span className="run-process-duration">{durationText}</span>
        )}
        {showCompletedCount && (
          <span className="run-process-count">
            已完成 {completed} 项工具调用
          </span>
        )}
        {props.collapsible && (
          <span className={`run-process-chevron${props.open ? ' open' : ''}`}>
            <ChevronIcon />
          </span>
        )}
      </span>
      {props.detail && (
        <span className="run-process-detail" title={props.detail}>
          {props.detail}
        </span>
      )}
    </>
  )
  return (
    <div className={`run-activity-status${props.active ? ' active' : ''}`}>
      <div className="run-status-row">
        {props.collapsible ? (
          <button
            type="button"
            className="run-process-toggle"
            aria-expanded={props.open}
            onClick={props.onToggle}
          >
            {content}
          </button>
        ) : (
          <div className="run-process-toggle">{content}</div>
        )}
        {props.onToggleMode !== undefined && (
          <RunModeToggle
            mode={props.mode ?? 'detailed'}
            onToggle={props.onToggleMode}
          />
        )}
      </div>
    </div>
  )
}

/**
 * 工作步骤显示切换：四档循环（极简 → 标准 → 详细 → 完整）。
 * 与 DSH 的 TranscriptViewMode 同义，只是收敛成一个循环按钮。
 */
export function RunModeToggle(props: {
  mode: RunDisplayMode
  onToggle: () => void
}): React.JSX.Element {
  const label = runDisplayModeLabel(props.mode)
  return (
    <button
      type="button"
      className="run-mode-toggle"
      title={`工作步骤：${label}（点击切换到下一档）`}
      aria-label={`切换工作步骤显示（当前${label}）`}
      onClick={props.onToggle}
    >
      {label}
    </button>
  )
}
