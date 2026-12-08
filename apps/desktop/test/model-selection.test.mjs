import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { build } from 'esbuild'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const directory = mkdtempSync(join(tmpdir(), 'reflexion-model-selection-'))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = join(directory, 'model-selection.mjs')
await build({
  absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
  stdin: {
    contents: `export * from './frontend/hooks/session/model-selection'; export * from './frontend/hooks/session/model-selection-storage'; export * from './frontend/features/settings/providers/model-routing-draft'`,
    resolveDir: fileURLToPath(new URL('..', import.meta.url)),
  },
  bundle: true,
  format: 'esm',
  outfile,
})
const {
  modelOptionsFor,
  parseModelRouting,
  selectedEffort,
  loadReasoningChoice,
  loadSelectedModelKey,
  saveReasoningChoice,
  saveSelectedModelKey,
} = await import(pathToFileURL(outfile).href)

const provider = {
  id: 'p',
  name: 'Provider',
  models: ['a', 'b', 'c'],
  enabled: true,
  apiFormat: 'openai-responses',
  reasoningEffort: 'medium',
}
const configs = [
  {
    providerId: 'p',
    model: 'a',
    reasoningEffortSupported: true,
    reasoningEffort: 'high',
  },
  {
    providerId: 'p',
    model: 'b',
    reasoningEffortSupported: true,
    reasoningEffort: null,
  },
]

test('model options resolve defaults, inherited settings and unsupported capabilities', () => {
  const options = modelOptionsFor(
    [provider, { ...provider, id: 'disabled', enabled: false }],
    configs,
  )
  assert.equal(options.length, 3)
  assert.equal(options[0].defaultReasoningEffort, 'high')
  assert.equal(options[1].defaultReasoningEffort, 'medium')
  assert.equal(options[2].defaultReasoningEffort, null)
  assert.equal(options[2].reasoningEffortSupported, false)
  assert.equal(
    modelOptionsFor([{ ...provider, apiFormat: 'anthropic' }], configs)[0]
      .reasoningEffortSupported,
    false,
  )
})

test('UI effort is scoped to the selected model and resets when its default changes', () => {
  const options = modelOptionsFor([provider], configs)
  const choice = { key: 'p::a', defaultValue: 'high', value: 'low' }
  assert.equal(selectedEffort(options[0], choice), 'low')
  assert.equal(selectedEffort(options[1], choice), 'medium')
  assert.equal(selectedEffort(options[2], choice), null)
  assert.equal(
    selectedEffort({ ...options[0], defaultReasoningEffort: 'medium' }, choice),
    'medium',
  )
  assert.equal(selectedEffort(options[0], { ...choice, value: null }), null)
  assert.equal(selectedEffort(options[0], null), 'high')
})

test('custom options reject stale selection and incompatible inherited defaults', () => {
  const options = modelOptionsFor(
    [provider],
    [
      {
        ...configs[0],
        reasoningEffort: null,
        reasoningOptions: [{ label: '极高', value: 'xhigh' }],
      },
    ],
  )
  assert.equal(selectedEffort(options[0], null), null)
  const option = { ...options[0], defaultReasoningEffort: 'xhigh' }
  assert.equal(
    selectedEffort(option, {
      key: option.key,
      defaultValue: 'xhigh',
      value: 'high',
    }),
    'xhigh',
  )
  assert.equal(
    selectedEffort(option, {
      key: option.key,
      defaultValue: 'xhigh',
      value: 'xhigh',
    }),
    'xhigh',
  )
})

test('choice remains usable when inherited default is outside supported values', () => {
  const [option] = modelOptionsFor(
    [provider],
    [
      {
        ...configs[0],
        reasoningEffort: null,
        reasoningOptions: [{ label: '极高', value: 'xhigh' }],
      },
    ],
  )
  const defaultValue = selectedEffort(option, null)
  assert.equal(defaultValue, null)
  assert.equal(
    selectedEffort(option, { key: option.key, defaultValue, value: 'xhigh' }),
    'xhigh',
  )
})

