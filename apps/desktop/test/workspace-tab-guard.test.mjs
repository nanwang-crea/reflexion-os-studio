import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

const built = await build({
  stdin: {
    contents: `export { useWorkspaceTabGuard } from './frontend/hooks/workspace/useWorkspaceTabGuard'
      export { tabIdOf } from './frontend/features/workspace/types'`,
    resolveDir: fileURLToPath(new URL('..', import.meta.url)),
  },
  bundle: true,
  format: 'esm',
  write: false,
  plugins: [
    {
      name: 'host-and-hooks',
      setup(build) {
        build.onResolve(
          {
            filter:
              /^react$|@tauri-apps\/api\/(core|window)$|lib\/environment$/,
          },
          (args) => ({ path: args.path, namespace: 'mock' }),
        )
        build.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({
          contents:
            path === 'react'
              ? `export const useCallback=f=>f; export const useRef=value=>globalThis.guardHarness.ref(value); export const useEffect=f=>globalThis.guardHarness.effect(f);`
              : path.endsWith('environment')
                ? `export const isDesktopHost=true;`
                : path.endsWith('core')
                  ? `export const invoke=(...args)=>globalThis.guardHarness.invoke(...args);`
                  : `export const getCurrentWindow=()=>globalThis.guardHarness.getWindow();`,
        }))
      },
    },
  ],
})
// Build a separate browser copy so the environment flag matches module loading.
const desktopSource = built.outputFiles[0].text
const load = (source) =>
  import(
    'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
  )
const desktop = await load(desktopSource)
const browser = await load(
  desktopSource.replace(
    'var isDesktopHost = true',
    'var isDesktopHost = false',
  ),
)
const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}
function setup(t, host = desktop) {
  const effects = []
  const refs = []
  let cursor = 0
  const notices = []
  const invocations = []
  let handler
  let removed = 0
  const h = {
    ref(value) {
      return (refs[cursor++] ??= { current: value })
    },
    effect(fn) {
      if (!h.mounted) effects.push(fn)
    },
    invoke: async (command) => {
      invocations.push(command)
    },
    getWindow: () => ({
      onCloseRequested: async (callback) => {
        handler = callback
        return () => removed++
      },
    }),
  }
  globalThis.guardHarness = h
  const deps = {
    projectId: 'project-a',
    openTabs: [],
    dirtyPaths: new Set(),
    closeTab() {},
    resetWorkspaceFiles() {},
    confirmAction: async () => 'cancel',
    setNotice: (message) => notices.push(message),
    filePanelRef: { current: null },
  }
  const render = () => {
    cursor = 0
    const guard = host.useWorkspaceTabGuard(deps)
    h.mounted = true
    return guard
  }
  render()
  const cleanup = effects[0]()
  t.after(() => cleanup?.())
  return {
    h,
    deps,
    render,
    cleanup,
    notices,
    invocations,
    removed: () => removed,
    fire() {
      let prevented = false
      handler({
        preventDefault() {
          prevented = true
        },
      })
      assert.equal(prevented, true)
    },
  }
}

