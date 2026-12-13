import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

const result = await build({
  stdin: {
    contents: `export { useWorkspacePanel } from './frontend/hooks/workspace/useWorkspacePanel.ts'
      export { useDataRefreshers } from './frontend/hooks/useDataRefreshers.ts'
      export { FileViewerPanel } from './frontend/features/workspace/files/FileViewerPanel.tsx'`,
    resolveDir: fileURLToPath(new URL('..', import.meta.url)),
  },
  bundle: true,
  format: 'esm',
  write: false,
  jsx: 'automatic',
  plugins: [
    {
      name: 'controlled-ui',
      setup(build) {
        build.onResolve(
          {
            filter:
              /^react(\/jsx-runtime)?$|lib\/transport$|api\/(sessions|providers|projects|agents)$|ui\/icons$|\.\/(ContentView|DelimitedFileView|ExternalEditorMenu|FileBreadcrumbs)$|\/git\/DiffViewer$|\/preview\/(MarkdownFilePreview|BinaryFilePreview)$/,
          },
          (args) => ({ path: args.path, namespace: 'mock' }),
        )
        build.onLoad({ filter: /.*/, namespace: 'mock' }, (args) => ({
          contents:
            args.path === 'react'
              ? `export const createContext=()=>Symbol('context'); export const useState=(...a)=>globalThis.uiHarness.state(...a); export const useRef=(...a)=>globalThis.uiHarness.ref(...a); export const useCallback=f=>f; export const useEffect=()=>{}; export const useImperativeHandle=(ref,create)=>{if(ref)ref.current=create()};`
              : args.path === 'react/jsx-runtime'
                ? `export const jsx=(type,props,key)=>({type,props,key}); export const jsxs=jsx;`
                : args.path.endsWith('transport')
                  ? `export const transport={onEvent:()=>()=>{}};`
                  : args.path.includes('/api/')
                    ? `export const listSessions=id=>globalThis.uiHarness.request('project',id); export const listDelegations=id=>globalThis.uiHarness.request('delegation',id); export const getSessionData=id=>globalThis.uiHarness.request('session',id); export const listProviders=()=>{}; export const listProjects=()=>{};`
                    : `export const ContentView='content'; export const DelimitedFileView='delimited'; export const ExternalEditorMenu='external-editor'; export const FileBreadcrumbs='breadcrumbs'; export const DiffViewer='diff'; export const MarkdownFilePreview='markdown'; export const BinaryFilePreview='binary'; export const FolderIcon='folder';`,
        }))
      },
    },
  ],
})
const { useWorkspacePanel, useDataRefreshers, FileViewerPanel } = await import(
  'data:text/javascript;base64,' +
    Buffer.from(result.outputFiles[0].text).toString('base64')
)
function harness() {
  const slots = []
  let cursor = 0
  const pending = []
  const h = {
    state(initial) {
      const index = cursor++
      if (!(index in slots))
        slots[index] = typeof initial === 'function' ? initial() : initial
      return [
        slots[index],
        (value) => {
          slots[index] =
            typeof value === 'function' ? value(slots[index]) : value
        },
      ]
    },
    ref(initial) {
      const index = cursor++
      return (slots[index] ??= { current: initial })
    },
    request(kind, id) {
      return new Promise((resolve) => pending.push({ kind, id, resolve }))
    },
    render(callback) {
      globalThis.uiHarness = h
      cursor = 0
      return callback()
    },
    pending,
  }
  return h
}
function pageKey(tree) {
  for (const node of [tree.props.children].flat(Infinity)) {
    if (node?.props?.className === 'workspace-tab-page') return node.key
  }
}
test('脏文件行号跳转保持挂载 key，只有显式重载更新 key', () => {
  globalThis.localStorage = { getItem: () => null }
  const h = harness()
  const render = () => h.render(() => useWorkspacePanel('project-a'))
  const key = (state) =>
    pageKey(
      FileViewerPanel({
        project: { id: 'project-a' },
        openTabs: state.openTabs,
        activeTabId: state.activeTabId,
        dirtyPaths: state.dirtyPaths,
        systemReady: true,
      }),
    )
  let state = render()
  state.openFile('a.ts')
  state = render()
  state.setTabDirty('a.ts', true)
  state = render()
  const originalKey = key(state)
  state.openFile('a.ts', 12)
  state = render()
  assert.equal(key(state), originalKey)
  assert.equal(state.openTabs[0].line, 12)
  assert.equal(state.dirtyPaths.has('a.ts'), true)
  state.reloadAllTextTabs(undefined, new Set(['a.ts']))
  state = render()
  assert.notEqual(key(state), originalKey)
})

