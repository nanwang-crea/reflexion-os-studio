import { useCallback, useState } from 'react'
import type { RunDisplayPolicy } from '../../../hooks/ui/runDisplayMode'
import { cycleRunDisplayMode } from '../../../hooks/ui/runDisplayMode'
import { RunActivityStatus } from './RunActivityStatus'
import { RunProcess, type ProcessItem } from './RunProcess'
import type { ProcessSegment } from './process-segments'
import { ProcessGroup } from './ProcessGroup'

/** 收尾后将进度正文、工具和思考统一收进答案上方的过程入口。 */
export function CompletedRunProcess(props: {
  segments: ProcessSegment[]
  finalItem: ProcessItem
  renderReply: (item: ProcessItem) => React.JSX.Element
  durationMs: number | null
  policy: RunDisplayPolicy
  expanded: boolean
  onToggle: () => void
}): React.JSX.Element {
  const [foldedOpen, setFoldedOpen] = useState(false)
  const toggleFolded = useCallback(() => setFoldedOpen((value) => !value), [])
  const open = props.policy.foldCompletedTurns ? foldedOpen : props.expanded
  const toggle = props.policy.foldCompletedTurns ? toggleFolded : props.onToggle
  const process = props.segments.filter(
    (segment) =>
      segment.kind !== 'text' ||
      segment.items[0].message.id !== props.finalItem.message.id,
  )
  const calls = process.flatMap((segment) =>
    segment.kind === 'group'
      ? segment.items.flatMap((item) => item.toolCalls)
      : [],
  )

  return (
    <>
      {process.length > 0 && (
        <div className="run-process-group run-completed-process">
          <RunActivityStatus
            active={false}
            calls={calls}
            delegations={[]}
            durationMs={props.durationMs}
            hasProcess
            collapsible
            open={open}
            onToggle={toggle}
            label="处理过程"
            mode={props.policy.mode}
            onToggleMode={cycleRunDisplayMode}
          />
          {open && (
            <div className="run-process-body">
              <CompletedProcessDetails
                segments={process}
                policy={props.policy}
                renderReply={props.renderReply}
              />
            </div>
          )}
        </div>
      )}
      <div className="run-reply" key={`${props.finalItem.message.id}:text`}>
        {props.renderReply(props.finalItem)}
      </div>
    </>
  )
}

/** 过程正文直接显示；标准/极简的工具和思考保留步骤折叠入口。 */
export function CompletedProcessDetails(props: {
  segments: ProcessSegment[]
  policy: RunDisplayPolicy
  renderReply: (item: ProcessItem) => React.JSX.Element
}): React.JSX.Element {
  const summaryOnly =
    props.policy.mode === 'standard' || props.policy.mode === 'compact'
  return (
    <>
      {props.segments.map((segment, index) =>
        segment.kind === 'text' ? (
          <div className="run-reply" key={segment.key}>
            {props.renderReply(segment.items[0])}
          </div>
        ) : summaryOnly ? (
          <ProcessGroup
            key={segment.key}
            segment={segment.items}
            hasReasoning={segment.hasReasoning}
            groupIndex={index}
            policy={{ ...props.policy, settledReasoningPreview: false }}
            runActive={false}
            streamingReasoning={{}}
          />
        ) : (
          <RunProcess
            key={segment.key}
            items={segment.items}
            streamingReasoning={{}}
            runActive={false}
          />
        ),
      )}
    </>
  )
}
