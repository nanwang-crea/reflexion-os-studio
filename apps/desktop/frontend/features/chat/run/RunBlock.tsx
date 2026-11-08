import { RunPerformanceDetails } from './RunPerformanceDetails'
import { RunActivityStatus } from './RunActivityStatus'
import { useMemo } from 'react'
import type {
  Delegation,
  ResourceLink,
  Usage,
  RunPerformance,
  Run,
} from '@reflexion-os-studio/runtime-client'
import type { RunActivity } from '../../../hooks/session/useRunActivity'
import { MarkdownCore } from '../../../components/markdown/md-core'
import { AssistantMessage } from '../message/AssistantMessage'
import { ReasoningBlock } from '../message/ReasoningBlock'
import { RunProcess, type ProcessItem } from './RunProcess'
import { ProcessGroup } from './ProcessGroup'
import { splitProcessSegments } from './process-segments'
import { toolLabel } from '../tools/labels'
import { summarizeToolArgs } from '../tools/summaries'
import { RunRunningStatus } from './RunClock'
import {
  cycleRunDisplayMode,
  useRunDisplayPolicy,
} from '../../../hooks/ui/runDisplayMode'
import { ChangedFiles, aggregateChangedFiles } from './ChangedFiles'
import { DelegationList, type DelegationAttention } from './DelegationList'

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
  const changedFiles = useMemo(
    () => aggregateChangedFiles(props.processItems, props.finalItem),
    [props.processItems, props.finalItem],
  )

  // 进入作答阶段后默认收起过程正文：否则长过程会把正在流式的最终回答
  // 推出视口，看起来像“回答完才出现”。用户手动展开仍优先。
  const answering = props.runActivity?.phase === 'answering'
  const calls = useMemo(
    () => [
      ...props.processItems.flatMap((item) => item.toolCalls),
      ...(props.finalItem?.toolCalls ?? []),
    ],
    [props.processItems, props.finalItem],
  )
  const processItems = useMemo(() => {
    if (props.finalItem === null) return props.processItems
    const reasoning =
      props.streamingReasoning?.[props.finalItem.message.id] ??
      props.finalItem.message.reasoning
    // 把最终消息的思考并入过程时间线时，必须同时清掉它的流式正文缓存，
    // 否则 RunProcess 会用 streaming[id] 覆盖空 content，导致同一段正文
    // 在过程区和最终回答各出现一次。
    return reasoning !== ''
      ? [
          ...props.processItems,
          {
            ...props.finalItem,
            message: { ...props.finalItem.message, content: '' },
          },
        ]
      : props.processItems
  }, [props.finalItem, props.processItems, props.streamingReasoning])
  // 追加进时间线展示思考的 finalItem 副本：即便流式缓存里还残留完整正文
  // （message.completed 占位、刷新落地前），时间线也只渲染该消息的思考、
  // 不再渲染正文，避免与下方最终回复同时显示“两条一样的消息”。
  const reasoningOnlyIds = useMemo(() => {
    if (props.finalItem === null) return undefined
    const reasoning =
      props.streamingReasoning?.[props.finalItem.message.id] ??
      props.finalItem.message.reasoning
    return reasoning !== '' ? new Set([props.finalItem.message.id]) : undefined
  }, [props.finalItem, props.streamingReasoning])
  const segments = useMemo(
    () =>
      splitProcessSegments(processItems, {
        reasoningOnlyIds: reasoningOnlyIds,
      }),
    [processItems, reasoningOnlyIds],
  )
  const hasProcess = processItems.length > 0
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
  // DSH 的分组规则：
  // - collapsed：组默认关闭；用户可展开。
  // - history：最近一轮（运行中或刚结束）保持平铺展开，历史轮次折叠。
  // - none：全部平铺展开。
  // 平铺时我们额外在作答阶段默认收起：整轮聚合布局下长过程会把正在流式的
  // 最终回答推出视口。用户显式开合始终优先。
  // 分组档位由各组的标题控制开合（见 ProcessGroup）；平铺档位无标题可点，
  // 只在作答阶段自动收起，避免长过程把正在流式的回答推出视口。
  const open = grouped ? false : !answering
  const showProcessBody = !grouped && open
  // 标准视图：活动行实时显示“正在分析请求 · <思考最近段落>”，
  // 详细视图保持原有的逐条过程时间线。
  const runningCall = calls.find((call) => call.status === 'running')
  // 标准视图的活动详情（参考 DSH runningDetail）：正在跑工具时显示工具摘要，
  // 否则显示思考的最近段落——这就是截图里“正在分析请求 · 第二段…”的那一段。
  const toolDetail =
    runningCall === undefined
      ? ''
      : [toolLabel(runningCall), summarizeToolArgs(runningCall)]
          .filter((part) => part !== '')
          .join(' · ')
  // 详情只在“思考/工具”阶段显示：作答阶段的正文自己会流式出现，
  // 完成后的状态行变成“已完成，用时 X”，都不应残留最后一段思考。
  // DSH 的 liveProcessDetail 是"组标题里的当前动作摘要"：只在过程正文
  // 折叠时才需要；正文展开时其中已含同样的思考/工具行，再显示一次就重复。
  const showLiveDetail =
    policy.liveProcessDetail &&
    props.runActive &&
    !showProcessBody &&
    props.runActivity?.phase !== 'answering'
  const detail = showLiveDetail
    ? toolDetail !== ''
      ? toolDetail
      : latestReasoningDetail(
          [
            ...processItems,
            ...(props.finalItem !== null ? [props.finalItem] : []),
          ],
          props.streamingReasoning,
        )
    : ''
  // 用于“思考”行的完整思考文本：取最后一条带 reasoning 的消息（运行中优先流式）。
  const reasoningText = (() => {
    if (!policy.settledReasoningPreview) return ''
    const items = [
      ...processItems,
      ...(props.finalItem !== null ? [props.finalItem] : []),
    ]
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const id = items[index].message.id
      const streamed = props.streamingReasoning?.[id]
      const text = streamed ?? items[index].message.reasoning ?? ''
      if (text === '') continue
      return text
    }
    return ''
  })()
  // 分组档位下各组自带折叠态；折叠标题可见时不再补 settled 预览行，
  // 因为标题本身已经概括了"做了什么"。
  const groupedOpen = false
  const runStartedMs =
    props.runStartedAt !== null && props.runStartedAt !== undefined
      ? Date.parse(props.runStartedAt)
      : Number.NaN
  const startedAtMs = Number.isNaN(runStartedMs) ? null : runStartedMs

  return (
    <div className="run-block">
      {(hasProcess || props.runActive) && (
        <div
          className={`run-process${
            policy.liveProcessDetail && props.runActive ? ' standard-live' : ''
          }`}
        >
          {grouped ? (
            // 分组档位：每组一个可折叠标题（DSH stepGrouping）。
            segments.map((segment, index) =>
              segment.kind === 'text' ? (
                // 组外的过程正文：始终可见，不被折叠吞掉。
                <div className="run-process-text" key={segment.key}>
                  <MarkdownCore
                    text={segment.items[0].message.content}
                    onResourceClick={props.onResourceClick}
                  />
                </div>
              ) : (
                <ProcessGroup
                  key={segment.key}
                  groupIndex={index}
                  segment={segment.items}
                  policy={policy}
                  runActive={props.runActive}
                  runStatus={props.runStatus}
                  durationMs={props.runDurationMs}
                  streaming={props.streaming ?? {}}
                  streamingReasoning={props.streamingReasoning ?? {}}
                  reasoningOnlyMessageIds={reasoningOnlyIds}
                  onResourceClick={props.onResourceClick}
                  onToggleMode={cycleRunDisplayMode}
                  live={segment.last}
                />
              ),
            )
          ) : (
            <>
              <RunActivityStatus
                active={props.runActive}
                status={props.runStatus}
                activity={props.runActivity}
                calls={calls}
                delegations={props.delegations}
                attention={props.delegationAttention}
                durationMs={props.runDurationMs}
                hasProcess={hasProcess}
                collapsible={false}
                open
                onToggle={() => undefined}
                detail={detail === '' ? undefined : detail}
                mode={displayMode}
                onToggleMode={cycleRunDisplayMode}
              />
              {open && hasProcess && (
                <div className="run-process-body">
                  <RunProcess
                    items={processItems}
                    streaming={props.streaming ?? {}}
                    streamingReasoning={props.streamingReasoning ?? {}}
                    runActive={props.runActive}
                    reasoningOnlyMessageIds={reasoningOnlyIds}
                    onResourceClick={props.onResourceClick}
                  />
                </div>
              )}
            </>
          )}
          {policy.settledReasoningPreview &&
            !props.runActive &&
            !(grouped ? groupedOpen : open) &&
            reasoningText !== '' && (
              <ReasoningBlock compact text={reasoningText} active={false} />
            )}
          {props.runActive && (
            <div className="run-status-row run-clock-row">
              <RunRunningStatus startedAtMs={startedAtMs} />
            </div>
          )}
        </div>
      )}
      <DelegationList
        items={props.delegations}
        runActive={props.runActive}
        attentionByAgentId={props.delegationAttention}
      />
      {props.finalItem && (
        <AssistantMessage
          message={props.finalItem.message}
          toolCalls={props.finalItem.toolCalls}
          hideReasoning={
            // 仅当该思考已在上方过程区可见（正文展开且时间线渲染了它）时隐藏，
            // 否则折叠态会让思考彻底消失。
            showProcessBody || policy.settledReasoningPreview
          }
          hideActivity={true}
          runActive={props.runActive}
          runActivity={props.runActivity}
          // 消息一旦落终态，正文以 canonical content 为准：流式缓存里可能
          // 残留同内容占位，会让正文与复制按钮各多算一次。
          streamingText={
            props.finalItem.message.status === 'completed'
              ? undefined
              : props.streaming?.[props.finalItem.message.id]
          }
          streamingReasoning={
            props.streamingReasoning?.[props.finalItem.message.id]
          }
          runDurationMs={props.runDurationMs}
          runUsage={props.runUsage}
          failureDetail={hasFailureCard ? null : props.failureDetail}
          canRetry={props.canRetry}
          onRetry={props.onRetry}
          onResourceClick={props.onResourceClick}
        />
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

/**
 * 标准视图活动详情（参考 DSH liveReasoningDetail）：取最后一条仍在流式的
 * 思考，按其最后一个非空段落压平后前截断；这就是截图里“·”之后实时推进
 * 的那段文字。
 */
function latestReasoningDetail(
  items: ProcessItem[],
  streamingReasoning: Record<string, string> | undefined,
): string {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const message = items[index].message
    const text = streamingReasoning?.[message.id] ?? message.reasoning ?? ''
    if (text === '') continue
    const paragraphs = text.split(/\r?\n[\t ]*\r?\n/)
    for (let p = paragraphs.length - 1; p >= 0; p -= 1) {
      const detail = paragraphs[p]
        .replaceAll('**', '')
        .replace(/\s+/g, ' ')
        .trim()
      if (detail !== '') return truncateLiveDetail(detail)
    }
  }
  return ''
}

const LIVE_DETAIL_MAX = 120

function truncateLiveDetail(text: string): string {
  return text.length > LIVE_DETAIL_MAX
    ? `${text.slice(0, LIVE_DETAIL_MAX)}…`
    : text
}
