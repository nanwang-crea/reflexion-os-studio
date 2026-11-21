import { createPortal } from 'react-dom'
import { useId, useMemo, useState } from 'react'
import { useQuestionWindow } from './useQuestionWindow'
import { PlanReview } from './PlanReview'
import './user-question.css'
import type { ResourceLink } from '@reflexion-os-studio/runtime-client'
import type { UserQuestionAnswer } from '@reflexion-os-studio/runtime-client'
import type { PendingInteraction } from '../../../hooks/interactions/usePendingInteractions'

export function UserQuestionCard(props: {
  onResourceClick?: (link: ResourceLink) => void
  interaction: PendingInteraction
  onSubmit: (
    interactionId: string,
    answers: UserQuestionAnswer[],
  ) => Promise<boolean>
}): React.JSX.Element {
  const windowState = useQuestionWindow()
  const bodyId = useId()
  const [collapsed, setCollapsed] = useState(false)
  const [selected, setSelected] = useState<Record<string, string[]>>({})
  const [custom, setCustom] = useState<Record<string, string>>({})
  const [keepPlan, setKeepPlan] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const answers = useMemo(
    () =>
      props.interaction.questions.flatMap((question) => {
        const selectedOptionIds = selected[question.id] ?? []
        const customText = custom[question.id]?.trim()
        if (selectedOptionIds.length === 0 && !customText) return []
        return [
          {
            questionId: question.id,
            selectedOptionIds,
            ...(question.plan ? { keepPlan } : {}),
            ...(customText ? { customText } : {}),
          },
        ]
      }),
    [custom, props.interaction.questions, selected, keepPlan],
  )

  const submit = async (): Promise<void> => {
    if (submitting) return
    setSubmitting(true)
    const accepted = await props
      .onSubmit(props.interaction.interactionId, answers)
      .catch(() => false)
    if (!accepted) setSubmitting(false)
  }

  const card = (
    <section
      ref={windowState.cardRef}
      data-browser-occluder={windowState.frame ? '' : undefined}
      className={`user-question-card${windowState.frame ? ' floating' : ''}`}
      style={
        windowState.frame
          ? {
              ...windowState.frame,
              height: collapsed ? undefined : windowState.frame.height,
            }
          : undefined
      }
      aria-label={
        props.interaction.kind === 'plan_approval' ? '计划审批' : 'Agent 提问'
      }
    >
      <header
        className="user-question-heading"
        tabIndex={0}
        aria-label="移动提问窗口，可拖动或使用方向键"
        title="拖动标题栏移动窗口"
        onPointerDown={(event) => windowState.start(event, 'move')}
        onKeyDown={(event) => windowState.keyboard(event, 'move')}
      >
        <strong>
          {props.interaction.kind === 'plan_approval'
            ? '计划审批'
            : 'Agent 提问'}
        </strong>
        <div className="user-question-window-actions">
          {windowState.frame && (
            <button
              type="button"
              className="ghost"
              onClick={windowState.reset}
              title="恢复到输入框上方"
            >
              归位
            </button>
          )}
          <button
            type="button"
            className="ghost"
            aria-expanded={!collapsed}
            aria-controls={bodyId}
            onClick={() => setCollapsed((current) => !current)}
          >
            {collapsed ? '展开问题' : '收起问题'}
          </button>
        </div>
      </header>
      <div
        id={bodyId}
        className="user-question-body"
        hidden={collapsed}
        role="region"
        aria-label="待回答问题"
        tabIndex={0}
      >
        {props.interaction.agent !== undefined &&
          props.interaction.agent.depth > 0 && (
            <div className="agent-source interaction-agent-source">
              {props.interaction.agent.displayName} · 子 Agent · 第{' '}
              {props.interaction.agent.depth} 层
            </div>
          )}
        {props.interaction.questions.map((question) => (
          <fieldset key={question.id}>
            <legend>
              <span>{question.header}</span>
              {question.question}
            </legend>
            {question.plan && (
              <PlanReview
                snapshot={question.plan}
                onResourceClick={props.onResourceClick}
              />
            )}
            <div className="user-question-options">
              {question.options.map((option) => {
                const values = selected[question.id] ?? []
                const checked = values.includes(option.id)
                return (
                  <label key={option.id} className={checked ? 'selected' : ''}>
                    <input
                      type={question.multiSelect ? 'checkbox' : 'radio'}
                      name={question.id}
                      checked={checked}
                      onChange={() =>
                        setSelected((current) => ({
                          ...current,
                          [question.id]: question.multiSelect
                            ? checked
                              ? values.filter((id) => id !== option.id)
                              : [...values, option.id]
                            : [option.id],
                        }))
                      }
                    />
                    <span>
                      <strong>{option.label}</strong>
                      <small>{option.description}</small>
                    </span>
                  </label>
                )
              })}
            </div>
            {question.plan && (
              <label className="plan-retain-option">
                <input
                  type="checkbox"
                  checked={keepPlan}
                  onChange={(event) => setKeepPlan(event.target.checked)}
                />
                完成后保留计划文件
              </label>
            )}
            <textarea
              rows={2}
              maxLength={1000}
              placeholder={
                props.interaction.kind === 'plan_approval'
                  ? '修改意见（可选）'
                  : '其他答案（可选）'
              }
              value={custom[question.id] ?? ''}
              onChange={(event) =>
                setCustom((current) => ({
                  ...current,
                  [question.id]: event.target.value,
                }))
              }
            />
          </fieldset>
        ))}
      </div>
      <div className="user-question-actions" hidden={collapsed}>
        <button
          type="button"
          className="ghost"
          disabled={submitting}
          onClick={() => void submit()}
        >
          跳过
        </button>
        <button
          type="button"
          className="primary"
          disabled={submitting || answers.length === 0}
          onClick={() => void submit()}
        >
          提交回答
        </button>
      </div>
      {!collapsed && (
        <button
          type="button"
          className="user-question-resize"
          aria-label="调整提问窗口大小"
          title="拖动调整大小；方向键微调"
          onPointerDown={(event) => windowState.start(event, 'resize')}
          onKeyDown={(event) => windowState.keyboard(event, 'resize')}
        >
          <span aria-hidden="true">◢</span>
        </button>
      )}
    </section>
  )
  return windowState.frame ? createPortal(card, document.body) : card
}
