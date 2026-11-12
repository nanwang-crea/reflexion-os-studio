import type { Message, ToolCall } from '@reflexion-os-studio/runtime-client'
import { ReasoningBlock } from '../message/ReasoningBlock'
import { ToolTrace } from '../message/ToolTrace'

export interface ProcessItem {
  message: Message
  toolCalls: ToolCall[]
}

interface RunProcessProps {
  items: ProcessItem[]
  streamingReasoning: Record<string, string>
  runActive: boolean
}

export function RunProcess(props: RunProcessProps): React.JSX.Element {
  const parts: Array<{
    key: string
    reasoning: string
    thinking: boolean
    calls: ToolCall[]
  }> = []
  for (const { message, toolCalls } of props.items) {
    const reasoning = props.streamingReasoning[message.id] ?? message.reasoning
    const previous = parts.at(-1)
    // Adjacent tool calls can be grouped across invisible message boundaries.
    if (reasoning === '' && previous) {
      previous.calls.push(...toolCalls)
    } else if (reasoning !== '' || toolCalls.length > 0) {
      parts.push({
        key: message.id,
        reasoning,
        thinking:
          props.runActive && props.streamingReasoning[message.id] !== undefined,
        calls: [...toolCalls],
      })
    }
  }
  return (
    <div className="run-process-timeline">
      {parts.map((part) => (
        <div className="run-process-part" key={part.key}>
          {part.reasoning !== '' && (
            <ReasoningBlock text={part.reasoning} active={part.thinking} />
          )}
          <ToolTrace calls={part.calls} runActive={props.runActive} />
        </div>
      ))}
    </div>
  )
}
