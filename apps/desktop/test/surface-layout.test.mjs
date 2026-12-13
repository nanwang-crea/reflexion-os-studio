import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { pdfWorkerAsset } from './fixtures/pdf-worker-asset.mjs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { browserWorkerPaths } from '../../runtime/dist/browser/agent/paths.js'

const desktop = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(
  new URL('../../runtime/package.json', import.meta.url),
)
process.env.PLAYWRIGHT_BROWSERS_PATH = browserWorkerPaths().browsers
const { chromium } = require('playwright')

test('shared surface expands files, retains drafts across browser switches and restores split width', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'surface-layout-'))
  const server = createServer()
  let browser
  try {
    await build({
      absWorkingDir: desktop,
      stdin: {
        contents: `
          import React, { useCallback, useState } from 'react';
          import { createRoot } from 'react-dom/client';
          import { AppMain } from './frontend/AppMain';
          import { nextSurfaceTabSequence } from './frontend/features/right-surface/tab-order';
          import { tabIdOf } from './frontend/features/workspace/types';
          import './frontend/features/browser/browser.css';
          import './frontend/features/workspace/workspace.css';
          import './frontend/styles/style.css';
          function Fixture() {
            const [open, setOpen] = useState(true);
            const [width, setWidth] = useState(460);
            const [session, setSession] = useState('s1');
            const [activeFile, setActiveFile] = useState(tabIdOf({ path: 'a.md' }));
            const [dirtyPaths, setDirtyPaths] = useState(() => new Set());
            const onDirtyChange = useCallback((path, dirty) => setDirtyPaths((before) => {
              if (before.has(path) === dirty) return before;
              const next = new Set(before);
              if (dirty) next.add(path);
              else next.delete(path);
              return next;
            }), []);
            const [tabs, setTabs] = useState(() => [
              { path: 'a.md', openedAt: nextSurfaceTabSequence() },
              { path: 'game/.gitignore', openedAt: nextSurfaceTabSequence() },
            ]);
            window.openCsv = () => {
              const nonce = nextSurfaceTabSequence();
              setTabs((current) => [...current, { path: 'sample.csv', openedAt: nonce, nonce }]);
              setActiveFile(tabIdOf({ path: 'sample.csv' }));
              setOpen(true);
            };
            window.openDiff = () => {
              const nonce = nextSurfaceTabSequence();
              setTabs((current) => [...current, { path: 'game/readme.ts', mode: 'diff', openedAt: nonce, nonce }]);
              setActiveFile(tabIdOf({ path: 'game/readme.ts', mode: 'diff' }));
              setOpen(true);
            };
            function requestCloseTab(id) {
              if (window.cancelClose) return;
              setTabs((current) => current.filter((tab) => tabIdOf(tab) !== id));
              if (activeFile === id) setActiveFile(tabIdOf({ path: 'a.md' }));
            }
            window.changeSession = () => setSession('s2');
            return <AppMain view="chat" activeSessionId={session} topBar={{}}
              notice={null} onDismissNotice={() => {}} chat={{}} landing={{}} settings={{}} instructions={{}} onUseSkill={() => {}}
              workspace={{open, setOpen, width, setWidth, panel: { project: { id: 'p1' }, systemReady: true, openTabs: tabs, activeTabId: activeFile, onSelectTab: setActiveFile, onRequestCloseTab: requestCloseTab, dirtyPaths, onDirtyChange }}}
              terminal={{open: false, onToggle() {}, activeProjectId: null, confirm: async () => true}} />;
          }
          createRoot(document.getElementById('root')).render(<Fixture />);
        `,
        resolveDir: desktop,
        loader: 'tsx',
      },
      bundle: true,
      loader: { '.ttf': 'dataurl' },
      format: 'iife',
      define: { 'import.meta.env.VITE_TERMINAL_DISABLED': '"0"' },
      jsx: 'automatic',
      outfile: join(directory, 'app.js'),
      plugins: [
        pdfWorkerAsset,
        {
          name: 'surface-fixtures',
          setup(build) {
            build.onLoad({ filter: /lib[/\\]environment\.ts$/ }, () => ({
              contents:
                'export const isDesktopHost = true; export const isRemoteClient = false;',
            }))
            build.onLoad({ filter: /[/\\]MonacoSurface\.tsx$/ }, () => ({
              contents: `
                import {useEffect, useImperativeHandle, useState} from 'react'
                export function MonacoSurface({ref, onStateChange}) {
                  const [editMode, setEditMode] = useState(true)
                  const [dirty, setDirty] = useState(false)
                  useImperativeHandle(ref, () => ({
                    setEditMode,
                    save: async () => { setDirty(false); return true },
                    dirtyDraft: () => dirty ? {} : null,
                    copyText: () => { window.copied = true },
                  }), [dirty])
                  useEffect(() => {
                    onStateChange({editMode, canEdit: true, dirty, error: null, loading: false, saveVersion: 0})
                  }, [dirty, editMode, onStateChange])
                  return <div className="monaco-body"><textarea aria-label="普通文本" readOnly={!editMode} onChange={() => setDirty(true)} /></div>
                }
              `,
              loader: 'tsx',
            }))
            build.onLoad({ filter: /useBrowserSurface\.ts$/ }, () => ({
              contents: `
                import { useRef, useState } from 'react'
                import { nextSurfaceTabSequence } from './frontend/features/right-surface/tab-order'
                export function useBrowserSurface() {
                  const [state, setState] = useState({
                    available: true, activeTabId: null, tabs: []
                  })
                  const [tabOpenedAt] = useState(() => new Map())
                  const nextId = useRef(0)
                  return { state, tabOpenedAt, control: async (action) => {
                    if (action.kind === 'newtab') {
                      const id = ++nextId.current
                      tabOpenedAt.set(id, nextSurfaceTabSequence())
                      const title = id === 2 ? '第二页' : '新标签页'
                      setState({ ...state, activeTabId: id, tabs: [...state.tabs, { id, title }] })
                    }
                    if (action.kind === 'closetab') {
                      const tabs = state.tabs.filter(({ id }) => id !== action.tabId)
                      const activeTabId = state.activeTabId === action.tabId ? tabs[0]?.id ?? null : state.activeTabId
                      setState({ ...state, activeTabId, tabs })
                    }
                    if (action.kind === 'selecttab')
                      setState({ ...state, activeTabId: action.tabId })
                  } }
                }
              `,
              resolveDir: desktop,
            }))
            build.onLoad(
              {
                filter:
                  /(?:TopBar|ChatView|LandingView|SkillsView|SettingsView|InstructionsView|AgentRolesView|CollaborationPanel|TerminalPanel|DiffViewer|BinaryFilePreview|MarkdownFilePreview|BrowserSurfacePanel)\.tsx$/,
              },
              ({ path }) => {
                const name = path.split('/').at(-1).replace('.tsx', '')
                let body = '<div />'
                if (name === 'TopBar')
                  body =
                    '<button onClick={props.onToggleWorkspace}>打开工作区</button>'
                if (name === 'BinaryFilePreview')
                  body = '<div>表格预览内容</div>'
                if (name === 'MarkdownFilePreview')
                  body =
                    '<div className="md-preview-body"><textarea aria-label="文件草稿" defaultValue="原文" /></div>'
                if (name === 'BrowserSurfacePanel')
                  body =
                    '<div className="browser-surface-panel"><p>浏览器内容</p><button onClick={props.onWorkspace}>文件</button><button onClick={props.onCollaboration}>协作</button></div>'
                return {
                  contents:
                    'import React from "react"; export function ' +
                    name +
                    '(props) { return ' +
                    body +
                    ' }',
                  loader: 'tsx',
                }
              },
            )
          },
        },
      ],
    })
    const script = await readFile(join(directory, 'app.js'))
    const css = await readFile(join(directory, 'app.css'))
    server.on('request', (request, response) => {
      const asset =
        request.url === '/app.js'
          ? script
          : request.url === '/app.css'
            ? css
            : null
      response.setHeader(
        'content-type',
        request.url === '/app.js'
          ? 'text/javascript'
          : request.url === '/app.css'
            ? 'text/css'
            : 'text/html',
      )
      response.end(
        asset ??
          '<meta charset="utf-8"><link rel="stylesheet" href="/app.css"><style>body{margin:0} .main-pane{display:flex;height:100vh}.right-surface{display:flex}</style><main id="root"></main><script src="/app.js"></script>',
      )
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    browser = await chromium.launch({
      channel: 'chromium',
      headless: true,
      chromiumSandbox: true,
    })
    const page = await browser.newPage({
      viewport: { width: 1200, height: 800 },
    })
    await page.goto(`http://127.0.0.1:${server.address().port}`)
    const nav = page.getByRole('navigation', { name: '右侧面板', exact: true })
    const draft = page.getByRole('textbox', { name: '文件草稿' })
    await draft.fill('未保存草稿')
    await page.getByRole('tab', { name: '.gitignore', exact: true }).click()
    const fileContext = page.locator('.workspace-file-context')
    assert.equal(await fileContext.count(), 1)
    assert.equal(
      await fileContext.getAttribute('data-active-file'),
      'game/.gitignore',
    )
    assert.equal(
      await fileContext.getByRole('navigation', { name: '文件路径' }).count(),
      1,
    )
    const fileActions = page
      .locator('.workspace-file-context')
      .getByRole('group', {
        name: '文件操作',
        exact: true,
      })
    const openWith = page
      .locator('.workspace-file-context')
      .getByRole('button', { name: '打开方式', exact: true })
    await openWith.waitFor()
    await page
      .getByRole('navigation', { name: '文件路径' })
      .getByRole('button', { name: '浏览目录 game' })
      .waitFor()
    const breadcrumbs = fileContext.getByRole('navigation', {
      name: '文件路径',
    })
    await breadcrumbs.getByRole('button', { name: '浏览目录 项目' }).click()
    await page.getByRole('menu').waitFor()
    await page.setViewportSize({ width: 600, height: 700 })
    await page.getByRole('menu').waitFor({ state: 'hidden' })
    const ancestors = breadcrumbs.getByRole('button', { name: '上级目录' })
    await ancestors.click()
    await page.getByRole('menuitem', { name: '项目', exact: true }).waitFor()
    assert.equal(
      await page.getByRole('menuitem', { name: 'game', exact: true }).count(),
      0,
    )
    await page.keyboard.press('Escape')
    assert.equal(await openWith.isVisible(), true)
    await page.setViewportSize({ width: 1200, height: 800 })
    assert.deepEqual(
      await nav
        .locator('.surface-header-actions button')
        .evaluateAll((buttons) =>
          buttons.map((button) => button.getAttribute('aria-label')),
        ),
      ['新建网页标签', '放大右侧面板', '收起右侧面板'],
    )
    assert.equal(await fileActions.getByRole('button').count(), 1)
    const moreActions = fileActions.getByRole('button', {
      name: '更多文件操作',
    })
    const textEditor = page.getByRole('textbox', { name: '普通文本' })
    await textEditor.dispatchEvent('wheel', {
      deltaY: -100,
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      metaKey: true,
    })
    await page
      .getByRole('status', { name: '缩放比例' })
      .filter({ hasText: '125%' })
      .waitFor()
    await textEditor.press('ControlOrMeta+0')
    await textEditor.fill('正文修改')
    await nav
      .getByRole('tab', { name: '.gitignore（未保存）', exact: true })
      .waitFor()
    assert.equal(await fileActions.getByRole('button').count(), 1)
    await moreActions.click()
    await page.getByRole('menuitem', { name: '保存', exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await textEditor.press('ControlOrMeta+s')
    await nav.getByRole('tab', { name: '.gitignore', exact: true }).waitFor()
    await moreActions.click()
    await page.getByRole('menuitem', { name: '复制全文' }).click()
    assert.equal(await page.evaluate(() => window.copied), true)
    await moreActions.click()
    await page.getByRole('menuitem', { name: '放大', exact: true }).click()
    await page.getByText('缩放 · 125%', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await moreActions.click()
    await page.getByRole('menuitem', { name: '预览', exact: true }).click()
    await moreActions.click()
    await page.getByRole('menuitem', { name: '编辑', exact: true }).waitFor()
    await page.keyboard.press('Escape')
    assert.equal(
      await page.locator('.monaco-editor-container .content-head').count(),
      0,
    )
    await page.getByRole('tab', { name: 'a.md', exact: true }).click()
    assert.equal(await fileActions.count(), 0)
    assert.equal(await draft.inputValue(), '未保存草稿')
    await nav.getByRole('button', { name: '放大右侧面板', exact: true }).click()
    assert.equal(await page.locator('.main-chat-column').isVisible(), false)
    assert.equal(
      Math.round((await page.locator('.workspace-panel').boundingBox()).width),
      1200,
    )
    assert.equal(
      await nav.getByRole('tab', { name: '新标签页', exact: true }).count(),
      0,
    )
    await nav.getByRole('button', { name: '新建网页标签', exact: true }).click()
    await nav
      .getByRole('tab', { name: '新标签页', exact: true, selected: true })
      .waitFor()
    assert.equal(await draft.isVisible(), false)
    assert.equal(await openWith.isVisible(), false)
    assert.equal(await fileContext.count(), 0)
    assert.equal(
      await nav.getByRole('button', { name: '还原分栏' }).isVisible(),
      true,
    )
    await nav.getByRole('tab', { name: 'a.md', exact: true }).click()
    assert.equal(await draft.inputValue(), '未保存草稿')
    assert.equal(
      Math.round((await page.locator('.workspace-panel').boundingBox()).width),
      1200,
    )
    await nav.getByRole('button', { name: '还原分栏' }).click()
    assert.equal(
      Math.round((await page.locator('.right-surface').boundingBox()).width),
      460,
    )
    assert.equal(await page.locator('.main-chat-column').isVisible(), true)
    await nav.getByRole('tab', { name: '新标签页', exact: true }).click()
    assert.equal(
      Math.round((await page.locator('.right-surface').boundingBox()).width),
      460,
      'switching to browser retains the displayed panel width',
    )
    const separator = page.getByRole('separator', { name: '调整面板宽度' })
    await separator.focus()
    await page.keyboard.press('ArrowLeft')
    assert.equal(
      Math.round((await page.locator('.right-surface').boundingBox()).width),
      472,
    )
    await page.getByRole('button', { name: '协作', exact: true }).click()
    await nav.getByRole('button', { name: '新建网页标签', exact: true }).click()
    await nav.getByRole('tab', { name: '第二页', exact: true }).waitFor()
    assert.equal(await nav.getByRole('tab').count(), 5)
    assert.equal(
      await nav
        .getByRole('tab', { name: '第二页', exact: true })
        .getAttribute('aria-selected'),
      'true',
    )
    for (const surface of ['a.md', '新标签页', '协作', '新标签页']) {
      await nav.getByRole('tab', { name: surface, exact: true }).click()
      assert.equal(
        Math.round((await page.locator('.right-surface').boundingBox()).width),
        472,
        `${surface} shares the width adjusted in browser`,
      )
    }
    await page.evaluate(() => window.openDiff())
    const diff = nav.getByRole('tab', {
      name: 'readme.ts（差异）',
      exact: true,
    })
    await diff.waitFor()
    const orderedTabs = () => nav.locator('.surface-tab-name').allTextContents()
    assert.deepEqual(await orderedTabs(), [
      'a.md',
      '.gitignore',
      '新标签页',
      '协作',
      '第二页',
      'readme.ts（差异）',
    ])
    await page.setViewportSize({ width: 600, height: 700 })
    const allTabs = nav.getByRole('button', { name: '查看全部标签' })
    await allTabs.waitFor()
    const scroller = nav.getByRole('tablist', { name: '右侧标签页' })
    const addTab = nav.getByRole('button', { name: '新建网页标签' })
    const addTabX = (await addTab.boundingBox()).x
    assert.equal(await scroller.getAttribute('data-overflow'), 'true')
    await scroller.evaluate((element) => {
      element.scrollLeft = element.scrollWidth
    })
    const beforeWheel = await scroller.evaluate((element) => element.scrollLeft)
    await scroller.hover()
    await page.mouse.wheel(0, -120)
    await page.waitForFunction(
      (before) =>
        document.querySelector('.surface-tabs-scroll').scrollLeft < before,
      beforeWheel,
    )
    assert.equal((await addTab.boundingBox()).x, addTabX)
    assert.equal(await diff.getAttribute('aria-selected'), 'true')
    assert.equal(
      await scroller.evaluate((element) => {
        element.scrollLeft = 0
        return element.dispatchEvent(
          new WheelEvent('wheel', {
            deltaY: -120,
            cancelable: true,
          }),
        )
      }),
      true,
      'wheel events pass through at the edge',
    )
    await allTabs.click()
    await page.getByRole('menuitem', { name: 'a.md' }).click()
    assert.equal(await draft.inputValue(), '未保存草稿')
    assert.equal(await fileContext.getAttribute('data-active-file'), 'a.md')
    assert.equal(await fileContext.count(), 1)
    await page.setViewportSize({ width: 1200, height: 800 })
    await nav.getByRole('button', { name: '放大右侧面板' }).click()
    const firstPage = nav.getByRole('tab', { name: '新标签页', exact: true })
    const source = await diff.boundingBox()
    const target = await firstPage.boundingBox()
    await page.mouse.move(source.x + 10, source.y + source.height / 2)
    await page.mouse.down()
    await page.mouse.move(target.x + 2, target.y + target.height / 2, {
      steps: 10,
    })
    await page.mouse.up()
    assert.deepEqual(await orderedTabs(), [
      'a.md',
      '.gitignore',
      'readme.ts（差异）',
      '新标签页',
      '协作',
      '第二页',
    ])
    await diff.click()
    const closeDiff = nav.getByRole('button', {
      name: '关闭 readme.ts（差异）',
      exact: true,
    })
    await page.evaluate(() => {
      window.cancelClose = true
    })
    await closeDiff.click()
    assert.equal(await diff.getAttribute('aria-selected'), 'true')
    await page.evaluate(() => {
      window.cancelClose = false
    })
    await closeDiff.click()
    await firstPage.and(nav.getByRole('tab', { selected: true })).waitFor()
    await nav
      .getByRole('button', { name: '关闭 新标签页', exact: true })
      .click()
    await nav
      .getByRole('tab', { name: '协作', exact: true, selected: true })
      .waitFor()
    await nav
      .getByRole('button', { name: '关闭 第二页', exact: true })
      .press('Space')
    await page.waitForFunction(
      () => document.activeElement?.textContent === '协作',
    )
    await nav
      .getByRole('tab', { name: '第二页', exact: true })
      .waitFor({ state: 'detached' })
    assert.equal(
      await nav.getByRole('tab', { name: '新标签页', exact: true }).count(),
      0,
    )
    await nav.getByRole('button', { name: '新建网页标签', exact: true }).click()
    await nav
      .getByRole('tab', { name: '新标签页', exact: true, selected: true })
      .waitFor()
    await nav.getByRole('button', { name: '还原分栏' }).click()
    await nav.getByRole('tab', { name: 'a.md', exact: true }).click()
    await nav.getByRole('button', { name: '放大右侧面板' }).click()
    await page.evaluate(() => window.changeSession())
    await nav.getByRole('button', { name: '放大右侧面板' }).waitFor()
    await nav.getByRole('button', { name: '放大右侧面板' }).click()
    await nav.getByRole('button', { name: '收起右侧面板' }).click()
    await page.getByRole('button', { name: '打开工作区' }).click()
    await nav.getByRole('button', { name: '放大右侧面板' }).waitFor()
    assert.equal(await draft.inputValue(), '未保存草稿')
    assert.equal(await fileContext.getAttribute('data-active-file'), 'a.md')
    assert.equal(await fileContext.count(), 1)
    await page.setViewportSize({ width: 600, height: 700 })
    await nav.getByRole('button', { name: '放大右侧面板' }).click()
    assert.equal(
      Math.round((await page.locator('.workspace-panel').boundingBox()).width),
      600,
    )
    await page.evaluate(() => window.openCsv())
    await moreActions.click()
    await page.getByRole('menuitem', { name: '文本编辑', exact: true }).click()
    await textEditor.fill('name,value\nexample,1')
    await nav
      .getByRole('tab', { name: 'sample.csv（未保存）', exact: true })
      .waitFor()
    await moreActions.click()
    await page.getByRole('menuitem', { name: '表格预览', exact: true }).click()
    await page.getByText('表格预览内容', { exact: true }).waitFor()
    await moreActions.click()
    await page.getByRole('menuitem', { name: '保存', exact: true }).click()
    await nav.getByRole('tab', { name: 'sample.csv', exact: true }).waitFor()
    await page.getByText('表格预览内容', { exact: true }).waitFor()
  } finally {
    await browser?.close()
    await new Promise((resolve) => server.close(resolve))
    await rm(directory, { recursive: true, force: true })
  }
})
