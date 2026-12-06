import type {
  ApprovalChoice,
  ApprovalContextView,
  ApprovalRisk,
  ApprovalSubject,
} from '@reflexion-os-studio/runtime-client'
import type { PendingApproval } from '../../../hooks/permissions/usePendingApprovals'

/**
 * 审批协议 → 展示模型的纯函数（features/chat/approvals/ 组件只消费本模型）。
 * 所有文本都是 Runtime 已脱敏的展示字段；组件不得回退到 args 原文。
 */

export interface ApprovalDisplay {
  /** 操作名称（标题后缀）。 */
  actionLabel: string
  /** 风险标题：状态词 + 操作名。颜色之外必有文字区分（无障碍红线）。 */
  riskTitle: string
  /** 风险等级 → 视觉 class 与状态图标名。 */
  risk: ApprovalRisk
  /** 操作主体：文件路径或 Shell 命令（等宽展示）。 */
  subject: { kind: 'path' | 'command' | 'text'; value: string } | null
  /** 规则说明：存在会话 choice 时写明"本会话将允许什么"。 */
  ruleNote: string | null
  writeRoots: string[]
  /** 关键范围短标签（无值不占位）。 */
  chips: string[]
  /** 低频技术信息（默认收起的"查看详情"）。 */
  details: { label: string; value: string }[]
  /** Runtime 下发的可选动作（前端不得增删语义，只渲染）。 */
  choices: ApprovalChoice[]
  context: ApprovalContextView | null
  fallbackSummary: string
  reviewTitle: string
  reviewAlwaysVisible: boolean
}

const OPERATION_LABELS: Record<string, string> = {
  'file.read': '读取文件',
  'file.list': '列出目录',
  'file.glob': '查找文件',
  'file.grep': '搜索内容',
  'file.write': '写入文件',
  'file.write_stream': '分块写入文件',
  'file.edit': '编辑文件',
  'file.delete': '删除文件',
  'file.move': '移动文件',
  'file.mkdir': '创建目录',
  'shell.execute': '执行命令',
  'browser.tabs': '查看侧边栏标签',
  'browser.attach': '连接侧边栏页面',
  'browser.evaluate': '执行网页 JavaScript',
  'browser.navigate': '打开浏览器网页',
  'browser.read': '读取渲染页面',
  'browser.click': '点击网页控件',
  'computer.status': '检查桌面控制环境',
  'computer.windows': '列出应用窗口',
  'computer.focus': '切换目标窗口',
  'computer.observe': '观察电脑屏幕',
  'computer.execute': '操作电脑鼠标键盘',
  'computer.release': '交还电脑控制权',
  'browser.execute': '执行浏览器计划或脚本',
  'browser.type': '填写网页文本',
  'browser.close': '关闭 Agent 浏览器',
  sandbox_network: '命令联网',
  'agent_team.update': '修改团队角色',
  'agent_team.delete': '删除团队',
  'agent_team.create': '保存团队角色',
  'history.query': '查询对话历史',
  'skill.save': '保存技能',
  'skill.preview_install': '预览本地技能包',
  'skill.install': '安装本地技能包',
  'skill.update': '更新本地技能包',
}

const RISK_TITLES: Record<ApprovalRisk, string> = {
  normal: '需要批准',
  warning: '需要批准 · 谨慎操作',
  elevated: '需要批准 · 高权限范围',
  'danger-confirm': '危险能力确认',
}

const PRESET_NAMES: Record<ApprovalContextView['permissionPreset'], string> = {
  'workspace-read': '工作区只读',
  'workspace-write': '工作区可写',
  'workspace-full': '完全允许',
}

export function actionLabelFor(operation: string): string {
  return OPERATION_LABELS[operation] ?? operation
}

function chipsFor(
  context: ApprovalContextView | null,
  operation: string,
): string[] {
  if (operation.startsWith('computer.'))
    return ['本机桌面', '单次授权', '可通过停止按钮接管']
  const chips: string[] = []
  if (context === null) return chips
  if (context.displayCwd !== null) chips.push(`工作目录 ${context.displayCwd}`)
  if (operation.startsWith('file.')) {
    chips.push(context.workspaceScope === 'inside' ? '工作区内' : '无工作区')
  }
  chips.push(`当前档位 ${PRESET_NAMES[context.permissionPreset]}`)
  if (context.approvalReason === 'ask-everything') {
    chips.push('因“所有操作均询问”而确认')
  }
  if (operation.startsWith('browser.')) {
    chips.push('共享侧边栏浏览器', '本次授权')
    if (operation === 'browser.evaluate') chips.push('执行完整网页脚本')
    return chips
  }
  if (
    operation === 'history.query' ||
    operation.startsWith('skill.') ||
    operation.startsWith('agent_team.')
  )
    return chips
  if (context.sandbox === 'read-only') chips.push('批准后沙箱只读')
  else if (context.sandbox === 'workspace-write') chips.push('批准后工作区可写')
  else if (context.sandbox === 'escalated') chips.push('提权：工作区外路径')
  else if (context.sandbox === 'danger') chips.push('Danger 系统范围')
  else if (context.sandbox === 'unsandboxed')
    chips.push('本次解除沙箱（含敏感路径保护）')
  chips.push(
    context.sandbox === 'unsandboxed'
      ? '网络不受沙箱限制'
      : context.network
        ? '将联网'
        : '不联网',
  )
  if (context.escalation) chips.push('将访问工作区外')
  return chips
}

