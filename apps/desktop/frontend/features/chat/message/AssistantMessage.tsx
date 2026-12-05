import { MessageVideo } from '../videos/MessageVideo'
import { MessageImage } from '../images/MessageImage'
import { memo, useMemo } from 'react'
import type {
  Message,
  ResourceLink,
  ToolCall,
  Usage,
} from '@reflexion-os-studio/runtime-client'

/** 新协议字段为 label/link；旧历史数据仍可能使用 resource_link。 */
type ResourcePart =
  | { type: 'resource_link'; label: string; link: ResourceLink }
  | { type: 'resource_link'; resource_link: ResourceLink }

type MessagePart = { type: 'text'; text: string } | ResourcePart

function resourceFromPart(part: ResourcePart): ResourceLink {
  return 'link' in part ? part.link : part.resource_link
}
import { messageResourceUri } from './resource-links'
import { CopyButton } from '../../../components/CopyButton'
import { AlertIcon } from '../../../ui/icons'
import { MarkdownCore } from '../../../components/markdown/md-core'
import { ReasoningBlock } from './ReasoningBlock'
import { ToolTrace } from './ToolTrace'
import type { RunActivity } from '../../../hooks/session/useRunActivity'
import { formatRetryLabel, useRetryCountdown } from '../run/useRetryCountdown'

const MESSAGE_STATUS_LABELS: Record<string, string> = {
  interrupted: '已中断',
  failed: '回复失败',
}

interface AssistantMessageProps {
  message: Message
  /** 该消息发起的工具调用；纯工具轮次只有轨迹卡没有正文。 */
  toolCalls: ToolCall[]
  /** 会话内是否有进行中的 Run；配合流式缓存区分等待/思考/作答阶段。 */
  runActive: boolean
  /** Run 级事件驱动活动阶段；undefined 表示 Run 已结束或暂无活动。 */
  runActivity?: RunActivity
  /** reasoning 已在 Run 过程时间线中展示时隐藏，最终消息只保留正文。 */
  hideReasoning?: boolean
  /** Run 主状态行承载等待与重试提示；仅作答阶段保留正文光标。 */
  hideActivity?: boolean
  /** 该消息的流式正文增量缓存；undefined 表示不在本次流式窗口内。 */
  streamingText: string | undefined
  /** 该消息的流式思考增量缓存。 */
  streamingReasoning: string | undefined
  /** 该消息所属 Run 的耗时；未结束或数据缺失时为 null。 */
  runDurationMs: number | null
  /** 该消息所属 Run 的 token 用量（各模型轮合计）；无数据时为 null。 */
  runUsage: Usage | null
  /** 该 Run 的失败事件详情；失败但无记录时为 undefined。 */
  failureDetail?: string | null
  /** 该消息属于最近一个可重试的失败 Run 时展示重试入口。 */
  canRetry: boolean
  onRetry: () => void
  /** 资源引用（工作区文件/资产/外链）点击后按类型分发。 */
  onResourceClick?: (link: ResourceLink) => void
}

function formatSeconds(ms: number): string {
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  return `${minutes} 分 ${seconds % 60} 秒`
}

/**
 * 助手消息：思考、工具轨迹、正文与状态/操作。
 * 阶段推导：等待（无任何增量）→ 思考中 → 作答（流式光标）→ 完成。
 */
