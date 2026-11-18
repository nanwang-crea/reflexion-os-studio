import { useCallback, useState } from 'react'
import type { Run } from '@reflexion-os-studio/runtime-client'
import type { RunActivity } from '../../../hooks/session/useRunActivity'
import { runningToolDetail, settledReasoningText } from './run-live-detail'
import type { ProcessItem } from './RunProcess'
import { ReasoningBlock } from '../message/ReasoningBlock'
import { ToolTrace } from '../message/ToolTrace'
import type { RunDisplayPolicy } from '../../../hooks/ui/runDisplayMode'
import { RunActivityStatus } from './RunActivityStatus'
import { completedActivityTitle } from './activity-title'

interface ProcessGroupProps {
  segment: ProcessItem[]
  hasReasoning: boolean
  /** 该组在整轮中的序号，用于区分同一轮内多个组的折叠状态。 */
  groupIndex: number
  policy: RunDisplayPolicy
  runActive: boolean
  activity?: RunActivity
  runStatus?: Run['status']
  streamingReasoning: Record<string, string>
  onToggleMode?: () => void
  /** 该组是否为"当前活跃"的那一组（实时活动行挂在这里）。 */
  live?: boolean
}

/**
 * 一组过程行（参考 DSH ChatGroupSeat）：组标题负责折叠，正文按段展开。
 * 同一轮里可以有多个组，之间由正文分隔。
 */
export function ProcessGroup(props: ProcessGroupProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const calls = props.segment.flatMap((item) => item.toolCalls)
  const title =
    completedActivityTitle(calls, props.hasReasoning) ||
    (calls.length > 0 ? '工具调用' : '思考')
  const active = props.runActive && props.live === true
  const detail =
    props.policy.liveProcessDetail &&
    active &&
    !open &&
    props.activity?.phase !== 'answering'
      ? runningToolDetail(calls)
      : ''
  const reasoningPreview =
    !open && props.hasReasoning && props.policy.settledReasoningPreview
      ? settledReasoningText({
          items: props.segment,
          streamingReasoning: props.streamingReasoning,
        })
      : ''
  const toggle = useCallback(() => setOpen((value) => !value), [])

  return (
    <div
      className={`run-process-group${props.live ? ' live' : ''}`}
      data-group-index={props.groupIndex}
    >
      <RunActivityStatus
        active={active}
        status={active ? props.runStatus : undefined}
        activity={active ? props.activity : undefined}
        calls={calls}
        delegations={[]}
        durationMs={null}
        hasProcess={true}
        collapsible={true}
        open={open}
        onToggle={toggle}
        label={active ? undefined : title}
        detail={detail}
        mode={props.policy.mode}
        onToggleMode={props.onToggleMode}
      />
      {reasoningPreview !== '' && (
        <div className="run-group-reasoning">
          <ReasoningBlock text={reasoningPreview} active={active} compact />
        </div>
      )}
      {open && (
        <div className="run-process-body">
          {props.segment.map((item) => {
            const reasoning =
              props.streamingReasoning[item.message.id] ??
              item.message.reasoning
            const thinking =
              props.runActive &&
              props.streamingReasoning[item.message.id] !== undefined
            return (
              <div className="run-process-part" key={item.message.id}>
                {reasoning !== '' && (
                  <ReasoningBlock text={reasoning} active={thinking} />
                )}
                <ToolTrace calls={item.toolCalls} runActive={props.runActive} />
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
