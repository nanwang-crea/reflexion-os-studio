import { applicationAccess } from '../dist/agent/permissions/application-tools.js'
import { fixture } from './fixtures/skill-packages.mjs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  PermissionGate,
  buildApprovalSubject,
  resolveInputPreset,
  DEFAULT_PRESET,
} from '../dist/agent/permissions/index.js'

function makeGate(preset, opts = {}) {
  let danger = opts.danger === true
  let executionMode = opts.executionMode ?? 'execute'
  const gate = new PermissionGate({
    preset,
    hasWorkspace: opts.hasWorkspace ?? true,
    approvalOverride: opts.override ?? 'default',
    dangerActive: () => danger,
    executionMode: () => executionMode,
  })
  return {
    gate,
    setDanger(value) {
      danger = value
    },
    setExecutionMode(value) {
      executionMode = value
    },
  }
}

const pathSubject = (operation, path = 'a/b.ts') => ({
  kind: 'workspace-path',
  operation,
  path,
})

test('plan 模式强制只读，优先于 workspace-full 与 Danger', () => {
  const state = makeGate('workspace-full', {
    danger: true,
    executionMode: 'plan',
  })
  for (const toolName of [
    'file.write',
    'file.edit',
    'file.delete',
    'shell.execute',
    'memory.remember',
    'task',
    'server/tool-a',
  ]) {
    assert.equal(
      state.gate.decisionFor({
        toolName,
        subject:
          toolName === 'shell.execute'
            ? shellSubject()
            : { kind: 'operation', operation: toolName },
        escalation: false,
      }),
      'denied',
      toolName,
    )
  }
  for (const toolName of [
    'file.read',
    'file.grep',
    'manage_plan',
    'ask_user',
    'exit_plan_mode',
  ]) {
    assert.equal(
      state.gate.decisionFor({
        toolName,
        subject: toolName.startsWith('file.')
          ? pathSubject(toolName)
          : { kind: 'operation', operation: toolName },
        escalation: false,
      }),
      'automatic',
      toolName,
    )
  }
  state.setExecutionMode('execute')
  assert.equal(
    state.gate.decisionFor({
      toolName: 'file.write',
      subject: pathSubject('file.write'),
      escalation: false,
    }),
    'automatic',
  )
})
const shellSubject = (extra = {}) => ({
  kind: 'shell-command',
  operation: 'shell.execute',
  commandDigest: 'sha256:x',
  displayCommand: 'git status',
  prefixCandidate: null,
  escalation: false,
  network: false,
  ...extra,
})

test('workspace-read：读取自动、写/删/Shell 询问（不是 denied）', () => {
  const { gate } = makeGate('workspace-read')
  for (const op of ['file.read', 'file.list', 'file.glob', 'file.grep']) {
    assert.equal(
      gate.decisionFor({
        toolName: op,
        subject: pathSubject(op),
        escalation: false,
      }),
      'automatic',
      op,
    )
  }
  for (const op of [
    'file.write',
    'file.edit',
    'file.mkdir',
    'file.move',
    'file.delete',
  ]) {
    assert.equal(
      gate.decisionFor({
        toolName: op,
        subject: pathSubject(op),
        escalation: false,
      }),
      'ask',
      op,
    )
  }
  assert.equal(
    gate.decisionFor({
      toolName: 'shell.execute',
      subject: shellSubject(),
      escalation: false,
    }),
    'ask',
  )
})

test('ask_user 使用独立交互通道，不触发权限审批', () => {
  const { gate } = makeGate('workspace-read', { override: 'ask-everything' })
  assert.equal(
    gate.decisionFor({
      toolName: 'ask_user',
      subject: { kind: 'operation', operation: 'ask_user' },
      escalation: false,
    }),
    'automatic',
  )
})

test('workspace-write：写/移动自动，删除仍逐次询问', () => {
  const { gate } = makeGate('workspace-write')
  for (const op of ['file.write', 'file.edit', 'file.mkdir', 'file.move']) {
    assert.equal(
      gate.decisionFor({
        toolName: op,
        subject: pathSubject(op),
        escalation: false,
      }),
      'automatic',
      op,
    )
  }
  assert.equal(
    gate.decisionFor({
      toolName: 'file.delete',
      subject: pathSubject('file.delete'),
      escalation: false,
    }),
    'ask',
  )
})

