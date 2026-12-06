import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  mkdirSync,
  realpathSync,
  writeFileSync,
  readFileSync,
  existsSync,
  symlinkSync,
  linkSync,
} from 'node:fs'
import { join } from 'node:path'
import { fixture } from './fixtures/skill-packages.mjs'
import { createSkillInstallTool } from '../dist/agent/tools/skill-installation.js'
import { createSkillUseTool } from '../dist/agent/tools/skills.js'
import { createToolRegistry } from '../dist/agent/tools/index.js'
import {
  PermissionGate,
  buildApprovalChoices,
  buildApprovalSubject,
  ApprovalGateway,
} from '../dist/agent/permissions/index.js'
import { executeToolCall } from '../dist/agent/run/tool-executor.js'
import { createRunExecutionState } from '../dist/agent/run/run-state.js'
import { RunEventEmitter } from '../dist/events.js'

function setup(t) {
  const f = fixture(t)
  const path = join(f.workspace, 'local-helper')
  mkdirSync(join(path, 'assets'), { recursive: true })
  mkdirSync(join(path, 'scripts'))
  writeFileSync(
    join(path, 'SKILL.md'),
    '---\nname: local-helper\ndescription: Local helper\n---\nUse the bundled assets.\n',
  )
  writeFileSync(join(path, 'assets', 'sample.bin'), Buffer.from([0, 255, 12]))
  writeFileSync(
    join(path, 'scripts', 'test.mjs'),
    'throw new Error("must not execute")',
  )
  const session = f.store.sessions.create(f.project.id, 'install')
  const run = f.store.runs.create({
    sessionId: session.id,
    providerId: 'test',
    model: 'test',
  })
  const events = []
  const emitter = new RunEventEmitter(run.id, (event) => events.push(event))
  const ctx = {
    store: f.store,
    runId: run.id,
    sessionId: session.id,
    projectId: f.project.id,
    workspaceRoot: f.workspace,
    skills: f.service.registry,
    skillTools: f.service,
    emitter,
    system: null,
    mcp: null,
  }
  return { ...f, path, session, run, ctx, events, emitter }
}
const signal = () => new AbortController().signal

test('preview does not install; directory import preserves binary and script resources and is immediately usable', async (t) => {
  const f = setup(t)
  const args = { path: 'local-helper', scope: 'project' }
  const preview = await createSkillInstallTool(
    f.ctx,
    'preview_install',
  ).execute({
    args,
    signal: signal(),
  })
  assert.equal(preview.data.installed, false)
  assert.equal(f.store.plugins.get('local-helper'), null)
  const installed = await createSkillInstallTool(f.ctx).execute({
    args,
    signal: signal(),
  })
  assert.equal(installed.data.projectId, f.project.id)
  const target = f.store.plugins.get('local-helper').installPath
  assert.deepEqual(
    readFileSync(join(target, 'assets', 'sample.bin')),
    Buffer.from([0, 255, 12]),
  )
  assert.ok(existsSync(join(target, 'scripts', 'test.mjs')))
  const used = await createSkillUseTool(
    f.service.registry,
    f.project.id,
  ).execute({ args: { skillId: 'local-helper' } })
  assert.equal(used.isError, false)
  assert.equal(f.service.registry.get('local-helper', null), null)
  await assert.rejects(
    createSkillInstallTool(f.ctx).execute({ args, signal: signal() }),
    /already installed/,
  )
})

test('absolute single file supports global install without a project; cancellation and invalid scope leave no installation', async (t) => {
  const f = setup(t)
  const args = { path: join(f.path, 'SKILL.md'), scope: 'global' }
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(f.service.installLocal(args, null, controller.signal), {
    name: 'AbortError',
  })
  await assert.rejects(
    f.service.installLocal({ ...args, scope: 'project' }, null, signal()),
    /工作区/,
  )
  assert.equal(f.store.plugins.get('local-helper'), null)
  const installed = await f.service.installLocal(args, null, signal())
  assert.equal(installed.scope, 'global')
  assert.equal(existsSync(join(installed.installPath, 'assets')), false)
  assert.ok(f.service.registry.get('local-helper', null))
})

test('sensitive package entries and symlink sources are rejected without installing', async (t) => {
  const f = setup(t)
  writeFileSync(join(f.path, 'assets', 'id_rsa'), 'test placeholder')
  await assert.rejects(
    f.service.installLocal({ path: f.path, scope: 'global' }, null, signal()),
    /forbidden/,
  )
  await assert.rejects(
    f.service.previewLocal(
      { path: join(f.root, '.ssh', 'helper'), scope: 'global' },
      null,
      signal(),
    ),
    /敏感/,
  )
  if (process.platform !== 'win32') {
    const link = join(f.root, 'linked')
    symlinkSync(f.path, link)
    await assert.rejects(
      f.service.installLocal({ path: link, scope: 'global' }, null, signal()),
      /symlinks/,
    )
  }
  assert.equal(f.store.plugins.get('local-helper'), null)
})

