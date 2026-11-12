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
 * 剥掉尾部尚未成形的 `<sig…` 片段。
 *
 * 流式输出可能在任意位置停在标签中间（例如 `先看实现。<sig`），这时把
 * 未完成的标签头暂扣住，避免界面上闪出半截标签、标签补齐后又跳一次。
 */
function holdBackPartialTag(tail: string): string {
  const index = tail.lastIndexOf('<')
  if (index === -1) return tail
  const candidate = tail.slice(index)
  return OPEN.startsWith(candidate) ? tail.slice(0, index) : tail
}

/**
 * 从原始思考文本里去掉签名块。
 * @param text 原始（可能是流式中间态）思考文本。
 * @returns 可展示文本；仅剩签名时返回空串。
 */
export function displayReasoningText(text: string): string {
  // 快速路径：不含 '<' 就不可能藏签名，直接返回。
  if (!text.includes('<')) return text

  let result = ''
  let cursor = 0
  for (;;) {
    const open = text.indexOf(OPEN, cursor)
    if (open === -1) {
      result += holdBackPartialTag(text.slice(cursor))
      break
    }
    // 签名可以出现在任意位置（思考文字之间常夹带多段签名），
    // 因此每次都从当前游标继续找，而不是只看开头。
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
