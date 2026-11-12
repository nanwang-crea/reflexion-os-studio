import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const outfile = join(mkdtempSync(join(tmpdir(), 'reasoning-')), 'r.mjs')
await build({
  absWorkingDir: root,
  stdin: {
    contents: `export { displayReasoningText } from './frontend/features/chat/message/reasoning-text'`,
    resolveDir: root,
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile,
})
const { displayReasoningText } = await import(pathToFileURL(outfile).href)

test('plain reasoning passes through untouched', () => {
  assert.equal(displayReasoningText('先看实现。'), '先看实现。')
  assert.equal(displayReasoningText(''), '')
})

test('signature blocks are stripped from display text', () => {
  const raw = '<signature>EqQBCkYIARgCKkBz</signature>真正的思考内容'
  assert.equal(displayReasoningText(raw), '真正的思考内容')
})

test('incomplete streaming signature yields no text', () => {
  assert.equal(displayReasoningText('<sig'), '')
  assert.equal(displayReasoningText('<signature>EqQBCkYIARgCKkBz'), '')
})

test('text before and after a signature keeps both', () => {
  const raw = '前面的思考<signature>abc==</signature>\n后面的思考'
  assert.equal(displayReasoningText(raw), '前面的思考后面的思考')
})

test('multiple signatures are all removed', () => {
  const raw = 'A<signature>x</signature>B<signature>y</signature>C'
  assert.equal(displayReasoningText(raw), 'ABC')
})

test('signature-only reasoning renders as nothing', () => {
  assert.equal(displayReasoningText('<signature>only</signature>').trim(), '')
})

test('non-signature angle bracket text is preserved', () => {
  assert.equal(
    displayReasoningText('<div>不是签名</div>'),
    '<div>不是签名</div>',
  )
})