function AssistantMessageView(props: AssistantMessageProps): React.JSX.Element {
  const contentText = props.streamingText ?? props.message.content
  // 历史消息可能没有 parts（旧库行、合成夹具），统一按空数组处理，
  // 避免可选字段缺失把整条回复渲染成一次异常。
  const parts = useMemo(() => props.message.parts ?? [], [props.message.parts])
  // Runtime 可能返回新协议 { label, link }，历史消息仍兼容 { resource_link }。
  const structuredParts = useMemo<MessagePart[]>(
    () =>
      props.streamingText === undefined
        ? parts.filter(
            (part) => part.type === 'text' || part.type === 'resource_link',
          )
        : [],
    [parts, props.streamingText],
  )
  const structuredText = useMemo(
    () =>
      structuredParts
        .map((part) => {
          if (part.type === 'text') return part.text
          const link = resourceFromPart(part)
          const label = 'label' in part ? part.label : link.uri
          const uri = messageResourceUri(link, label, props.message.content)
          return `[${label}](${uri})`
        })
        .join(''),
    [structuredParts, props.message.content],
  )
  const replyText = structuredParts.length > 0 ? structuredText : contentText
  const hasReplyText = replyText.trim() !== ''
  const reasoningText = props.streamingReasoning ?? props.message.reasoning
  // Run 统一展示阶段状态时，正文光标只在当前作答阶段出现。
  const answerStreaming =
    props.runActive &&
    props.streamingText !== undefined &&
    (!props.hideActivity || props.runActivity?.phase === 'answering')
  // Run 级阶段由事件驱动（runActivity），不再靠内容有无猜测阶段。
  // 连接 Provider 后首个增量到达前的空窗：用呼吸点告知“没有卡住”；
  // Provider 重试期间改由本组件的内联重试状态行表达，避免双状态指示。
  const waiting =
    !props.hideActivity &&
    props.runActive &&
    props.runActivity?.retry === undefined &&
    contentText === '' &&
    reasoningText === '' &&
    props.streamingText === undefined &&
    props.streamingReasoning === undefined

  const statusLabel = MESSAGE_STATUS_LABELS[props.message.status]
  // 失败/中断已经被 Run 状态行或失败事件卡说过一次：消息行只在确实
  // 需要带重试入口、或还有独立错误详情时才出现，避免同一事实说三遍。
  const showStatusRow =
    props.canRetry ||
    (statusLabel !== undefined &&
      props.failureDetail !== null &&
      props.failureDetail !== undefined)
  // 有重试入口但没有额外详情时，不再重复“回复失败”这句标签。
  const showStatusText = props.canRetry
    ? (props.failureDetail ?? '') !== ''
    : true

  // 活重试的内联状态行：随流断点显示（message.reset 清空正文后落在正文位置），
  // 恢复后 delta 事件覆盖 runActivity.retry 随之自动消失。
  // 独立消息在此计时；RunBlock 内由主状态行统一计时，避免双心跳。
  const retry =
    props.runActive && !props.hideActivity
      ? props.runActivity?.retry
      : undefined
  const retryCountdown = useRetryCountdown(retry)
  const retryLabel = formatRetryLabel(retry, retryCountdown)

  return (
    <div className="msg-assistant">
      <div className="message-images">
        {parts
          .filter((part) => part.type === 'image')
          .map((part) => (
            <MessageImage key={part.assetId} assetId={part.assetId} />
          ))}
      </div>
      <div className="assistant-main">
        {parts
          .filter((part) => part.type === 'video')
          .map((part) => (
            <MessageVideo key={part.assetId} assetId={part.assetId} />
          ))}
        {reasoningText !== '' && !props.hideReasoning && (
          <ReasoningBlock
            text={reasoningText}
            active={props.runActive && props.streamingReasoning !== undefined}
          />
        )}
        <ToolTrace calls={props.toolCalls} runActive={props.runActive} />
        {waiting && (
          <div className="typing-dots" role="status" aria-label="正在思考">
            <span />
            <span />
            <span />
          </div>
        )}
        {hasReplyText && (
          <div className="assistant-content">
            <MarkdownCore
              text={replyText}
              caret={answerStreaming}
              onResourceClick={props.onResourceClick}
            />
          </div>
        )}
        {retryLabel !== null && props.runActive && (
          <div className="assistant-retrying shimmer" role="status">
            {retryLabel}
          </div>
        )}
        {showStatusRow && (
          <div className="assistant-error">
            <span className="assistant-error-icon" aria-hidden="true">
              <AlertIcon size={15} />
            </span>
            {showStatusText && (
              <span className="assistant-error-text">
                {props.message.status !== 'interrupted' && props.failureDetail
                  ? props.failureDetail
                  : statusLabel}
              </span>
            )}
            {props.canRetry && (
              <button
                type="button"
                className="assistant-retry"
                onClick={() => void props.onRetry()}
              >
                重试
              </button>
            )}
          </div>
        )}
        {props.message.status === 'completed' &&
          hasReplyText &&
          props.runUsage !== null && (
            <div className="assistant-usage">
              {props.runUsage.promptTokens} 输入 ·{' '}
              {props.runUsage.completionTokens} 输出 tokens
              {props.runDurationMs !== null &&
                ` · ${formatSeconds(props.runDurationMs)}`}
            </div>
          )}
      </div>
      {hasReplyText && (
        <div className="assistant-actions">
          <CopyButton text={replyText} />
        </div>
      )}
    </div>
  )
}

export const AssistantMessage = memo(AssistantMessageView)