test('批量保存结束时复查已保存文件和后来变脏的文件', async () => {
  const h = harness()
  const ref = { current: null }
  const dirty = new Map([
    ['a.txt', {}],
    ['b.txt', {}],
  ])
  let finishWrite
  let startWrite
  const delayedWriteStarted = new Promise((resolve) => {
    startWrite = resolve
  })
  const tree = h.render(() =>
    FileViewerPanel({
      project: { id: 'project-a' },
      openTabs: ['a.txt', 'b.txt', 'c.txt'].map((path) => ({ path })),
      activeTabId: 'content:a.txt',
      dirtyPaths: new Set(dirty.keys()),
      systemReady: true,
      ref,
    }),
  )
  for (const page of [tree.props.children].flat(Infinity)) {
    if (page?.props?.className !== 'workspace-tab-page') continue
    const { path, registerSurface } = page.props.children.props
    registerSurface(path, () => ({
      dirtyDraft: () => dirty.get(path) ?? null,
      save: async () => {
        if (path === 'b.txt') {
          await new Promise((resolve) => {
            finishWrite = resolve
            startWrite()
          })
        }
        dirty.delete(path)
        return true
      },
    }))
  }
  const pending = ref.current.saveAllDirty()
  await delayedWriteStarted
  assert.equal(dirty.has('a.txt'), false)
  dirty.set('a.txt', {})
  dirty.set('c.txt', {})
  finishWrite()
  assert.deepEqual(await pending, {
    saved: ['b.txt'],
    failed: ['a.txt', 'c.txt'],
  })
})

test('操作完成时只重载干净文件和已确认放弃的草稿', () => {
  globalThis.localStorage = { getItem: () => null }
  const h = harness()
  const render = () => h.render(() => useWorkspacePanel('project-a'))
  let state = render()
  for (const path of ['clean.txt', 'discard.txt', 'late.txt', 'unreported.txt'])
    state.openFile(path)
  state.setTabDirty('discard.txt', true)
  state.setTabDirty('late.txt', true)
  state.reloadAllTextTabs(
    new Set(['late.txt', 'unreported.txt']),
    new Set(['discard.txt']),
  )
  state = render()
  assert.deepEqual(
    state.openTabs.map((tab) => tab.reloadNonce),
    [1, 1, undefined, undefined],
  )
  assert.deepEqual([...state.dirtyPaths], ['late.txt'])
})

test('连续关闭标签按顺序更新列表、激活项和脏标记', () => {
  globalThis.localStorage = { getItem: () => null }
  const h = harness()
  const render = () => h.render(() => useWorkspacePanel('project-a'))
  let state = render()
  state.openFile('a.ts')
  state.openFile('b.ts')
  state.openDiff('b.ts')
  state.setTabDirty('a.ts', true)
  state.setTabDirty('b.ts', true)
  state = render()

  state.closeTab('diff:b.ts')
  state.closeTab('content:a.ts')
  state = render()
  assert.deepEqual(
    state.openTabs.map((tab) => tab.path),
    ['b.ts'],
  )
  assert.equal(state.activeTabId, 'content:b.ts')
  assert.deepEqual([...state.dirtyPaths], ['b.ts'])

  state.openFile('c.ts')
  state.closeTab('content:c.ts')
  state.closeTab('content:b.ts')
  state.selectTab('content:c.ts')
  state = render()
  assert.deepEqual(state.openTabs, [])
  assert.equal(state.activeTabId, null)
  assert.equal(state.dirtyPaths.size, 0)
})

test('延迟关闭不能移除同一路径重新打开的标签', () => {
  globalThis.localStorage = { getItem: () => null }
  const h = harness()
  const render = () => h.render(() => useWorkspacePanel('project-a'))
  let state = render()
  state.openFile('notes.txt')
  state = render()
  const old = state.openTabs[0]
  state.closeTab('content:notes.txt')
  state.openFile('notes.txt')
  state.setTabDirty('notes.txt', true)
  state.closeTab('content:notes.txt', old)
  state = render()
  assert.equal(state.openTabs.length, 1)
  assert.notEqual(state.openTabs[0].openedAt, old.openedAt)
  assert.equal(state.dirtyPaths.has('notes.txt'), true)
})

test('路径栏与同一文件的差异视图有独立 key，切换时只渲染当前路径', () => {
  const h = harness()
  const openTabs = [
    { path: 'a.ts', mode: 'diff' },
    { path: 'b.ts', mode: 'diff' },
  ]
  for (const path of ['a.ts', 'b.ts']) {
    const tree = h.render(() =>
      FileViewerPanel({
        project: { id: 'project-a' },
        openTabs,
        activeTabId: `diff:${path}`,
        dirtyPaths: new Set(),
        systemReady: true,
      }),
    )
    const nodes = [tree.props.children].flat(Infinity)
    const bars = nodes.filter(
      (node) => node?.props?.className === 'workspace-file-context',
    )
    const diff = nodes.find((node) => node?.type === 'diff')
    assert.equal(bars.length, 1)
    assert.equal(bars[0].props['data-active-file'], path)
    assert.equal(diff.props.path, path)
    assert.notEqual(bars[0].key, diff.key)
  }
})