test('hard-linked skill entry cannot import content from outside the package', async (t) => {
  const f = setup(t)
  const path = join(f.root, 'linked-package')
  mkdirSync(path)
  linkSync(join(f.path, 'SKILL.md'), join(path, 'SKILL.md'))
  await assert.rejects(
    f.service.previewLocal({ path, scope: 'global' }, null, signal()),
    /hard links/,
  )
  assert.equal(f.store.plugins.get('local-helper'), null)
})

test('unclassified installation requests fail closed, bind arguments and respect plan mode', () => {
  for (const name of [
    'skill.install',
    'skill.preview_install',
    'skill.update',
  ]) {
    const a = buildApprovalSubject(name, { path: 'one', scope: 'project' })
    const b = buildApprovalSubject(name, { path: 'two', scope: 'global' })
    assert.notEqual(a.digest, b.digest)
    const opts = {
      preset: 'workspace-full',
      hasWorkspace: true,
      approvalOverride: 'default',
      dangerActive: () => true,
    }
    const request = { toolName: name, subject: a.subject, escalation: false }
    assert.equal(new PermissionGate(opts).decisionFor(request), 'ask')
    assert.equal(
      new PermissionGate({ ...opts, executionMode: () => 'plan' }).decisionFor(
        request,
      ),
      name === 'skill.preview_install' ? 'ask' : 'denied',
    )
    const choices = buildApprovalChoices({
      ...request,
      sandbox: 'workspace-write',
      network: false,
      scope: { sessionId: 's', runId: 'r' },
    })
    assert.deepEqual(choices.map((item) => item.choice.id).sort(), [
      'allow-once',
      'deny',
    ])
  }
})

for (const choice of ['cancel', 'deny', 'allow-once'])
  test(`tool executor ${choice} enforces approval and role allowlist`, async (t) => {
    const f = setup(t)
    const registry = createToolRegistry(f.ctx)
    const request = {
      id: 'install',
      name: 'skill.install',
      arguments: JSON.stringify({ path: f.path, scope: 'project' }),
    }
    assert.equal(registry.validateRequest(request).ok, true)
    assert.equal(
      createToolRegistry({
        ...f.ctx,
        allowedTools: new Set(['skill.use']),
      }).validateRequest(request).ok,
      false,
    )
    const approvals = new ApprovalGateway()
    const controller = new AbortController()
    const execution = executeToolCall(
      {
        store: f.store,
        state: createRunExecutionState(),
        run: f.run,
        gate: new PermissionGate({
          preset: 'workspace-read',
          hasWorkspace: true,
          approvalOverride: 'default',
          dangerActive: () => true,
        }),
        approvals,
        workspaceRoot: f.workspace,
        registry,
        emitter: f.emitter,
        sandboxProvider: null,
        permissionDomainId: f.run.id,
        rootRunId: f.run.id,
      },
      request,
      controller.signal,
    )
    for (
      let i = 0;
      i < 20 && !f.events.some((e) => e.type === 'approval.required');
      i++
    )
      await new Promise((resolve) => setImmediate(resolve))
    assert.ok(f.events.some((e) => e.type === 'approval.required'))
    assert.equal(f.store.plugins.get('local-helper'), null)
    const required = f.events.find((e) => e.type === 'approval.required')
    if (choice === 'cancel') controller.abort()
    else
      assert.equal(approvals.resolveChoice(required.toolCallId, choice), true)
    const result = await execution.catch((error) => ({ isError: true, error }))
    if (choice === 'allow-once') {
      assert.equal(result.isError, false, result.content)
      assert.ok(f.store.plugins.get('local-helper'))
      assert.equal(approvals.resolveChoice(required.toolCallId, choice), false)
    } else assert.equal(f.store.plugins.get('local-helper'), null)
    await assert.rejects(
      createSkillInstallTool({ ...f.ctx, runId: 'missing' }).execute({
        args: { path: f.path, scope: 'global' },
        signal: signal(),
      }),
      /主 Agent/,
    )
  })

test('chat update replaces the full same-version package and preserves scope and enabled state', async (t) => {
  const f = setup(t)
  const source = { path: 'local-helper', scope: 'project' }
  const original = await f.service.installLocal(source, f.project.id, signal())
  const update = createSkillInstallTool(f.ctx, 'update')
  const args = { ...source, id: original.id }
  assert.equal(
    createToolRegistry(f.ctx).validateRequest({
      id: 'update',
      name: 'skill.update',
      arguments: JSON.stringify(args),
    }).ok,
    true,
  )
  await assert.rejects(
    update.execute({
      args: { ...args, path: join(f.path, 'SKILL.md') },
      signal: signal(),
    }),
    /完整目录/,
  )
  await assert.rejects(
    update.execute({ args: { ...args, scope: 'global' }, signal: signal() }),
    /指定范围/,
  )
  writeFileSync(join(f.path, 'scripts', 'test.mjs'), '// updated')
  mkdirSync(join(f.path, 'references'))
  writeFileSync(join(f.path, 'references', 'workflow.md'), 'Updated workflow')
  f.service.toggle(original.id, false)
  const result = await update.execute({ args, signal: signal() })
  assert.deepEqual(result.data, {
    id: original.id,
    version: original.version,
    scope: 'project',
    projectId: f.project.id,
    enabled: false,
  })
  assert.equal(
    readFileSync(join(original.installPath, 'scripts', 'test.mjs'), 'utf8'),
    '// updated',
  )
  assert.equal(
    readFileSync(
      join(original.installPath, 'references', 'workflow.md'),
      'utf8',
    ),
    'Updated workflow',
  )
  assert.equal(f.service.registry.get(original.id, f.project.id), null)
})

