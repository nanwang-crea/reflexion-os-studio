import { useCallback, useState } from 'react'
import type {
  Message,
  ResourceLink,
  Run,
  ToolCall,
} from '@reflexion-os-studio/runtime-client'
import { MarkdownCore } from '../../../components/markdown/md-core'
import { ReasoningBlock } from '../message/ReasoningBlock'
import { ToolTrace } from '../message/ToolTrace'
import type { RunDisplayPolicy } from '../../../hooks/ui/runDisplayMode'
import { RunActivityStatus } from './RunActivityStatus'
import { completedActivityTitle } from './activity-title'

export interface ProcessItem {
  message: Message
  toolCalls: ToolCall[]
}

interface ProcessGroupProps {
  segment: { message: Message; toolCalls: ToolCall[] }[]
  /** 该组在整轮中的序号，用于区分同一轮内多个组的折叠状态。 */
  groupIndex: number
  policy: RunDisplayPolicy
  runActive: boolean
  runStatus?: Run['status']
  durationMs: number | null
  streaming: Record<string, string>
  streamingReasoning: Record<string, string>
  reasoningOnlyMessageIds?: Set<string>
  onResourceClick?: (link: ResourceLink) => void
  onToggleMode?: () => void
  /** 该组是否为"当前活跃"的那一组（实时活动行挂在这里）。 */
  live?: boolean
}

/**
 * 一组过程行（参考 DSH ChatGroupSeat）：组标题负责折叠，正文按段展开。
 * 同一轮里可以有多个组，之间由正文分隔。
 */
export function ProcessGroup(props: ProcessGroupProps): React.JSX.Element {
  const [override, setOverride] = useState<boolean | null>(null)
  // 只有同时满足"可分组 + 折叠已完成轮次"才渲染组标题；verbose 档
  // （foldCompletedTurns=false）应保持平铺。
  const grouped =
    props.policy.stepGrouping !== 'none' && props.policy.foldCompletedTurns
  // collapsed：默认收起；history：最近一组跟随运行状态；none：始终平铺。
  const followLatest =
    props.policy.stepGrouping === 'history' &&
    props.runActive &&
    props.live === true
  const open = override ?? (!grouped || followLatest)
  const calls = props.segment.flatMap((item) => item.toolCalls)
  const hasReasoning = props.segment.some(
    (item) => (item.message.reasoning ?? '') !== '',
  )
  // 终态优先：取消/中断/失败要说清楚没跑完，不能被动作摘要盖住。
  const terminal =
    props.runStatus === 'failed'
      ? '运行失败'
      : props.runStatus === 'cancelled'
        ? '已取消'
        : props.runStatus === 'interrupted'
          ? '已中断'
          : null
  const title = terminal ?? completedActivityTitle(calls, hasReasoning)
  const toggle = useCallback(() => setOverride(!open), [open])

  return (
    <div
      className={`run-process-group${props.live ? ' live' : ''}`}
      data-group-index={props.groupIndex}
    >
      {grouped && (
        <RunActivityStatus
          active={props.runActive && props.live === true}
          status={props.runStatus}
          activity={undefined}
          calls={calls}
          delegations={[]}
          durationMs={props.durationMs}
          hasProcess={true}
          collapsible={true}
          open={open}
          onToggle={toggle}
          label={title === '' ? '已完成分析' : title}
          mode={props.policy.mode}
          onToggleMode={props.onToggleMode}
        />
      )}
      {open && (
        <div className="run-process-body">
          {props.segment.map((item) => {
            const reasoningOnly =
              props.reasoningOnlyMessageIds?.has(item.message.id) === true
            const text = reasoningOnly
              ? ''
              : (props.streaming[item.message.id] ?? item.message.content)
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
                {text !== '' && (
                  <div className="run-process-text">
                    <MarkdownCore
                      text={text}
                      onResourceClick={props.onResourceClick}
                    />
                  </div>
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
