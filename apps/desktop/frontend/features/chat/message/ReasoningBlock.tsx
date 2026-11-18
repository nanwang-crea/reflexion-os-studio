import { memo, useLayoutEffect, useRef, useState } from 'react'
import { ThinkIcon } from '../../../ui/icons'
import { MarkdownCore } from '../../../components/markdown/md-core'
import { displayReasoningText } from './reasoning-text'

/** 折叠行预览保留的最新思考字符数；超出部分截去开头。 */
const PREVIEW_MAX_CHARS = 160
const ReasoningMarkdown = memo(MarkdownCore)

interface ReasoningBlockProps {
  text: string
  /** 思考仍在流式输出中：预览行显示呼吸/脉冲反馈，让用户知道还在实时更新。 */
  active?: boolean
  /** 标准视图：带思考图标，折叠时显示“最近一段首行”预览（参考 DSH）。 */
  compact?: boolean
  /** 折叠时是否显示摘要文字；false 时只留行本身（仍可点开看全文）。 */
  preview?: boolean
}

/**
 * 标准视图的折叠摘要：运行中取“最近一个已完成段落”的首行（随流式推进而
 * 前进），结束后取全文首行。与 DSH ReasoningRow 口径一致，避免一行里塞进
 * 整段结尾的噪声。
 */
export function reasoningSummary(text: string, running: boolean): string {
  const initial = firstLine(text.trimStart())
  if (!running) return initial
  let summary = ''
  let paragraphStart = 0
  const separator = /\r?\n(?:[\t ]*\r?\n)+/g
  for (;;) {
    const nextParagraph = separator.exec(text)
    const paragraphEnd =
      nextParagraph === null
        ? text.length
        : nextParagraph.index + nextParagraph[0].indexOf('\n')
    const newline = text.indexOf('\n', paragraphStart)
    if (newline !== -1 && newline <= paragraphEnd) {
      const candidate = text.slice(paragraphStart, newline).trim()
      if (candidate !== '') summary = candidate
    }
    if (nextParagraph === null) return summary || initial
    paragraphStart = nextParagraph.index + nextParagraph[0].length
  }
}

function firstLine(text: string): string {
  const newline = text.indexOf('\n')
  return (newline === -1 ? text : text.slice(0, newline)).trim()
}

export function ReasoningBlock(props: ReasoningBlockProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const previousTop = useRef(0)
  // 先剥掉 Provider 的 <signature> 等不可展示片段，再做任何展示处理。
  const text = displayReasoningText(props.text)
  // 详细视图保留“压平后取最新尾部”的预览语义；标准视图按 DSH 只取段落首行。
  const compactSummary = reasoningSummary(
    text,
    props.active === true,
  ).replaceAll('**', '')
  const detailPreview = previewOf(text)
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (!body || !following.current || !props.active) return
    body.scrollTop = body.scrollHeight
    previousTop.current = body.scrollTop
  }, [open, props.active, text])
  // 全是签名（本地模型常见）：整行无意义，直接不渲染。
  if (text.trim() === '') return <></>

  return (
    <div
      className={`reasoning-block${open ? ' open' : ''}${props.compact ? ' compact' : ''}`}
      data-expanded={open || undefined}
    >
      <button
        type="button"
        className={`reasoning-toggle${props.active ? ' active' : ''}`}
        aria-label={open ? '收起思考过程' : '展开思考过程'}
        aria-expanded={open}
        onClick={() => {
          following.current = true
          previousTop.current = 0
          setOpen(!open)
        }}
      >
        {props.compact ? (
          <>
            <span className="reasoning-label">
              <ThinkIcon size={14} />
              思考
            </span>
            {!open && props.preview !== false && compactSummary !== '' && (
              <span className="reasoning-preview" title={compactSummary}>
                {truncatePreview(compactSummary)}
              </span>
            )}
          </>
        ) : (
          <>
            <span className="reasoning-label">思考</span>
            {!open && (
              <span className="reasoning-preview" title={detailPreview}>
                {detailPreview}
              </span>
            )}
          </>
        )}
      </button>
      {open && (
        <div
          className="reasoning-full"
          ref={bodyRef}
          onScroll={({ currentTarget: body }) => {
            const nearBottom =
              body.scrollHeight - body.clientHeight - body.scrollTop <= 16
            following.current =
              body.scrollTop < previousTop.current ? false : nearBottom
            previousTop.current = body.scrollTop
          }}
        >
          <ReasoningMarkdown text={text} />
        </div>
      )}
    </div>
  )
}

function truncatePreview(text: string): string {
  return text.length > PREVIEW_MAX_CHARS
    ? `…${text.slice(-PREVIEW_MAX_CHARS)}`
    : text
}

/**
 * 详细视图预览：压平换行，过长时只留结尾（最新思考）并加前导省略号。
 * 靠 CSS 的 dir=rtl 起头省略会把文字推到行末、与标签之间留大段空白，
 * 因此改为在 JS 里截断，预览按自身内容宽度紧跟在标签后。
 */
function previewOf(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > PREVIEW_MAX_CHARS
    ? `…${flat.slice(-PREVIEW_MAX_CHARS)}`
    : flat
}