test('model receives the version conflict and can update after correcting the source', async (t) => {
  const f = setup(t)
  const entry = join(f.path, 'SKILL.md')
  const unversioned = readFileSync(entry, 'utf8')
  const versioned = (version) =>
    unversioned.replace(
      'name: local-helper',
      `name: local-helper\nmetadata:\n  version: '${version}'`,
    )
  writeFileSync(entry, versioned('1.0.1'))
  const source = { path: 'local-helper', scope: 'project' }
  const installed = await f.service.installLocal(source, f.project.id, signal())
  writeFileSync(entry, unversioned)
  const registry = createToolRegistry(f.ctx)
  const call = (name, args) =>
    registry.call({ id: name, name, arguments: JSON.stringify(args) }, signal())
  const preview = await call('skill.preview_install', source)
  assert.equal(preview.data.installedVersion, '1.0.1')
  const args = { ...source, id: installed.id }
  const conflict = await call('skill.update', args)
  assert.equal(conflict.isError, true)
  assert.equal(conflict.code, 'tool_error')
  assert.match(conflict.content, /1\.0\.0.*1\.0\.1.*未声明 metadata\.version/)
  assert.deepEqual(conflict.data, {
    reason: 'version_conflict',
    candidateVersion: '1.0.0',
    installedVersion: '1.0.1',
  })
  assert.equal(
    readFileSync(join(installed.installPath, 'SKILL.md'), 'utf8'),
    versioned('1.0.1'),
  )
  writeFileSync(entry, versioned('1.0.2'))
  const updated = await call('skill.update', args)
  assert.equal(updated.isError, false)
  assert.equal(updated.data.version, '1.0.2')
})

test('global skill update approval is reusable only for the same session, operation and target', async (t) => {
  const f = setup(t)
  const args = { scope: 'global', path: 'local-helper', id: 'local-helper' }
  const approvals = new ApprovalGateway()
  let approvalOverride = 'default'
  const events = []
  const emitter = new RunEventEmitter(f.run.id, (event) => {
    if (event.type !== 'approval.required') return
    events.push(event)
    queueMicrotask(() =>
      approvals.resolveChoice(
        event.toolCallId,
        events.length === 1 ? 'session:operation' : 'deny',
      ),
    )
  })
  const registry = createToolRegistry(f.ctx)
  const gate = new PermissionGate({
    preset: 'workspace-full',
    hasWorkspace: true,
    get approvalOverride() {
      return approvalOverride
    },
    dangerActive: () => false,
  })
  await f.service.installLocal(args, f.project.id, signal())
  const call = (id, name, params, domain = f.session.id) =>
    executeToolCall(
      {
        store: f.store,
        state: createRunExecutionState(),
        run: f.run,
        gate,
        approvals,
        workspaceRoot: f.workspace,
        registry,
        emitter,
        sandboxProvider: null,
        permissionDomainId: domain,
        rootRunId: f.run.id,
      },
      { id, name, arguments: JSON.stringify(params) },
      signal(),
    )
  assert.equal((await call('1', 'skill.update', args)).isError, false)
  assert.equal((await call('2', 'skill.update', args)).isError, false)
  assert.equal(events.length, 1)
  assert.ok(
    events[0].context.review.includes(JSON.stringify(realpathSync(f.path))),
  )
  assert.equal(
    (await call('3', 'skill.update', { ...args, id: 'other' })).code,
    'permission_denied',
  )
  assert.equal(
    (
      await call('4', 'skill.preview_install', {
        path: f.path,
        scope: 'global',
      })
    ).code,
    'permission_denied',
  )
  assert.equal(
    (await call('5', 'skill.update', args, 'another-session')).code,
    'permission_denied',
  )
  assert.equal(
    (await call('6', 'skill.update', { ...args, path: f.workspace })).code,
    'permission_denied',
  )
  approvalOverride = 'ask-everything'
  assert.equal(
    (await call('7', 'skill.update', args)).code,
    'permission_denied',
  )
  assert.equal(events.length, 6)
  assert.equal(events.at(-1).context.approvalReason, 'ask-everything')
  assert.ok(
    events.at(-1).choices.every((choice) => choice.id !== 'session:operation'),
  )
  approvalOverride = 'default'
  approvals.clearSession(f.session.id)
  assert.equal(
    (await call('8', 'skill.update', args)).code,
    'permission_denied',
  )
})
