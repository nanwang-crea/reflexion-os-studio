import assert from 'node:assert/strict'
import { test } from 'node:test'
import { workspaceFileMutationHandlers } from '../dist/workspace/handlers-files-mutate.js'
import {
  CoreMutationMethodSchema,
  runtimeMethodNames,
  WorkspaceFileMutationSchema,
} from '@reflexion-os-studio/contracts'

const handler = workspaceFileMutationHandlers['workspace.file_mutate']
test('file tree contract is registered and mutations are replay protected', () => {
  assert.ok(runtimeMethodNames.includes('workspace.file_mutate'))
  assert.ok(CoreMutationMethodSchema.safeParse('workspace.file_mutate').success)
  assert.equal(
    WorkspaceFileMutationSchema.safeParse({ action: 'move', path: 'a' })
      .success,
    false,
  )
})
test('UI mutations only reach Rust with the project workspace and validated paths', async () => {
  const calls = []
  const context = {
    store: {
      projects: {
        get: (id) => (id === 'p' ? { folderPath: '/workspace/project' } : null),
      },
    },
    system: {
      available: true,
      request: async (...args) => {
        calls.push(args)
        return { ok: true }
      },
    },
  }
  for (const action of ['create', 'mkdir', 'delete', 'move']) {
    const mutation = {
      action,
      path: 'docs/note.md',
      ...(action === 'move' ? { to: 'docs/renamed.md' } : {}),
    }
    assert.deepEqual(await handler({ projectId: 'p', mutation }, context), {
      ok: true,
    })
    assert.equal(calls.at(-1)[0], 'workspace.file_mutate')
    assert.equal(calls.at(-1)[1].workspaceRoot, '/workspace/project')
  }
  const accepted = calls.length
  for (const mutation of [
    { action: 'create', path: '../outside' },
    { action: 'delete', path: '/outside' },
    { action: 'move', path: 'a', to: '../outside' },
  ]) {
    await assert.rejects(handler({ projectId: 'p', mutation }, context))
  }
  await assert.rejects(
    handler(
      { projectId: 'missing', mutation: { action: 'create', path: 'a' } },
      context,
    ),
  )
  assert.equal(calls.length, accepted)
})