function subjectOf(
  subject: ApprovalSubject | undefined,
  fallbackSummary: string,
  operation: string,
): ApprovalDisplay['subject'] {
  if (subject === undefined) {
    // 降级事件（无 subject）：summary 形如 `<operation>: <path|command>`，
    // 剥掉操作前缀后按资源形态归类，保持与 V2 卡面一致的主体展示。
    const prefix = `${operation}: `
    if (fallbackSummary.startsWith(prefix)) {
      const rest = fallbackSummary.slice(prefix.length)
      if (operation === 'shell.execute') return { kind: 'command', value: rest }
      if (operation.startsWith('file.')) return { kind: 'path', value: rest }
    }
    return { kind: 'text', value: fallbackSummary }
  }
  switch (subject.kind) {
    case 'browser-page':
      return {
        kind: 'text',
        value: `${subject.source ? `${subject.source.origin} → ` : ''}${subject.origin}${subject.target ? ` · 控件 ${subject.target.element}（${subject.target.ref}）` : ''}${subject.source ? ` · 标签 ${subject.source.tabId} · 页面 ${subject.source.pageVersion}` : ''}`,
      }
    case 'workspace-path':
      return { kind: 'path', value: subject.path }
    case 'shell-command':
      return { kind: 'command', value: subject.displayCommand }
    case 'operation': {
      const match = /^([^:]+):\s*(.+)$/.exec(fallbackSummary)
      if (
        match !== null &&
        (match[2]?.startsWith('/') || match[2]?.includes(' → '))
      ) {
        return { kind: 'path', value: match[2] }
      }
      return { kind: 'text', value: fallbackSummary }
    }
  }
}

function ruleNoteFor(choices: ApprovalChoice[]): string | null {
  const session = choices.find((c) => c.presentation === 'session-menu')
  if (session === undefined) return null
  const description = session.description ?? '（范围以该选项说明为准）'
  return `本会话可记住：${session.label} —— ${description}`
}

const SANDBOX_NAMES: Record<string, string> = {
  'read-only': '只读',
  'workspace-write': '工作区可写',
  escalated: '提权',
  danger: 'Danger',
  unsandboxed: '本次解除沙箱',
}

export function presentApproval(approval: PendingApproval): ApprovalDisplay {
  const choices: ApprovalChoice[] =
    approval.choices && approval.choices.length > 0
      ? approval.choices
      : [
          {
            id: 'allow-once',
            decision: 'approved',
            presentation: 'primary',
            label: '允许一次',
          },
          {
            id: 'deny',
            decision: 'denied',
            presentation: 'secondary',
            label: '拒绝',
          },
        ]
  const risk: ApprovalRisk = approval.risk ?? 'normal'
  const details: ApprovalDisplay['details'] = []
  if (approval.context) {
    if (
      approval.context.sandboxProvider &&
      !approval.operation.startsWith('browser.')
    ) {
      details.push({
        label: '沙箱实现',
        value: approval.context.sandboxProvider,
      })
    }
    if (approval.context.approvalReason === 'preset-policy') {
      details.push({
        label: '询问原因',
        value: `当前权限档位“${PRESET_NAMES[approval.context.permissionPreset]}”要求确认此操作`,
      })
    } else if (approval.context.approvalReason === 'ask-everything') {
      details.push({
        label: '询问原因',
        value: '本会话已开启“所有操作均询问”',
      })
    }
    if (approval.context.agent) {
      details.push({
        label: '执行 Agent',
        value: `${approval.context.agent.displayName} · 第 ${approval.context.agent.depth} 层`,
      })
      details.push({
        label: '根任务',
        value: approval.context.agent.rootTask,
      })
    }
    if (approval.context.justification) {
      details.push({ label: '理由', value: approval.context.justification })
    }
    if (approval.context.sandbox === 'unsandboxed') {
      details.push({
        label: '解除沙箱',
        value:
          '仅本次命令以当前用户身份执行；文件读写、敏感路径与网络的 OS 沙箱限制均解除，不获得管理员权限。',
      })
    } else if (
      approval.subject?.kind === 'shell-command' &&
      approval.subject.escalation
    ) {
      details.push({
        label: '提权',
        value:
          '仅本次命令可写工作区、专用临时目录及下列批准范围；仍受系统权限与机密保护约束',
      })
    }
    if (approval.subject?.kind === 'shell-command') {
      details.push({
        label: '可复用前缀',
        value:
          approval.subject.prefixCandidate === null
            ? '无（复合/展开命令只能允许一次）'
            : approval.subject.prefixCandidate.join(' '),
      })
    }
  }
  details.push({
    label: '调用',
    value: `${approval.operation} · ${approval.toolCallId.slice(-8)}`,
  })
  return {
    actionLabel: actionLabelFor(approval.operation),
    riskTitle: RISK_TITLES[risk],
    risk,
    subject: subjectOf(approval.subject, approval.summary, approval.operation),
    ruleNote: ruleNoteFor(choices),
    writeRoots:
      approval.subject?.kind === 'shell-command' && approval.subject.escalation
        ? (approval.subject.escalationRoots ?? [])
        : [],
    chips: chipsFor(approval.context ?? null, approval.operation),
    details,
    choices,
    context: approval.context ?? null,
    fallbackSummary: approval.summary,
    reviewTitle:
      approval.operation === 'skill.update'
        ? '本次更新的技能与来源'
        : approval.operation.startsWith('computer.')
          ? '本次桌面操作（含输入内容）'
          : [
                'browser.click',
                'browser.type',
                'browser.execute',
                'browser.evaluate',
              ].includes(approval.operation)
            ? '本次网页操作（含输入内容）'
            : '本次将保存的配置',
    reviewAlwaysVisible: [
      'skill.update',
      'computer.windows',
      'computer.focus',
      'computer.observe',
      'computer.execute',
      'browser.click',
      'browser.type',
      'browser.execute',
      'browser.evaluate',
    ].includes(approval.operation),
  }
}

export function sandboxName(policy: string): string {
  return SANDBOX_NAMES[policy] ?? policy
}
