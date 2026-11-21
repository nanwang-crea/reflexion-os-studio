import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { build } from 'esbuild'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const root = fileURLToPath(new URL('..', import.meta.url))
const directory = mkdtempSync(join(tmpdir(), 'question-window-'))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = join(directory, 'geometry.mjs')
await build({
  absWorkingDir: root,
  entryPoints: [
    'frontend/features/chat/interactions/question-window-geometry.ts',
  ],
  bundle: true,
  format: 'esm',
  outfile,
})
const { constrainQuestionWindow } = await import(pathToFileURL(outfile).href)
test('floating question stays reachable after dragging beyond every edge or shrinking the viewport', () => {
  for (const [width, height] of [
    [1200, 800],
    [600, 450],
    [320, 280],
    [240, 160],
  ]) {
    for (const left of [-2000, 2000])
      for (const top of [-2000, 2000]) {
        const frame = constrainQuestionWindow(
          { left, top, width: 900, height: 700 },
          width,
          height,
        )
        assert.ok(frame.left >= 8)
        assert.ok(frame.top >= 8)
        assert.ok(frame.left + frame.width <= width - 8)
        assert.ok(frame.top + frame.height <= height - 8)
      }
  }
})
test('resize preserves minimum usable dimensions and never exceeds available space', () => {
  assert.deepEqual(
    constrainQuestionWindow(
      { left: 30, top: 40, width: 10, height: 10 },
      1000,
      800,
    ),
    { left: 30, top: 40, width: 300, height: 180 },
  )
})
