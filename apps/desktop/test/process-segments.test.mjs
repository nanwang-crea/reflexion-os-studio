import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const output = mkdtempSync(join(tmpdir(), 'segments-'))
process.on('exit', () => rmSync(output, { recursive: true, force: true }))
const outfile = join(output, 'segments.mjs')
await build({
  absWorkingDir: root,
  stdin: {
    contents: `export { splitProcessSegments } from './frontend/features/chat/run/process-segments'`,
    resolveDir: root,
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile,
})
const { splitProcessSegments } = await import(pathToFileURL(outfile).href)

const call = (id) => ({
  id,
  toolName: 'file.read',
  args: {},
  status: 'completed',
})
const msg = (id, content = '', reasoning = '') => ({ id, content, reasoning })

test('consecutive process messages form one group', () => {
  const segments = splitProcessSegments([
    { message: msg('a', '', '想一想'), toolCalls: [] },
    { message: msg('b'), toolCalls: [call('c1')] },
  ])
  assert.equal(segments.length, 1)
  assert.deepEqual(
    segments[0].items.map((item) => item.message.id),
    ['a', 'b'],
  )
  assert.equal(segments[0].hasCalls, true)
  assert.equal(segments[0].hasReasoning, true)
  assert.equal(segments[0].last, true)
})

test('visible reply text ends a group and becomes an always-visible text segment', () => {
  const segments = splitProcessSegments([
    { message: msg('a', '', '想一想'), toolCalls: [call('c1')] },
    { message: msg('reply', '这是中间正文'), toolCalls: [] },
    { message: msg('b', '', '再想想'), toolCalls: [call('c2')] },
  ])
  assert.deepEqual(
    segments.map((segment) => segment.kind),
    ['group', 'text', 'group'],
  )
  assert.deepEqual(
    segments.map((segment) => segment.items.map((item) => item.message.id)),
    [['a'], ['reply'], ['b']],
  )
  // 只有过程组参与"跟随最新"标记。
  assert.deepEqual(
    segments.map((segment) => segment.last),
    [false, false, true],
  )
})

test('a reply carrying both text and reasoning splits into text plus group', () => {
  const segments = splitProcessSegments([
    { message: msg('a', '', '第一段思考'), toolCalls: [call('c1')] },
    { message: msg('mixed', '正文', '第二段思考'), toolCalls: [] },
  ])
  assert.deepEqual(
    segments.map((segment) => segment.kind),
    ['group', 'text', 'group'],
  )
  assert.deepEqual(
    segments.map((segment) => segment.items.map((item) => item.message.id)),
    [['a'], ['mixed'], ['mixed']],
  )
})

test('streamed reasoning creates a process group before history refresh', () => {
  const item = { message: msg('active'), toolCalls: [] }
  const [group] = splitProcessSegments([item], {}, { active: '还在分析' })
  assert.equal(group.kind, 'group')
  assert.equal(group.hasReasoning, true)
  assert.deepEqual(group.items, [item])
})

test('completed messages ignore stale streamed text when locating reply segments', () => {
  const completed = { ...msg('done', '已保存的正文'), status: 'completed' }
  const tool = { ...msg('tool'), status: 'completed' }
  const segments = splitProcessSegments(
    [
      { message: completed, toolCalls: [] },
      { message: tool, toolCalls: [call('read')] },
    ],
    { done: '', tool: '旧流式缓存' },
  )
  assert.deepEqual(
    segments.map(({ key }) => key),
    ['done:text', 'tool'],
  )
})

test('empty messages fold into the group without creating a new one', () => {
  const segments = splitProcessSegments([
    { message: msg('a', '', '想一想'), toolCalls: [] },
    { message: msg('empty'), toolCalls: [] },
    { message: msg('b'), toolCalls: [call('c1')] },
  ])
  assert.equal(segments.length, 1)
  assert.deepEqual(
    segments[0].items.map((item) => item.message.id),
    ['a', 'empty', 'b'],
  )
})

test('no process content yields no groups', () => {
  assert.deepEqual(
    splitProcessSegments([{ message: msg('empty'), toolCalls: [] }]),
    [],
  )
  assert.deepEqual(splitProcessSegments([]), [])
})

test('blank saved and streamed replies do not add rows or split tool groups', () => {
  const segments = splitProcessSegments(
    [
      { message: msg('saved', ' \n\t'), toolCalls: [call('first')] },
      { message: msg('streamed'), toolCalls: [call('second')] },
    ],
    { streamed: '\n  ' },
  )
  assert.deepEqual(
    segments.map((segment) => segment.kind),
    ['group'],
  )
  assert.deepEqual(
    segments[0].items.map((item) => item.message.id),
    ['saved', 'streamed'],
  )
})