test('workspace-full：全部 automatic（仍受沙箱与 no-read 硬边界）', () => {
  const { gate } = makeGate('workspace-full')
  for (const op of [
    'file.write',
    'file.edit',
    'file.delete',
    'file.move',
    'file.mkdir',
    'shell.execute',
  ]) {
    assert.equal(
      gate.decisionFor({
        toolName: op,
        subject: op === 'shell.execute' ? shellSubject() : pathSubject(op),
        escalation: false,
      }),
      'automatic',
      op,
    )
  }
})

test('ask-everything 覆盖项：automatic 全部升为 ask，denied 不变', () => {
  const { gate } = makeGate('workspace-write', { override: 'ask-everything' })
  const editRequest = {
    toolName: 'file.edit',
    subject: pathSubject('file.edit'),
    escalation: false,
  }
  assert.equal(
    gate.decisionFor({
      toolName: 'file.read',
      subject: pathSubject('file.read'),
      escalation: false,
    }),
    'ask',
  )
  assert.equal(gate.decisionFor(editRequest), 'ask')
  assert.equal(gate.approvalOverrideAppliesTo(editRequest), true)
  assert.equal(
    gate.approvalOverrideAppliesTo({
      toolName: 'file.delete',
      subject: pathSubject('file.delete'),
      escalation: false,
    }),
    false,
    '本来就要求审批的删除操作不能误报为覆盖项触发',
  )
  // 无工作区硬拒绝不被覆盖项软化。
  const noWs = makeGate('workspace-full', {
    override: 'ask-everything',
    hasWorkspace: false,
  }).gate
  assert.equal(
    noWs.decisionFor({
      toolName: 'file.write',
      subject: pathSubject('file.write'),
      escalation: false,
    }),
    'denied',
  )
})

test('无工作区：file.* 拒绝；Shell 仅显式提权进入审批，Danger 不能覆盖', () => {
  const { gate } = makeGate('workspace-full', {
    hasWorkspace: false,
    danger: true,
  })
  assert.equal(
    gate.decisionFor({
      toolName: 'file.read',
      subject: pathSubject('file.read'),
      escalation: false,
    }),
    'denied',
  )
  assert.equal(
    gate.decisionFor({
      toolName: 'shell.execute',
      subject: shellSubject(),
      escalation: false,
    }),
    'denied',
  )
  assert.equal(
    gate.decisionFor({
      toolName: 'shell.execute',
      subject: shellSubject({ escalation: true }),
      escalation: true,
    }),
    'ask',
  )
})

test('Danger lease 生效跳过内置审批；撤销立即恢复 preset 决策', () => {
  const { gate, setDanger } = makeGate('workspace-read', {
    override: 'ask-everything',
  })
  assert.equal(
    gate.decisionFor({
      toolName: 'file.delete',
      subject: pathSubject('file.delete'),
      escalation: false,
    }),
    'ask',
  )
  setDanger(true)
  assert.equal(
    gate.decisionFor({
      toolName: 'file.delete',
      subject: pathSubject('file.delete'),
      escalation: false,
    }),
    'automatic',
  )
  // MCP/未知工具不被 Danger 旁路。
  assert.equal(
    gate.decisionFor({
      toolName: 'server/tool-a',
      subject: { kind: 'operation', operation: 'server/tool-a' },
      escalation: false,
    }),
    'ask',
  )
  setDanger(false)
  assert.equal(
    gate.decisionFor({
      toolName: 'file.delete',
      subject: pathSubject('file.delete'),
      escalation: false,
    }),
    'ask',
  )
})

test('MCP 与未知工具默认 ask；纯计算白名单 automatic', () => {
  const { gate } = makeGate('workspace-read')
  const operationSubject = (operation) => ({ kind: 'operation', operation })
  assert.equal(
    gate.decisionFor({
      toolName: 'some-server/some-tool',
      subject: operationSubject('some-server/some-tool'),
      escalation: false,
    }),
    'ask',
  )
  for (const tool of [
    'get_current_time',
    'web.fetch',
    'skill.use',
    'manage_plan',
    'memory.remember',
    'task',
  ]) {
    assert.equal(
      gate.decisionFor({
        toolName: tool,
        subject: operationSubject(tool),
        escalation: false,
      }),
      'automatic',
      tool,
    )
  }
})

