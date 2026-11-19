import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const output = mkdtempSync(join(tmpdir(), 'completed-run-'))
process.on('exit', () => rmSync(output, { recursive: true, force: true }))
const outfile = join(output, 'render.cjs')
await build({
  stdin: {
    resolveDir: root,
    loader: 'tsx',
    contents: `
      import React from 'react'
      import { renderToStaticMarkup } from 'react-dom/server'
      import { RunBlock } from './frontend/features/chat/run/RunBlock'
      import { CompletedProcessDetails } from './frontend/features/chat/run/CompletedRunProcess'
      import { splitProcessSegments } from './frontend/features/chat/run/process-segments'
      import { policyFor } from './frontend/hooks/ui/runDisplayMode'
      export function renderDetails(items, mode) {
        return renderToStaticMarkup(<CompletedProcessDetails segments={splitProcessSegments(items)}
          policy={policyFor(mode)} renderReply={item => <p>{item.message.content}</p>} />)
      }
      import { setRunDisplayMode } from './frontend/hooks/ui/runDisplayMode'
      export function render(props, mode) {
        setRunDisplayMode(mode)
        return renderToStaticMarkup(<RunBlock {...props} />)
      }
    `,
  },
  bundle: true,
  format: 'cjs',
  platform: 'node',
  jsx: 'automatic',
  loader: { '.css': 'empty' },
  outfile,
})
const { render, renderDetails } = (await import(pathToFileURL(outfile).href))
  .default
const item = (id, content, reasoning = '') => ({
  message: {
    id,
    role: 'assistant',
    runId: 'run',
    status: 'completed',
    content,
    reasoning,
    parts: [],
  },
  toolCalls: [],
})
const progress = item('progress', '中途进度说明', '前期分析')
const final = item('final', '最终交付答案', '最后核对思考')
const props = {
  processItems: [progress, final],
  finalItem: final,
  delegations: [],
  runActive: false,
  streaming: {},
  streamingReasoning: {},
  runDurationMs: 3000,
  runUsage: null,
  runStatus: 'completed',
  canRetry: false,
  onRetry() {},
  projectId: 'project',
}

for (const mode of ['compact', 'standard', 'detailed']) {
  test(`${mode}: finished turn folds progress and reasoning above a single answer`, () => {
    const html = render(props, mode)
    assert.ok(html.includes('aria-expanded="false"'))
    assert.ok(html.includes('处理过程'))
    assert.ok(html.indexOf('处理过程') < html.indexOf('最终交付答案'))
    assert.equal(html.includes('中途进度说明'), false)
    assert.equal(html.includes('最后核对思考'), false)
    assert.equal(html.includes('reasoning-block'), false)
    assert.equal((html.match(/最终交付答案/g) ?? []).length, 1)
  })
}

test('full mode keeps process visible but places final reasoning before the answer', () => {
  const html = render(props, 'verbose')
  assert.ok(html.includes('aria-expanded="true"'))
  for (const text of ['中途进度说明', '前期分析', '最后核对思考']) {
    assert.ok(html.includes(text))
    assert.ok(html.indexOf(text) < html.indexOf('最终交付答案'))
  }
  assert.equal((html.match(/最终交付答案/g) ?? []).length, 1)
})

test('answer without process has no empty disclosure', () => {
  const answer = item('answer', '单独答案')
  const html = render(
    { ...props, processItems: [answer], finalItem: answer },
    'detailed',
  )
  assert.equal(html.includes('处理过程'), false)
  assert.ok(html.includes('单独答案'))
})

test('streaming replies remain visible before completion', () => {
  const html = render({ ...props, runActive: true }, 'detailed')
  assert.ok(html.includes('中途进度说明'))
  assert.ok(html.includes('最终交付答案'))
  assert.equal(html.includes('run-completed-process'), false)
})

for (const mode of ['compact', 'standard']) {
  test(`${mode}: expanded process shows collapsed step summaries`, () => {
    const html = renderDetails([progress, final], mode)
    assert.ok(html.includes('run-process-group'))
    assert.ok(html.includes('aria-expanded="false"'))
    assert.equal(html.includes('reasoning-block'), false)
    assert.equal(html.includes('最后核对思考'), false)
    assert.equal(html.includes('run-process-timeline'), false)
    assert.ok(html.includes('<p>中途进度说明</p>'))
    assert.equal(html.includes('<details'), false)
    assert.equal(html.includes('<summary>进度说明</summary>'), false)
  })
}

test('detailed process retains commentary and reasoning', () => {
  const html = renderDetails([progress, final], 'detailed')
  assert.ok(html.includes('中途进度说明'))
  assert.ok(html.includes('最后核对思考'))
  assert.ok(html.includes('reasoning-block'))
})
