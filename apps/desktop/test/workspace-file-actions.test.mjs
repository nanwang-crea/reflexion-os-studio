import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { build } from 'esbuild'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const root = fileURLToPath(new URL('..', import.meta.url))
const directory = mkdtempSync(join(tmpdir(), 'file-actions-'))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = join(directory, 'tabs.mjs')
await build({
  absWorkingDir: root,
  stdin: {
    contents:
      "export * from './frontend/hooks/workspace/file-mutation-tabs'; export * from './frontend/features/workspace/files/actions/file-name';",
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  outfile,
})
const { applyFileMutation, fileNameError } = await import(
  pathToFileURL(outfile).href
)
const tabs = [
  { path: 'docs/a.md' },
  { path: 'docs/sub/b.md', mode: 'diff' },
  { path: 'docs-other/c.md' },
]
test('directory rename follows content and diff tabs while preserving similar prefixes', () => {
  const result = applyFileMutation(
    tabs,
    'diff:docs/sub/b.md',
    new Set(['docs/a.md', 'docs-other/c.md']),
    { action: 'move', path: 'docs', to: 'notes' },
  )
  assert.deepEqual(
    result.tabs.map((tab) => tab.path),
    ['notes/a.md', 'notes/sub/b.md', 'docs-other/c.md'],
  )
  assert.equal(result.activeId, 'diff:notes/sub/b.md')
  assert.deepEqual([...result.dirtyPaths], ['docs-other/c.md'])
})
test('directory deletion closes descendants and selects a remaining tab', () => {
  const result = applyFileMutation(
    tabs,
    'content:docs/a.md',
    new Set(['docs/a.md']),
    {
      action: 'delete',
      path: 'docs',
    },
  )
  assert.deepEqual(result.tabs, [{ path: 'docs-other/c.md' }])
  assert.equal(result.activeId, 'content:docs-other/c.md')
  assert.equal(result.dirtyPaths.size, 0)
  const empty = applyFileMutation([tabs[0]], 'content:docs/a.md', new Set(), {
    action: 'delete',
    path: 'docs/a.md',
  })
  assert.equal(empty.activeId, null)
})

test('a move replaces stale destination tabs of the same type', () => {
  const dest = { path: 'new.txt', openedAt: 1 }
  const destDiff = { ...dest, mode: 'diff', openedAt: 2 }
  const source = { path: 'old.txt', openedAt: 3 }
  const sourceDiff = { ...source, mode: 'diff', openedAt: 4 }
  const result = applyFileMutation(
    [dest, destDiff, source, sourceDiff],
    'content:new.txt',
    new Set(['new.txt', 'unrelated.txt']),
    { action: 'move', path: 'old.txt', to: 'new.txt' },
  )
  assert.deepEqual(result.tabs, [
    { ...source, path: 'new.txt' },
    { ...sourceDiff, path: 'new.txt' },
  ])
  assert.equal(result.activeId, 'content:new.txt')
  assert.deepEqual([...result.dirtyPaths], ['unrelated.txt'])
})

test('inline names allow Unicode and reject traversal, separators and Windows reserved names', () => {
  for (const name of ['新文件.md', '.gitignore', 'component.test.tsx', '目录'])
    assert.equal(fileNameError(name), null, name)
  for (const name of [
    '',
    '.',
    '..',
    '../a',
    'a/b',
    'CON',
    'aux.txt',
    'a:',
    'name.',
  ])
    assert.notEqual(fileNameError(name), null, name)
})