test('unknown capabilities and unknown levels remain distinct from unsupported models', () => {
  const unknown = modelOptionsFor([provider], [])[0]
  assert.equal(unknown.reasoningUnavailableReason, '能力未知')
  const levels = modelOptionsFor(
    [provider],
    [
      {
        ...configs[0],
        reasoningEffortSupported: false,
        reasoningCapabilities: {
          thinking: true,
          effort: true,
          options: null,
          source: 'provider',
          checkedAt: null,
        },
      },
    ],
  )[0]
  assert.equal(levels.reasoningUnavailableReason, '等级未知')
  assert.equal(levels.defaultReasoningEffort, null)
  const unsupported = modelOptionsFor(
    [provider],
    [
      {
        ...configs[0],
        reasoningEffortSupported: false,
        reasoningCapabilities: {
          thinking: false,
          effort: false,
          options: null,
          source: 'provider',
          checkedAt: null,
        },
      },
    ],
  )[0]
  assert.equal(unsupported.reasoningUnavailableReason, '不支持调整')
})

test('reasoning preferences survive reload, stay scoped to a model and preserve server default', () => {
  const data = new Map()
  const storage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  }
  const a = { key: 'p::a', defaultValue: 'high', value: 'low' }
  const b = { key: 'p::b', defaultValue: 'medium', value: null }
  saveReasoningChoice(a, storage)
  saveReasoningChoice(b, storage)
  assert.deepEqual(loadReasoningChoice(a.key, storage), a)
  assert.deepEqual(loadReasoningChoice(b.key, storage), b)
  assert.equal(loadReasoningChoice('other::a', storage), null)
  const options = modelOptionsFor([provider], configs)
  assert.equal(
    selectedEffort(options[0], loadReasoningChoice(a.key, storage)),
    'low',
  )
  assert.equal(
    selectedEffort(
      { ...options[0], defaultReasoningEffort: 'medium' },
      loadReasoningChoice(a.key, storage),
    ),
    'medium',
  )
  assert.equal(
    selectedEffort(
      { ...options[0], reasoningOptions: [{ label: '高', value: 'high' }] },
      loadReasoningChoice(a.key, storage),
    ),
    'high',
  )
})

test('invalid or unavailable preference storage falls back without blocking selection', () => {
  for (const raw of [
    'not json',
    '{}',
    '["high",123]',
    '[null]',
    '["high","bad value"]',
  ]) {
    assert.equal(loadReasoningChoice('p::a', { getItem: () => raw }), null)
  }
  const storage = {
    getItem: () => {
      throw Error('unavailable')
    },
    setItem: () => {
      throw Error('quota')
    },
  }
  assert.equal(loadReasoningChoice('p::a', storage), null)
  assert.equal(loadSelectedModelKey(storage), null)
  assert.doesNotThrow(() => saveSelectedModelKey('p::a', storage))
  assert.doesNotThrow(() =>
    saveReasoningChoice(
      { key: 'p::a', defaultValue: 'high', value: 'low' },
      storage,
    ),
  )
})

test('one model can appear in dialogue and generation without ambiguous selection keys', () => {
  const options = modelOptionsFor(
    [provider],
    [
      {
        ...configs[0],
        routing: {
          version: 1,
          chat: 'openai-responses',
          image: {
            create: 'images',
            body: {},
            maxImages: 0,
            output: { url: 'result.url' },
          },
        },
      },
    ],
  ).filter(({ label }) => label === 'a')
  assert.deepEqual(
    options.map(({ purpose }) => purpose),
    ['chat', 'image'],
  )
  assert.notEqual(options[0].key, options[1].key)
  assert.equal(options[1].format, 'configured-images')
  assert.equal(options[1].reasoningEffortSupported, false)
})

test('invalid media configuration identifies the affected field', () => {
  assert.throws(
    () =>
      parseModelRouting(
        JSON.stringify({
          version: 1,
          video: {
            create: 'jobs',
            body: {},
            maxImages: 4,
            imageSlots: 'frames',
            output: { url: 'url' },
          },
        }),
      ),
    /video.maxImages/,
  )
  assert.throws(() => parseModelRouting('{'), /JSON 语法错误/)
})
