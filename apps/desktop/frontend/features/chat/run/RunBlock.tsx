import { RunPerformanceDetails } from './RunPerformanceDetails'
import { RunActivityStatus, RunModeToggle } from './RunActivityStatus'
import { useCallback, useMemo, useState } from 'react'
import type {
  Delegation,
  ResourceLink,
  ToolCall,
  Usage,
  RunPerformance,
  Run,
} from '@reflexion-os-studio/runtime-client'
import type { RunActivity } from '../../../hooks/session/useRunActivity'
import { AssistantMessage } from '../message/AssistantMessage'
import { ReasoningBlock } from '../message/ReasoningBlock'
import { RunProcess, type ProcessItem } from './RunProcess'
import { ProcessGroup } from './ProcessGroup'
import { CompletedRunProcess } from './CompletedRunProcess'
import {
  hasReplyContent,
  replyStreamingText,
  splitProcessSegments,
} from './process-segments'
import { formatDurationLabel } from './run-status'
import { RunRunningStatus } from './RunClock'
import {
  liveActivityDetail,
  parseRunStartedAt,
  settledReasoningText,
} from './run-live-detail'
import {
  cycleRunDisplayMode,
  useRunDisplayPolicy,
} from '../../../hooks/ui/runDisplayMode'
import { ChangedFiles, aggregateChangedFiles } from './ChangedFiles'
import { DelegationList, type DelegationAttention } from './DelegationList'

const NO_TOOL_CALLS: ToolCall[] = []

interface RunBlockProps {
  processItems: ProcessItem[]
  finalItem: ProcessItem | null
  delegations: Delegation[]
  delegationAttention?: ReadonlyMap<string, DelegationAttention>
  runActive: boolean
  runActivity?: RunActivity
  streaming: Record<string, string>
  streamingReasoning: Record<string, string>
  runDurationMs: number | null
  runUsage: Usage | null
  runPerformance?: RunPerformance | null
  runStatus?: Run['status']
  /** Run 开始时间（ISO）：紧凑视图的“用时”从这一刻起算。 */
  runStartedAt?: string | null
  /** 该 Run 的失败事件（含错误码与完整错误信息）；无失败或无记录时为 null。 */
  failureDetail?: string | null
  /** 失败已由独立的 RunEventCard 展示；最终消息不再重复同一错误文本。 */
  hasFailureEvent?: boolean
  canRetry: boolean
  onRetry: () => void
  onResourceClick?: (link: ResourceLink) => void
  /** 点击已变更文件：有编辑前后快照时展示本次编辑 Diff。 */
  onOpenDiff?: (
    path: string,
    options: {
      source: 'chat'
      before?: string
      after?: string
      oldPath?: string
    },
  ) => void
  projectId: string
}

