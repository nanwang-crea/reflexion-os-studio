/**
 * 聊天浮层优先留在聊天列内，避免跨到原生浏览器上方触发整页隐藏。
 * 模态框仍以所属 dialog 为边界；其他页面保持 Radix 默认视口边界。
 */
export function getPopoverBoundary(
  trigger: HTMLElement | null,
): HTMLElement | undefined {
  return (
    trigger?.closest<HTMLElement>('dialog') ??
    trigger?.closest<HTMLElement>('.chat-view') ??
    undefined
  )
}