test('legacy 双轨兼容映射：新字段优先、trusted→full、缺省 workspace-read', () => {
  assert.equal(DEFAULT_PRESET, 'workspace-read')
  assert.equal(
    resolveInputPreset({ permissionPreset: 'workspace-write' }),
    'workspace-write',
  )
  // legacy：workspace / read-only 都收敛为最窄日常档。
  assert.equal(
    resolveInputPreset({ permissionMode: 'workspace' }),
    'workspace-read',
  )
  assert.equal(
    resolveInputPreset({ permissionMode: 'read-only' }),
    'workspace-read',
  )
  // legacy：trusted=true 映射 workspace-full。
  assert.equal(
    resolveInputPreset({ permissionMode: 'workspace', trusted: true }),
    'workspace-full',
  )
  // 新旧冲突时新字段优先。
  assert.equal(
    resolveInputPreset({
      permissionPreset: 'workspace-read',
      trusted: true,
    }),
    'workspace-read',
  )
  assert.equal(resolveInputPreset({}), 'workspace-read')
})

test('工作区外提权不因 workspace-full / workspace-write 自动放行（§6.1 工作区外=ask escalation）', () => {
  const full = makeGate('workspace-full').gate
  assert.equal(
    full.decisionFor({
      toolName: 'shell.execute',
      subject: shellSubject({ escalation: true }),
      escalation: true,
    }),
    'ask',
  )
  const write = makeGate('workspace-write').gate
  assert.equal(
    write.decisionFor({
      toolName: 'shell.execute',
      subject: shellSubject({ escalation: true }),
      escalation: true,
    }),
    'ask',
  )
  // Danger 租约是唯一能旁路此审批的档位（启用时已向用户声明）。
  const danger = makeGate('workspace-read')
  danger.setDanger(true)
  assert.equal(
    danger.gate.decisionFor({
      toolName: 'shell.execute',
      subject: shellSubject({ escalation: true }),
      escalation: true,
    }),
    'automatic',
  )
})

test('session presets distinguish project reads, writes, deletions and external sources', (t) => {
  const f = fixture(t)
  for (const [name, args, expected] of [
    [
      'history.query',
      { scope: 'current_session' },
      ['automatic', 'automatic', 'automatic'],
    ],
    ['history.query', { scope: 'project' }, ['ask', 'ask', 'ask']],
    [
      'skill.preview_install',
      { scope: 'project', path: f.workspace },
      ['automatic', 'automatic', 'automatic'],
    ],
    ...[
      'skill.install',
      'skill.update',
      'skill.save',
      'agent_team.create',
      'agent_team.update',
    ].map((name) => [
      name,
      { scope: 'project', path: f.workspace },
      ['ask', 'automatic', 'automatic'],
    ]),
    ['agent_team.delete', { scope: 'project' }, ['ask', 'ask', 'automatic']],
    [
      'agent_team.update',
      { scope: 'project', removeRoleIds: ['r'] },
      ['ask', 'ask', 'automatic'],
    ],
    [
      'skill.update',
      { scope: 'global', path: f.workspace },
      ['ask', 'ask', 'ask'],
    ],
    [
      'skill.install',
      { scope: 'project', path: f.root },
      ['ask', 'ask', 'ask'],
    ],
  ]) {
    for (const [i, preset] of [
      'workspace-read',
      'workspace-write',
      'workspace-full',
    ].entries()) {
      const request = {
        toolName: name,
        ...buildApprovalSubject(name, args),
        escalation: false,
        application: applicationAccess(name, args, f.workspace, f.project.id),
      }
      const opts = {
        preset,
        hasWorkspace: true,
        approvalOverride: 'default',
        dangerActive: () => false,
      }
      assert.equal(
        new PermissionGate(opts).decisionFor(request),
        expected[i],
        name,
      )
      assert.equal(
        new PermissionGate({
          ...opts,
          approvalOverride: 'ask-everything',
        }).decisionFor(request),
        'ask',
        name,
      )
      assert.equal(
        new PermissionGate({
          ...opts,
          executionMode: () => 'plan',
        }).decisionFor(request),
        ['history.query', 'skill.preview_install'].includes(name)
          ? expected[i]
          : 'denied',
        name,
      )
    }
  }
})