test('a dirty filename ending in #diff is guarded separately from the diff tab', async (t) => {
  const s = setup(t)
  const diff = { path: 'notes.txt', mode: 'diff' }
  const content = { path: 'notes.txt#diff' }
  const closed = []
  const prompts = []
  s.deps.openTabs = [diff, content]
  s.deps.dirtyPaths = new Set([content.path])
  s.deps.closeTab = (id) => closed.push(id)
  s.deps.confirmAction = async (dialog) => {
    prompts.push(dialog)
    return 'cancel'
  }
  const { requestCloseTab } = s.render()
  const diffId = desktop.tabIdOf(diff)
  const contentId = desktop.tabIdOf(content)
  assert.notEqual(diffId, contentId)
  await requestCloseTab(contentId)
  assert.equal(prompts.length, 1)
  assert.match(prompts[0].message, /notes\.txt#diff/)
  assert.deepEqual(closed, [])
  await requestCloseTab(diffId)
  assert.deepEqual(closed, [diffId])
  assert.equal(prompts.length, 1)
})

test('save and close keeps the tab when the editor still has unsaved content', async (t) => {
  const s = setup(t)
  s.deps.openTabs = [{ path: 'notes.txt' }]
  s.deps.dirtyPaths = new Set(['notes.txt'])
  s.deps.confirmAction = async () => 'confirm'
  const closed = []
  s.deps.closeTab = (id) => closed.push(id)
  s.deps.filePanelRef.current = {
    saveDirty: async () => false,
    getDirtyDrafts: () => new Map(),
  }
  const { requestCloseTab } = s.render()
  await requestCloseTab('content:notes.txt')
  assert.deepEqual(closed, [])
  assert.match(s.notices[0], /已保留标签页/)
})

test('save and close stops before writing if the confirmed tab was replaced', async (t) => {
  const s = setup(t)
  const tab = { path: 'notes.txt', openedAt: 1 }
  s.deps.openTabs = [tab]
  s.deps.dirtyPaths = new Set([tab.path])
  const closed = []
  const writes = []
  s.deps.closeTab = (id) => closed.push(id)
  s.deps.filePanelRef.current = {
    saveDirty: async (path) => {
      writes.push(path)
      return true
    },
    getDirtyDrafts: () => new Map(),
  }
  s.deps.confirmAction = async () => {
    s.deps.openTabs = [{ ...tab, openedAt: 2 }]
    s.render()
    return 'confirm'
  }
  await s.render().requestCloseTab('content:notes.txt')
  assert.deepEqual(writes, [])
  assert.deepEqual(closed, [])
})

test('a delayed save never closes a file in a different project', async (t) => {
  const s = setup(t)
  const tab = { path: 'notes.txt', openedAt: 1 }
  s.deps.openTabs = [tab]
  s.deps.dirtyPaths = new Set([tab.path])
  s.deps.confirmAction = async () => 'confirm'
  const closed = []
  s.deps.closeTab = (id) => closed.push(id)
  let finishSave
  let startSave
  const started = new Promise((resolve) => {
    startSave = resolve
  })
  s.deps.filePanelRef.current = {
    saveDirty: () =>
      new Promise((resolve) => {
        finishSave = resolve
        startSave()
      }),
    getDirtyDrafts: () => new Map(),
  }
  const pending = s.render().requestCloseTab('content:notes.txt')
  await started
  s.deps.projectId = 'project-b'
  s.deps.openTabs = [{ ...tab, openedAt: 2 }]
  s.render()
  finishSave(true)
  await pending
  assert.deepEqual(closed, [])
})

test('switching projects keeps a draft edited after the discard prompt opened', async (t) => {
  const s = setup(t)
  let draft = {}
  let resets = 0
  s.deps.dirtyPaths = new Set(['notes.txt'])
  s.deps.filePanelRef.current = {
    getDirtyDrafts: () => new Map([['notes.txt', draft]]),
  }
  s.deps.resetWorkspaceFiles = () => {
    resets++
  }
  s.deps.confirmAction = async () => {
    draft = {}
    return 'tertiary'
  }
  const guard = s.render()
  assert.equal(await guard.guardedResetWorkspaceFiles(), false)
  assert.equal(resets, 0)
  assert.match(s.notices[0], /未保存修改/)
  s.deps.confirmAction = async () => 'tertiary'
  assert.equal(await guard.guardedResetWorkspaceFiles(), true)
  assert.equal(resets, 1)
})

test('browser never accesses a Tauri window and protects only dirty buffers', (t) => {
  globalThis.window = new EventTarget()
  const s = setup(t, browser)
  s.h.getWindow = () => {
    throw new Error('must not access desktop host')
  }
  const unload = () => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }
  assert.equal(unload(), false)
  s.deps.dirtyPaths = new Set(['edited.ts'])
  s.render()
  assert.equal(unload(), true)
  s.deps.dirtyPaths = new Set()
  s.render()
  assert.equal(unload(), false)
  s.cleanup()
  s.deps.dirtyPaths.add('edited.ts')
  assert.equal(unload(), false)
})

test('desktop closes clean windows through the host command', async (t) => {
  const s = setup(t)
  await flush()
  s.fire()
  await flush()
  assert.deepEqual(s.invocations, ['close_application'])
})

test('desktop cancellation preserves dirty buffers and allows retry', async (t) => {
  const s = setup(t)
  await flush()
  s.deps.dirtyPaths.add('edited.ts')
  s.fire()
  await flush()
  assert.deepEqual(s.invocations, [])
  s.deps.confirmAction = async () => 'confirm'
  s.render()
  s.fire()
  await flush()
  assert.deepEqual(s.invocations, ['close_application'])
})

test('repeated close events share one confirmation', async (t) => {
  const s = setup(t)
  await flush()
  let resolve
  let prompts = 0
  s.deps.dirtyPaths.add('edited.ts')
  s.deps.confirmAction = () => {
    prompts++
    return new Promise((done) => {
      resolve = done
    })
  }
  s.fire()
  s.fire()
  assert.equal(prompts, 1)
  resolve('confirm')
  await flush()
  assert.equal(s.invocations.length, 1)
})

for (const asynchronous of [false, true]) {
  test(`registration failure (${asynchronous ? 'async' : 'sync'}) reports a notice`, async (t) => {
    const s = setup(t)
    s.h.getWindow = () => {
      if (!asynchronous) throw new Error('missing metadata')
      return {
        onCloseRequested: () =>
          Promise.reject(new Error('registration failed')),
      }
    }
    await flush()
    assert.equal(s.notices.length, 1)
    assert.match(s.notices[0], /注册失败/)
  })
}

test('failed close is handled and can be retried', async (t) => {
  const s = setup(t)
  await flush()
  s.h.invoke = async () => {
    throw new Error('host unavailable')
  }
  s.fire()
  await flush()
  assert.match(s.notices[0], /退出失败/)
  s.h.invoke = async (command) => s.invocations.push(command)
  s.fire()
  await flush()
  assert.equal(s.invocations.length, 1)
})

test('late registration after unmount immediately removes the listener', async (t) => {
  const s = setup(t)
  let resolve
  s.h.getWindow = () => ({
    onCloseRequested: () =>
      new Promise((done) => {
        resolve = done
      }),
  })
  await flush()
  s.cleanup()
  let removed = 0
  resolve(() => removed++)
  await flush()
  assert.equal(removed, 1)
})

test('unmount during confirmation never closes the application', async (t) => {
  const s = setup(t)
  await flush()
  let resolve
  s.deps.dirtyPaths.add('edited.ts')
  s.deps.confirmAction = () =>
    new Promise((done) => {
      resolve = done
    })
  s.fire()
  s.cleanup()
  resolve('confirm')
  await flush()
  assert.deepEqual(s.invocations, [])
})
