/**
 * 思考文本的展示前处理（对应 DSH `reasoningText()`）。
 *
 * 部分 Provider（如 Anthropic extended thinking）会在思考内容里夹带
 * `<signature>...</signature>` 片段——那是原样回传用的签名，不属于给人看
 * 的思考。直接渲染会在界面上暴露一长串 base64，因此在这里剥掉。
 */

const OPEN = '<signature>'
const CLOSE = '</signature>'

/**
 * 从原始思考文本里去掉签名块。
 * @param text 原始（可能是流式中间态）思考文本。
 * @returns 可展示文本；仅剩签名时返回空串。
 */
export function displayReasoningText(text: string): string {
  // 快速路径：绝大多数内容不以 '<' 开头，无需扫描。
  if (text[0] !== '<') return text
  // 流式刚吐出 '<sig…' 的前缀：整段尚未成形，先不展示。
  if (OPEN.startsWith(text)) return ''
  if (!text.startsWith(OPEN)) return text

  let result = ''
  let cursor = 0
  for (;;) {
    const open = text.indexOf(OPEN, cursor)
    if (open === -1) {
      result += text.slice(cursor)
      break
    }
    result += text.slice(cursor, open)
    const close = text.indexOf(CLOSE, open + OPEN.length)
    if (close === -1) {
      // 签名还没收完（流式中间态）：丢弃尾部未完成部分。
      break
    }
    cursor = close + CLOSE.length
    // 吞掉签名后的换行，避免正文以空行开头。
    if (text.startsWith('\r\n', cursor)) cursor += 2
    else if (text[cursor] === '\n') cursor += 1
  }
  return result
}
