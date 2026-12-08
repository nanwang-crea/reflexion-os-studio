import {
  ATTACHMENT_ACCEPT,
  IMAGE_GENERATION_COMMAND,
  MAX_MESSAGE_ATTACHMENTS,
  mediaKind,
} from '@reflexion-os-studio/runtime-client'
import { useComposerAttachments } from './composer/useComposerAttachments'
import { useComposerFileDrop } from './composer/useComposerFileDrop'
import { FrameInputs } from './composer/FrameInputs'
import { FileAttachments } from './composer/FileAttachments'
import { isComposing } from '../lib/keyboard'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type {
  AgentTemplate,
  SkillManifest,
} from '@reflexion-os-studio/runtime-client'
import type {
  ApprovalOverride,
  PermissionPreset,
} from '@reflexion-os-studio/runtime-client'
import { ComposerToolbar } from './composer/ComposerToolbar'

import type {
  ComposerModelOption,
  ReasoningSelection,
} from './composer/ModelSelector'
export type { ComposerModelOption } from './composer/ModelSelector'

/** 高级权限入口的会话态（ask-everything 覆盖项 + Danger 租约）。 */
export interface ComposerAdvancedState {
  approvalOverride: ApprovalOverride
  onApprovalOverrideChange: (value: ApprovalOverride) => void
  /** Runtime 有活跃 Danger 租约（横幅在场时入口显示激活态）。 */
  dangerActive: boolean
  onOpenDanger: () => void
}

export interface ComposerProps {
  placeholder: string
  disabled?: boolean
  /**
   * 有 Run 进行中时为 true：输入框为空时按钮显示为停止；输入内容后
   * 按钮切回发送（消息进入会话队列），清空后回到停止。
   */
  busy?: boolean
  autoFocus?: boolean
  /** 三档日常权限预设，随发送生效。 */
  permissionValue?: PermissionPreset
  onPermissionChange?: (value: PermissionPreset) => void
  /** 高级入口（所有操作均询问 / Danger）；缺省不渲染。 */
  advanced?: ComposerAdvancedState
  modelOptions?: ComposerModelOption[]
  reasoningSelection?: ReasoningSelection
  selectedModelKey?: string | null
  onModelChange?: (key: string) => void
  /** 可用技能清单：输入 / 时弹出斜杠补全；缺省不启用。 */
  skills?: SkillManifest[]
  agentTemplates?: AgentTemplate[]
  /**
   * 受控的预填：值变化时把 Composer 内容设为 `/${skillId} ` 并聚焦。
   * 主要给 SkillsView 的"在对话中使用"按钮触发，回到 chat 时把斜杠带上。
   */
  prefill?: { skillId: string; nonce: number } | null
  onSend: (
    content: string,
    agentTemplateId?: string,
    images?: File[],
  ) => Promise<void> | void
  onStop?: () => Promise<void> | void
}

/** 输入停留在技能名上（/xxx 且未加空格/参数）时才弹浮层。 */
const SLASH_QUERY_RE = /^\/([a-z0-9-]*)$/

