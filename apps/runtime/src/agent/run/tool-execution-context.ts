import { join } from 'node:path'
import type { ToolExecutorInput } from './tool-executor.js'
import type {
  ApprovalRequestInput,
  ApprovalOutcome,
} from '../permissions/index.js'
import type {
  ApprovalContextView,
  ApprovalRisk,
  ApprovalSubject,
  JsonValue,
  PermissionPreset,
  SandboxPolicy,
} from '@reflexion-os-studio/contracts'
import { displayCommand } from '../permissions/index.js'

const READ_FILE_OPERATIONS = new Set([
  'file.read',
  'file.list',
  'file.glob',
  'file.grep',
])

export function argsRecord(args: JsonValue): Record<string, unknown> {
  if (typeof args !== 'object' || args === null || Array.isArray(args))
    return {}
  return args as Record<string, unknown>
}

export function fileSandboxFor(toolName: string): SandboxPolicy {
  return READ_FILE_OPERATIONS.has(toolName) ? 'read-only' : 'workspace-write'
}

export function riskFor(
  subject: ApprovalSubject,
  escalation: boolean,
  network: boolean,
  toolName: string,
): ApprovalRisk {
  if (toolName.startsWith('computer.')) return 'elevated'
  if (escalation || network) return 'elevated'
  if (
    toolName === 'browser.click' ||
    toolName === 'browser.type' ||
    toolName === 'browser.execute' ||
    toolName === 'browser.evaluate'
  )
    return 'warning'
  if (toolName === 'file.delete' || toolName === 'file.move') return 'warning'
  if (subject.kind === 'shell-command' && subject.prefixCandidate === null) {
    return 'warning'
  }
  return 'normal'
}

export function buildApprovalContext(input: {
  workspaceRoot: string | null
  relativeCwd?: string
  permissionPreset: PermissionPreset
  approvalReason: ApprovalContextView['approvalReason']
  sandbox: SandboxPolicy
  sandboxProvider: string | null
  network: boolean
  escalation: boolean
  justification?: string
  agent?: ApprovalContextView['agent']
}): ApprovalContextView {
  const root = input.workspaceRoot
  const basename =
    root === null
      ? null
      : (root.split(/[\\/]/).filter(Boolean).pop() ?? root ?? null)
  return {
    displayCwd:
      root !== null && input.sandbox === 'unsandboxed'
        ? join(root, input.relativeCwd ?? '.')
        : basename === null
          ? null
          : `…/${basename}`,
    workspaceScope: root === null ? 'none' : 'inside',
    permissionPreset: input.permissionPreset,
    approvalReason: input.approvalReason,
    sandbox: input.sandbox,
    sandboxProvider: input.sandboxProvider,
    network: input.network,
    escalation: input.escalation,
    justification: input.justification
      ? displayCommand(input.justification)
      : null,
    ...(input.agent ? { agent: input.agent } : {}),
  }
}

/** Maintain Run/Turn states while concurrent approval requests are pending. */
export async function requestToolApproval(
  input: ToolExecutorInput,
  request: ApprovalRequestInput,
): Promise<ApprovalOutcome> {
  const { store, state, run } = input
  const toolCallId = request.toolCallId
  const approvalStarted = performance.now()
  store.runs.setIntermediateStatus(run.id, 'awaiting_approval')
  if (state.currentTurnId !== null) {
    store.turnExecutions.transition(
      state.currentTurnId,
      'awaiting_permission',
      { pendingApprovalId: toolCallId },
    )
  }
  try {
    return await (state.metrics
      ? state.metrics.measure('approvalWaitMs', () =>
          input.approvals.request(request),
        )
      : input.approvals.request(request))
  } finally {
    store.toolCalls.addTiming(
      toolCallId.replace(/:network$/, ''),
      'approvalWaitMs',
      performance.now() - approvalStarted,
    )
    // 并行工具轮次:还有其它调用在等审批时保持 awaiting_approval，
    // 否则才回置 running，避免 Run 状态错报。
    if (!input.approvals.hasPendingRun(run.id)) {
      store.runs.setIntermediateStatus(run.id, 'running')
      if (state.currentTurnId !== null) {
        store.turnExecutions.transition(
          state.currentTurnId,
          'executing_tools',
          { pendingApprovalId: null },
        )
      }
    }
  }
}