export function RunBlock(props: RunBlockProps): React.JSX.Element {
  // 全部消息都留在时间线里，变更文件直接按整轮聚合（不再额外补 finalItem）。
  const changedFiles = useMemo(
    () => aggregateChangedFiles(props.processItems, null),
    [props.processItems],
  )

  const calls = useMemo(
    () => props.processItems.flatMap((item) => item.toolCalls),
    [props.processItems],
  )
  const segments = useMemo(
    () =>
      splitProcessSegments(
        props.processItems,
        props.streaming,
        props.streamingReasoning,
      ),
    [props.processItems, props.streaming, props.streamingReasoning],
  )
  const hasProcess = segments.some((segment) => segment.kind === 'group')
  // 失败事件卡（RunEventCard）与最终消息的失败行展示同一条错误；
  // 有卡时不再让最终消息重复一遍完整错误文本。
  const hasFailureCard =
    (props.failureDetail ?? '') !== '' && props.hasFailureEvent === true
  const policy = useRunDisplayPolicy()
  const displayMode = policy.mode
  // 分组呈现：collapsed=全部折叠成标题，history=仅历史轮次折叠，
  // none=平铺不分组。运行中的轮次在 history/none 下保持展开。
  const foldable = policy.stepGrouping !== 'none'
  const grouped =
    foldable &&
    policy.foldCompletedTurns &&
    (policy.stepGrouping === 'collapsed' ||
      (policy.stepGrouping === 'history' && !props.runActive))
  const [open, setOpen] = useState(true)
  const toggleOpen = useCallback(() => setOpen((value) => !value), [])
  const showProcessBody = !grouped && open
  const detail = liveActivityDetail({
    policy,
    runActive: props.runActive,
    showProcessBody,
    phase: props.runActivity?.phase,
    calls,
    items: props.processItems,
    streamingReasoning: props.streamingReasoning,
  })
  const reasoningText =
    !grouped && !showProcessBody
      ? settledReasoningText({
          items: props.processItems,
          streamingReasoning: props.streamingReasoning,
        })
      : ''
  const startedAtMs = parseRunStartedAt(props.runStartedAt)
  const terminalLabel =
    props.runStatus === 'failed'
      ? '运行失败'
      : props.runStatus === 'cancelled'
        ? '已取消'
        : props.runStatus === 'interrupted'
          ? '已中断'
          : null
  const showGroupedSummary =
    grouped && hasProcess && !props.runActive && props.runDurationMs !== null

  // 收尾锚点：本轮最后一条消息。耗时/用量/失败/重试只挂在它身上，
  // 其余正文段不重复展示这些信息。
  const anchorId = props.finalItem?.message.id ?? null
  const anchorRendered =
    props.finalItem !== null &&
    hasReplyContent(props.finalItem.message, props.streaming)
  const renderReply = (item: ProcessItem): React.JSX.Element => {
    const isAnchor = item.message.id === anchorId
    return (
      <AssistantMessage
        message={item.message}
        // 工具轨迹由过程组渲染，正文段不重复。
        toolCalls={NO_TOOL_CALLS}
        // 思考也由过程组/折叠行承载，这里只负责正文。
        hideReasoning
        hideActivity
        runActive={props.runActive}
        runActivity={isAnchor ? props.runActivity : undefined}
        streamingText={replyStreamingText(item.message, props.streaming)}
        streamingReasoning={undefined}
        runDurationMs={isAnchor ? props.runDurationMs : null}
        runUsage={isAnchor ? props.runUsage : null}
        failureDetail={isAnchor && !hasFailureCard ? props.failureDetail : null}
        canRetry={isAnchor && props.canRetry}
        onRetry={props.onRetry}
        onResourceClick={props.onResourceClick}
      />
    )
  }

  return (
    <div className="run-block">
      {(props.processItems.length > 0 || props.runActive) && (
        <div className="run-process">
          {!props.runActive &&
          props.runStatus === 'completed' &&
          props.finalItem !== null &&
          anchorRendered ? (
            <CompletedRunProcess
              segments={segments}
              finalItem={props.finalItem}
              renderReply={renderReply}
              durationMs={props.runDurationMs}
              policy={policy}
              expanded={open}
              onToggle={toggleOpen}
            />
          ) : (
            <>
              {showGroupedSummary && (
                <div className="run-overview">
                  {props.runDurationMs !== null && (
                    <span>用时 {formatDurationLabel(props.runDurationMs)}</span>
                  )}
                  <RunModeToggle
                    mode={displayMode}
                    onToggle={cycleRunDisplayMode}
                  />
                </div>
              )}
              {(!grouped || !hasProcess) && (props.runActive || hasProcess) && (
                <RunActivityStatus
                  active={props.runActive}
                  status={props.runActive ? props.runStatus : undefined}
                  activity={props.runActivity}
                  calls={calls}
                  delegations={props.delegations}
                  attention={props.delegationAttention}
                  durationMs={props.runDurationMs}
                  hasProcess={hasProcess}
                  // 平铺档位的状态行就是过程正文的开合入口：收起后用户仍能点开
                  // 查看工具过程，而回复本身不受开合影响、始终留在原位。
                  collapsible={hasProcess}
                  open={open}
                  onToggle={toggleOpen}
                  detail={detail === '' ? undefined : detail}
                  mode={displayMode}
                  onToggleMode={cycleRunDisplayMode}
                />
              )}
              {segments.map((segment, index) =>
                segment.kind === 'text' ? (
                  // 回复恒在时间线原位（DSH 结构）：始终可见，不随过程折叠消失。
                  <div className="run-reply" key={segment.key}>
                    {renderReply(segment.items[0])}
                  </div>
                ) : grouped ? (
                  // 分组档位：每组一个可折叠标题（DSH stepGrouping）。
                  <ProcessGroup
                    key={segment.key}
                    groupIndex={index}
                    segment={segment.items}
                    hasReasoning={segment.hasReasoning}
                    policy={policy}
                    runActive={props.runActive}
                    activity={props.runActivity}
                    runStatus={props.runStatus}
                    streamingReasoning={props.streamingReasoning}
                    onToggleMode={
                      !showGroupedSummary && segment.last
                        ? cycleRunDisplayMode
                        : undefined
                    }
                    live={segment.last}
                  />
                ) : showProcessBody ? (
                  <div className="run-process-body" key={segment.key}>
                    <RunProcess
                      items={segment.items}
                      streamingReasoning={props.streamingReasoning}
                      runActive={props.runActive}
                    />
                  </div>
                ) : null,
              )}
              {reasoningText !== '' && (
                <ReasoningBlock
                  compact
                  text={reasoningText}
                  preview={props.runActive || policy.settledReasoningPreview}
                  active={props.runActive}
                />
              )}
              {props.runActive && (
                <div className="run-status-row run-clock-row">
                  <RunRunningStatus startedAtMs={startedAtMs} />
                </div>
              )}
            </>
          )}
        </div>
      )}
      <DelegationList
        items={props.delegations}
        runActive={props.runActive}
        attentionByAgentId={props.delegationAttention}
      />
      {/*
        收尾信息（耗时/用量/失败/重试）挂在锚点正文段上；锚点没有可见正文时
        （纯工具收尾轮）才在这里补一行，避免收尾入口丢失。
      */}
      {props.finalItem !== null &&
        !anchorRendered &&
        (props.canRetry || (!hasFailureCard && props.failureDetail)) &&
        renderReply(props.finalItem)}
      {!props.runActive && terminalLabel !== null && !props.hasFailureEvent && (
        <div className="run-outcome">
          <span className="run-process-label" role="status">
            {terminalLabel}
          </span>
        </div>
      )}
      {/* 失败/中断的 Run 不展示耗时明细与变更文件：成功语义的信息会
          干扰“这轮没跑完”的判断，性能面板里已有同样的数据。 */}
      {!props.runActive &&
        (props.runStatus === undefined || props.runStatus === 'completed') && (
          <RunPerformanceDetails metrics={props.runPerformance} />
        )}
      {(props.runStatus === undefined || props.runStatus === 'completed') && (
        <ChangedFiles
          files={changedFiles}
          projectId={props.projectId}
          onResourceClick={props.onResourceClick}
          onOpenDiff={props.onOpenDiff}
        />
      )}
    </div>
  )
}
