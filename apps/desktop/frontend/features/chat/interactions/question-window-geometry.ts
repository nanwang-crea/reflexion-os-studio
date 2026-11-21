export interface QuestionWindowFrame {
  left: number
  top: number
  width: number
  height: number
}

/** 所有位置均使用视口坐标；缩小窗口时仍留出完整标题栏和操作区。 */
export function constrainQuestionWindow(
  frame: QuestionWindowFrame,
  viewportWidth: number,
  viewportHeight: number,
): QuestionWindowFrame {
  const availableWidth = Math.max(1, viewportWidth - 16)
  const availableHeight = Math.max(1, viewportHeight - 16)
  const width = Math.min(availableWidth, Math.max(300, frame.width))
  const height = Math.min(availableHeight, Math.max(180, frame.height))
  return {
    width,
    height,
    left: Math.max(8, Math.min(viewportWidth - width - 8, frame.left)),
    top: Math.max(8, Math.min(viewportHeight - height - 8, frame.top)),
  }
}