function ComposerComponent(props: ComposerProps): React.JSX.Element {
  const [draft, setDraft] = useState('')
  const selected = props.modelOptions?.find(
    (option) => option.key === props.selectedModelKey,
  )
  const route = selected?.route ?? selected?.mediaInput
  const media =
    selected?.purpose === 'image' ||
    selected?.purpose === 'video' ||
    mediaKind(selected?.format)
  const framed = route?.imageSlots === 'frames'
  const maxAttachments = route?.maxImages ?? MAX_MESSAGE_ATTACHMENTS
  const attachments = useComposerAttachments(
    framed ? maxAttachments : 0,
    route?.imageTypes,
  )
  const acceptedImages = (
    route?.imageTypes ?? ['image/png', 'image/jpeg', 'image/webp']
  ).join(',')
  const firstFrame = attachments.images.find(({ frame }) => frame === 'first')
  const lastFrame = attachments.images.find(({ frame }) => frame === 'last')
  const [sendError, setSendError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const dropZoneRef = useRef<HTMLDivElement>(null)
  // 拖入的文件与选择/粘贴进来的文件走同一条入列与校验链路（attachments.add）。
  const fileDrop = useComposerFileDrop({
    zoneRef: dropZoneRef,
    disabled: (props.disabled ?? false) || sending,
    remainingSlots: Math.max(0, maxAttachments - attachments.images.length),
    onFiles: attachments.add,
  })
  const [slashIndex, setSlashIndex] = useState(0)
  const [slashDismissed, setSlashDismissed] = useState(false)
  const [agentTemplateId, setAgentTemplateId] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const busy = props.busy ?? false
  // 单按钮状态机：busy 且输入框无内容 → 停止当前回复；一旦输入（或清空）
  // 按钮在停止/发送间切换，发送在 busy 下的语义是入队排队。
  const hasDraft = draft.trim().length > 0 || attachments.images.length > 0
  const showStop = busy && !hasDraft
  const enabledAgentTemplates = useMemo(
    () => props.agentTemplates?.filter((template) => template.enabled) ?? [],
    [props.agentTemplates],
  )

  useEffect(() => {
    if (
      agentTemplateId !== '' &&
      !enabledAgentTemplates.some((template) => template.id === agentTemplateId)
    ) {
      setAgentTemplateId('')
    }
  }, [agentTemplateId, enabledAgentTemplates])

  const slashMatches = useMemo(() => {
    if (props.skills === undefined) return []
    const query = SLASH_QUERY_RE.exec(draft)?.[1]
    if (query === undefined) return []
    return props.skills.filter((skill) => skill.id.startsWith(query))
  }, [draft, props.skills])
  const slashOpen = slashMatches.length > 0 && !slashDismissed
  const activeIndex = Math.min(slashIndex, slashMatches.length - 1)

  // 外部触发（SkillsView "在对话中使用"）：以 nonce 触发，相同 nonce 不重复预填。
  const lastPrefillNonce = useRef<number>(-1)
  useEffect(() => {
    const prefill = props.prefill
    if (prefill === undefined || prefill === null) return
    if (prefill.nonce === lastPrefillNonce.current) return
    lastPrefillNonce.current = prefill.nonce
    setDraft(`/${prefill.skillId} `)
    setSlashIndex(0)
    setSlashDismissed(false)
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
      textareaRef.current.focus()
      const length = textareaRef.current.value.length
      textareaRef.current.setSelectionRange(length, length)
    }
  }, [props.prefill])

  const applySkill = (skillId: string): void => {
    setDraft(`/${skillId} `)
    setSlashIndex(0)
    setSlashDismissed(false)
    textareaRef.current?.focus()
  }

  const submit = async (): Promise<void> => {
    if (
      framed &&
      ((lastFrame && !firstFrame) ||
        attachments.images.some(({ frame }) => !frame))
    ) {
      setSendError(
        lastFrame && !firstFrame
          ? '已保留尾帧。补上首帧后即可发送'
          : '请把参考图添加到对应的首帧或尾帧槽位',
      )
      return
    }
    if (
      media &&
      (!draft.trim() ||
        attachments.images.length > maxAttachments ||
        attachments.images.some(({ file }) =>
          route
            ? !acceptedImages.split(',').includes(file.type)
            : !file.type.startsWith('image/'),
        ))
    ) {
      setSendError(
        !draft.trim()
          ? '请输入生成提示词'
          : '当前模型最多接受 ' +
              maxAttachments +
              ' 张图片，支持格式 ' +
              acceptedImages,
      )
      return
    }
    const content =
      draft.trim() || (attachments.images.length ? '请分析这些附件。' : '')
    if (!content || props.disabled || sending) return
    setSending(true)
    setSendError(null)
    // 先给出即时反馈，不让输入框等待 Runtime、附件上传和会话刷新完成。
    // 发送在受理前失败时会在 catch 中恢复文本；附件暂不清理，避免丢失。
    setDraft('')
    setSlashIndex(0)
    setSlashDismissed(false)
    if (textareaRef.current) textareaRef.current.style.height = 'auto'
    try {
      await props.onSend(
        content,
        agentTemplateId || undefined,
        (framed ? [firstFrame, lastFrame] : attachments.images).flatMap(
          (image) => (image ? [image.file] : []),
        ),
      )
      attachments.clear()
    } catch (error) {
      setDraft(content)
      setSendError(error instanceof Error ? error.message : '发送失败，请重试')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="composer" ref={dropZoneRef}>
      {fileDrop.dragging && (
        <div className="composer-drop-overlay" aria-hidden>
          <span className="composer-drop-title">松开以添加为附件</span>
          <span className="composer-drop-hint">
            图片 · PDF · DOCX · 文本/代码
          </span>
        </div>
      )}
      {slashOpen && (
        <div className="slash-menu" role="listbox" aria-label="可用技能">
          {slashMatches.map((skill, index) => (
            <button
              key={skill.id}
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              className={
                index === activeIndex ? 'slash-item active' : 'slash-item'
              }
              onMouseEnter={() => setSlashIndex(index)}
              onClick={() => applySkill(skill.id)}
            >
              <span className="slash-id">/{skill.id}</span>
              <span className="slash-name">{skill.name}</span>
              <span className="slash-desc">{skill.description}</span>
            </button>
          ))}
        </div>
      )}
      <div
        className="composer-supplement"
        role="region"
        aria-label="附件与发送提示"
        tabIndex={attachments.images.length > 0 ? 0 : undefined}
      >
        {framed && (
          <FrameInputs
            images={attachments.images}
            maxImages={maxAttachments}
            accept={acceptedImages}
            disabled={Boolean(props.disabled) || sending}
            onChoose={attachments.setFrame}
          />
        )}
        <FileAttachments
          frameLabels={framed}
          images={attachments.images}
          disabled={sending}
          onRemove={attachments.remove}
        />
        {(attachments.error || sendError || fileDrop.error) && (
          <div className="composer-image-error" role="alert">
            {attachments.error || sendError || fileDrop.error}
          </div>
        )}
        {fileDrop.reading && (
          <div className="composer-image-hint" role="status">
            正在读取拖入的文件…
          </div>
        )}
        {!media && attachments.images.length > 0 && (
          <div className="composer-image-hint">
            最多 4 个文件（含图片）· 图片 4MB / 文档 10MB · PDF、DOCX 仅提取文字
          </div>
        )}
        {!media &&
          attachments.images.some((item) =>
            item.file.type.startsWith('image/'),
          ) && (
            <div className="composer-image-hint">图片请使用支持视觉的模型</div>
          )}
        {sending && attachments.images.length > 0 && (
          <div className="composer-image-hint" role="status">
            正在上传并解析附件…
          </div>
        )}
      </div>
      <input
        ref={fileInputRef}
        type="file"
        disabled={props.disabled || sending}
        hidden
        multiple
        accept={media ? acceptedImages : ATTACHMENT_ACCEPT}
        onChange={(event) => {
          fileDrop.clearError()
          attachments.add(Array.from(event.target.files ?? []))
          event.target.value = ''
        }}
      />
      <textarea
        ref={textareaRef}
        rows={1}
        placeholder={props.placeholder}
        disabled={props.disabled || sending}
        onPaste={(event) => {
          if (sending || props.disabled) return
          const files = Array.from(event.clipboardData.items)
            .filter((item) => item.kind === 'file')
            .flatMap((item) => {
              const file = item.getAsFile()
              return file ? [file] : []
            })
          if (files.length) {
            event.preventDefault()
            fileDrop.clearError()
            attachments.add(files)
          }
        }}
        autoFocus={props.autoFocus}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value)
          setSlashIndex(0)
          setSlashDismissed(false)
          const element = event.target
          element.style.height = 'auto'
          element.style.height = `${Math.min(element.scrollHeight, 200)}px`
        }}
        onKeyDown={(event) => {
          if (isComposing(event.nativeEvent)) return
          if (slashOpen) {
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              setSlashIndex((activeIndex + 1) % slashMatches.length)
              return
            }
            if (event.key === 'ArrowUp') {
              event.preventDefault()
              setSlashIndex(
                (activeIndex - 1 + slashMatches.length) % slashMatches.length,
              )
              return
            }
            if (event.key === 'Enter' || event.key === 'Tab') {
              event.preventDefault()
              applySkill(slashMatches[activeIndex].id)
              return
            }
            if (event.key === 'Escape') {
              event.preventDefault()
              setSlashDismissed(true)
            }
            return
          }
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            void submit()
          }
        }}
      />
      <ComposerToolbar
        {...props}
        busy={busy}
        enabledAgentTemplates={enabledAgentTemplates}
        agentTemplateId={agentTemplateId}
        onAgentTemplateChange={setAgentTemplateId}
        hasDraft={hasDraft}
        sending={sending}
        showStop={showStop}
        onChooseFiles={() => fileInputRef.current?.click()}
        onGenerateImage={() => {
          const text = draft.trimStart()
          if (
            text !== IMAGE_GENERATION_COMMAND &&
            text.split(/\s+/, 1)[0] !== IMAGE_GENERATION_COMMAND
          )
            setDraft(`${IMAGE_GENERATION_COMMAND} ${text}`)
          setSlashDismissed(true)
          textareaRef.current?.focus()
        }}
        onSubmit={() => void submit()}
      />
    </div>
  )
}

export const Composer = memo(ComposerComponent)
