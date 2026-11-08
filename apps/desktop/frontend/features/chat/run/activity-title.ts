import type { ToolCall } from '@reflexion-os-studio/runtime-client'

/**
 * 已完成工作的动作分类（参考 DSH 的 ProcessActivity）：折叠后的组标题
 * 只按"做了什么"概括，例如「已读取文件、执行了命令」，让用户一眼看出
 * 这一轮推进了什么，而不是只看到一句「已完成」。
 */
export type ActivityKind =
  | 'thinking'
  | 'read'
  | 'write'
  | 'search'
  | 'edit'
  | 'commands'
  | 'webFetch'
  | 'subagents'
  | 'plan'
  | 'questions'
  | 'tools'

/** 工具名 → 动作类别；未知工具归入 tools，避免标题出现裸工具名。 */
export function activityKind(toolName: string): ActivityKind {
  switch (toolName) {
    case 'file.read':
      return 'read'
    case 'file.write':
    case 'file.write_stream':
    case 'file.delete':
    case 'file.move':
    case 'file.mkdir':
      return 'write'
    case 'file.grep':
    case 'file.glob':
    case 'file.list':
      return 'search'
    case 'file.edit':
    case 'file.edit_batch':
      return 'edit'
    case 'shell.execute':
      return 'commands'
    case 'web.fetch':
      return 'webFetch'
    case 'task':
    case 'task.inspect':
      return 'subagents'
    case 'manage_plan':
    case 'update_plan':
    case 'enter_plan_mode':
    case 'exit_plan_mode':
      return 'plan'
    case 'ask_user':
      return 'questions'
    default:
      return 'tools'
  }
}

const DONE_LABELS: Record<ActivityKind, string> = {
  thinking: '已完成分析',
  read: '已读取文件',
  write: '已写入文件',
  search: '已搜索代码',
  edit: '修改了文件',
  commands: '执行了命令',
  webFetch: '已访问网页',
  subagents: '已协调子智能体',
  plan: '更新了计划',
  questions: '向用户提出过问题',
  tools: '已调用工具',
}

/**
 * 折叠标题：按调用次数排序取前三类，用「、」连接；超过三类加「等」。
 * 完全对应 DSH 的 processTitle()，只是中文里不再做首字母小写化。
 */
export function completedActivityTitle(
  calls: ToolCall[],
  hasReasoning: boolean,
): string {
  const counts = new Map<ActivityKind, number>()
  const order: ActivityKind[] = []
  for (const call of calls) {
    if (call.status === 'failed' || call.status === 'cancelled') continue
    const kind = activityKind(call.toolName)
    if (!counts.has(kind)) order.push(kind)
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  const ranked = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([kind]) => kind)
  // 没有任何工具调用但确实思考过：至少说明"分析过"，不是空轮次。
  if (ranked.length === 0) return hasReasoning ? DONE_LABELS.thinking : ''
  const labels = ranked.slice(0, 3).map((kind) => DONE_LABELS[kind])
  return ranked.length > 3 ? `${labels.join('、')}等` : labels.join('、')
}
