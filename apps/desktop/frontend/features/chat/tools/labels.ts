import type { ToolCall } from '@reflexion-os-studio/runtime-client'

const TOOL_LABELS: Record<string, string> = {
  'file.read': '读取文件',
  'file.list': '列出目录',
  'file.glob': '查找文件',
  'file.grep': '搜索内容',
  'file.write': '写入文件',
  'file.write_stream': '分块写入文件',
  'file.edit_batch': '批量编辑文件',
  'file.edit': '编辑文件',
  'file.delete': '删除文件',
  'file.move': '移动文件',
  'file.mkdir': '创建目录',
  'shell.execute': '执行命令',
  'web.fetch': '读取已知网页',
  'browser.navigate': '打开网页',
  'browser.read': '读取网页',
  'browser.click': '点击网页控件',
  'computer.status': '检查桌面控制环境',
  'computer.windows': '列出应用窗口',
  'computer.focus': '切换目标窗口',
  'computer.observe': '观察电脑屏幕',
  'computer.execute': '操作电脑',
  'computer.release': '交还电脑控制权',
  'browser.execute': '浏览器通用操作',
  'browser.type': '填写网页文本',
  'browser.close': '关闭网页',
  'agent_team.inspect': '查看团队角色',
  'agent_team.create': '创建团队角色',
  'agent_team.update': '修改团队角色',
  'agent_team.delete': '删除团队',
  'skill.use': '加载技能',
  get_current_time: '获取时间',
}

/** A known search URL changes presentation only, never tool authorization. */
export function toolLabel(call: Pick<ToolCall, 'toolName' | 'args'>): string {
  if (
    call.toolName === 'browser.navigate' &&
    call.args &&
    typeof call.args === 'object' &&
    !Array.isArray(call.args) &&
    typeof call.args.url === 'string'
  ) {
    try {
      const url = new URL(call.args.url)
      if (
        url.protocol === 'https:' &&
        ['www.google.com', 'google.com', 'www.bing.com', 'bing.com'].includes(
          url.hostname,
        ) &&
        url.pathname === '/search' &&
        url.searchParams.has('q')
      )
        return '搜索网页'
    } catch {
      /* Invalid arguments remain for the tool to validate. */
    }
  }
  return TOOL_LABELS[call.toolName] ?? call.toolName
}