test('会话列表和委派乱序响应、清空会话后的旧响应不会覆盖当前状态', async () => {
  const h = harness()
  const shown = {}
  const noop = () => {}
  const deps = {
    activeSessionId: 'a',
    sessionRequestRef: { current: 0 },
    setSessionData: (v) => {
      shown.session = v
    },
    setAllSessions: (v) => {
      shown.sessions = v
    },
    setDelegations: (v) => {
      shown.delegation = v
    },
    setProfiles: noop,
    setProjects: noop,
  }
  let refresh = h.render(() => useDataRefreshers(deps))
  const oldSessions = refresh.refreshSessions()
  const oldDelegation = refresh.refreshDelegations('a')
  deps.activeSessionId = 'b'
  refresh = h.render(() => useDataRefreshers(deps))
  const newSessions = refresh.refreshSessions()
  const newDelegation = refresh.refreshDelegations('b')
  // listSessions 不带参数，两次并发的会话列表请求按发出顺序排列。
  const sessionListRequests = h.pending.filter((p) => p.kind === 'project')
  sessionListRequests[1].resolve({ sessions: ['B'] })
  h.pending.find((p) => p.kind === 'delegation' && p.id === 'b').resolve(['b'])
  await Promise.all([newSessions, newDelegation])
  sessionListRequests[0].resolve({ sessions: ['A'] })
  h.pending.find((p) => p.kind === 'delegation' && p.id === 'a').resolve(['a'])
  await Promise.all([oldSessions, oldDelegation])
  assert.deepEqual(shown.sessions, ['B'])
  assert.deepEqual(shown.delegation, ['b'])
  const oldSession = refresh.refreshSessionData('b')
  deps.activeSessionId = null
  h.render(() => useDataRefreshers(deps))
  h.pending.find((p) => p.kind === 'session').resolve('old session')
  await oldSession
  assert.equal(shown.session, undefined)
})

test('旧历史页不会写入其他会话或覆盖已移动的分页游标', async () => {
  const h = harness()
  const cursor = (rowId) => ({ createdAt: '2026-10-09T00:00:00.000Z', rowId })
  const page = (id, rowId) => ({
    session: { id },
    messages: [{ id: String(rowId), runId: null }],
    positions: { [rowId]: cursor(rowId) },
    nextBefore: cursor(rowId),
    runs: [],
    toolCalls: [],
    runEvents: [],
    plans: [],
  })
  let data = page('a', 2)
  const noop = () => {}
  const deps = {
    activeSessionId: 'a',
    sessionRequestRef: { current: 0 },
    setSessionData: (value) => {
      data = typeof value === 'function' ? value(data) : value
    },
    setAllSessions: noop,
    setDelegations: noop,
    setProfiles: noop,
    setProjects: noop,
  }
  let refresh = h.render(() => useDataRefreshers(deps))
  const old = refresh.loadOlderHistory('a', cursor(2))
  deps.activeSessionId = 'b'
  data = page('b', 3)
  refresh = h.render(() => useDataRefreshers(deps))
  h.pending[0].resolve(page('a', 1))
  await old
  assert.equal(data.session.id, 'b')
  deps.activeSessionId = 'a'
  data = page('a', 2)
  refresh = h.render(() => useDataRefreshers(deps))
  const moved = refresh.loadOlderHistory('a', cursor(2))
  data = page('a', 1)
  h.pending[1].resolve(page('a', 0))
  await moved
  assert.equal(data.messages[0].id, '1')
  const accepted = refresh.loadOlderHistory('a', cursor(1))
  h.pending[2].resolve({ ...page('a', 0), nextBefore: null })
  await accepted
  assert.deepEqual(
    data.messages.map((m) => m.id),
    ['0', '1'],
  )
  assert.equal(data.nextBefore, null)
})

test('workspace starts closed without a saved preference, honors explicit choices and opens files on demand', () => {
  for (const [stored, expected] of [
    [null, false],
    ['0', false],
    ['1', true],
  ]) {
    globalThis.localStorage = {
      getItem: (key) => (key === 'reflexion.workspacePanel' ? stored : null),
    }
    const h = harness()
    const render = () => h.render(() => useWorkspacePanel('project-a'))
    let state = render()
    assert.equal(state.workspaceOpen, expected)
    state.setWorkspaceOpen(true)
    assert.equal(render().workspaceOpen, true)
    state.setWorkspaceOpen(false)
    state.openFile('a.ts')
    state = render()
    assert.equal(state.workspaceOpen, true)
    state.setWorkspaceOpen(false)
    state.openDiff('b.ts')
    assert.equal(render().workspaceOpen, true)
  }
})

test('repeated file navigation changes the request identity without remounting or retaining an old line request', () => {
  globalThis.localStorage = { getItem: () => null }
  const h = harness()
  const render = () => h.render(() => useWorkspacePanel('project-a'))
  let state = render()
  state.openFile('a.ts', 47)
  state = render()
  const first = state.openTabs[0]
  state.openFile('a.ts', 47)
  state = render()
  assert.equal(state.openTabs.length, 1)
  assert.notEqual(state.openTabs[0].nonce, first.nonce)
  assert.equal(state.openTabs[0].line, 47)
  assert.equal(state.openTabs[0].reloadNonce, first.reloadNonce)
  state.openFile('a.ts')
  state = render()
  assert.equal(state.openTabs[0].line, undefined)
  assert.notEqual(state.openTabs[0].nonce, first.nonce)
})
