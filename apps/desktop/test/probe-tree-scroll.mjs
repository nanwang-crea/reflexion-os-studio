import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const desktop = fileURLToPath(new URL('..', import.meta.url))
// 与 workspace-navigation 测试一致：复用仓库内下载的 Playwright 浏览器。
process.env.PLAYWRIGHT_BROWSERS_PATH = fileURLToPath(
  new URL('../../../.cache/agent-browser', import.meta.url),
)
const require = createRequire(
  new URL('../../runtime/package.json', import.meta.url),
)
const { chromium } = require('playwright')

const directory = await mkdtemp(join(tmpdir(), 'file-tree-scroll-'))
const server = createServer()
let browser
const results = {}

const workspaceMock = `
window.listCalls = []
const dirNames = Array.from({ length: 40 }, (_, i) => 'dir-' + String(i).padStart(2, '0'))
const filesOf = (path) => [1, 2, 3, 4, 5].map((n) => ({ path: path + '/f' + n + '.ts', kind: 'file' }))
const entriesOf = (path) => {
  if (path === '.')
    return dirNames
      .map((name) => ({ path: name, kind: 'dir' }))
      .concat([{ path: 'dir-empty', kind: 'dir' }])
      .sort((a, b) => a.path.localeCompare(b.path))
  if (path === 'dir-empty') return []
  return filesOf(path)
}
export const listDir = async (projectId, path = '.', offset = 0) => {
  window.listCalls.push(path)
  if (offset > 0 && window.holdPage === path)
    await new Promise((resolve) => { window.releasePage = resolve })
  if (offset === 0 && window.failRefresh === path)
    throw new Error('refresh failed')
  if (window.holdList && window.holdList === path)
    await new Promise((resolve) => { window.releaseList = resolve })
  if (path === 'dir-00' && window.updatedDirectory)
    return { entries: [{ path: path + '/new.ts', kind: 'file' }], truncated: false }
  const entries = entriesOf(path)
  const nextOffset = path === 'dir-10' && offset === 0 ? entries.length : null
  return { entries, truncated: false, returnedCount: entries.length, nextOffset }
}
export const watchDir = async (projectId, path) => ({ watchId: 'w:' + path })
export const unwatchDir = async () => ({ removed: true })
`

const transportMock = `
export const newRequestId = () => '1'
export const transport = {
  onEvent: () => () => {},
  request: async () => { throw new Error('unexpected request') },
}
`

try {
  await build({
    absWorkingDir: desktop,
    entryPoints: ['test/fixtures/file-tree-scroll.tsx'],
    bundle: true,
    format: 'iife',
    jsx: 'automatic',
    loader: { '.ttf': 'file' },
    outfile: join(directory, 'app.js'),
    plugins: [
      {
        name: 'file-tree-probe',
        setup(build) {
          build.onLoad(
            { filter: /frontend[/\\]api[/\\]workspace\.ts$/ },
            () => ({ contents: workspaceMock, loader: 'js' }),
          )
          build.onLoad(
            { filter: /frontend[/\\]lib[/\\]transport\.ts$/ },
            () => ({ contents: transportMock, loader: 'js' }),
          )
        },
      },
    ],
  })

  server.on('request', async (request, response) => {
    const path = new URL(request.url, 'http://fixture').pathname
    if (path === '/favicon.ico') {
      response.statusCode = 204
      response.end()
      return
    }
    response.setHeader(
      'content-type',
      path.endsWith('.js')
        ? 'text/javascript'
        : path.endsWith('.css')
          ? 'text/css'
          : path.endsWith('.ttf')
            ? 'font/ttf'
            : 'text/html',
    )
    response.end(
      path === '/'
        ? '<meta charset="utf-8"><style>body{margin:0}</style><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>'
        : await readFile(join(directory, path.slice(1))),
    )
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))

  browser = await chromium.launch({
    channel: 'chromium',
    headless: true,
    chromiumSandbox: true,
  })
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`http://127.0.0.1:${server.address().port}`)

  const measure = () =>
    page.evaluate(() => {
      const root = document.querySelector('.tree-root')
      const active = document.querySelector('.tree-row.tree-file.active')
      return {
        scrollTop: Math.round(root.scrollTop),
        scrollHeight: root.scrollHeight,
        clientHeight: root.clientHeight,
        activeTop: active
          ? Math.round(active.getBoundingClientRect().top)
          : null,
        rootTop: Math.round(root.getBoundingClientRect().top),
      }
    })
  const setTop = (value) =>
    page.evaluate((next) => {
      document.querySelector('.tree-root').scrollTop = next
    }, value)
  const dirRow = (name) =>
    page.locator('.tree-row.tree-dir', { hasText: new RegExp(`^${name}$`) })
  const listCallCount = () => page.evaluate(() => window.listCalls.length)
  const settle = (ms = 250) => page.waitForTimeout(ms)

  await page.waitForFunction(
    () =>
      document.querySelectorAll(
        '.tree-root > li > .tree-children > li > .tree-row.tree-dir',
      ).length >= 41,
  )
  results.initial = await measure()

  // A. 已有激活文件 + 滚开后点击展开一个目录
  await page.evaluate(() => window.setActive('dir-20/f3.ts'))
  await page.locator('.tree-row.tree-file.active').waitFor()
  await settle()
  results.afterActivate = await measure()
  await setTop(0)
  await settle(120)
  results.beforeExpandA = await measure()
  await dirRow('dir-00').click()
  await settle()
  results.afterExpandA = await measure()
  results.A_expandedDir00Files = await page
    .locator('.tree-row.tree-file')
    .count()

  // B. 目录已缓存后折叠/展开：只变 expanded，不变 entries
  await dirRow('dir-00').click()
  await settle(150)
  await setTop(0)
  await settle(120)
  const callsBeforeB = await listCallCount()
  results.beforeExpandB = await measure()
  await dirRow('dir-00').click()
  await settle()
  const callsAfterB = await listCallCount()
  results.afterExpandB = await measure()
  results.B_newListCalls = callsAfterB - callsBeforeB

  // C. 无激活文件时展开目录
  await page.evaluate(() => window.setActive(null))
  await settle(150)
  await setTop(0)
  await settle(120)
  results.beforeExpandC = await measure()
  await dirRow('dir-30').click()
  await settle()
  results.afterExpandC = await measure()

  // D. 缩进几何：父目录图标 vs 其下文件图标
  results.inset = await page.evaluate(() => {
    const pick = (selector, text) =>
      [...document.querySelectorAll(selector)].find(
        (el) => (el.textContent ?? '').trim() === text,
      )
    const dirButton = pick('.tree-row.tree-dir', 'dir-00')
    const fileButton = [
      ...document.querySelectorAll('.tree-row.tree-file'),
    ].find((el) => el.title === 'dir-00/f1.ts')
    const read = (button, icon) => {
      const rowLeft = button.getBoundingClientRect().left
      const iconLeft = icon.getBoundingClientRect().left
      return {
        paddingLeft: getComputedStyle(button).paddingLeft,
        iconOffset: Math.round(iconLeft - rowLeft),
        rowHeight: Math.round(button.getBoundingClientRect().height),
      }
    }
    return {
      dir: read(dirButton, dirButton.querySelector('svg')),
      file: read(fileButton, fileButton.querySelector('.tree-file-icon')),
    }
  })

  // E. 空目录展开后的提示
  await page.evaluate(() => window.setActive(null))
  await dirRow('dir-empty').click()
  await settle()
  results.emptyDir = await page.evaluate(() => {
    const button = [...document.querySelectorAll('.tree-row.tree-dir')].find(
      (el) => (el.textContent ?? '').trim() === 'dir-empty',
    )
    const children = button.parentElement.querySelector('.tree-children')
    return {
      rendered: children !== null,
      childCount: children ? children.children.length : null,
      text: (children?.textContent ?? '').trim(),
    }
  })

  // F. 首帧占位行到内容替换的位移（加载中… → 真正条目）
  await page.evaluate(() => {
    window.holdList = 'dir-10'
    window.listCalls.length = 0
  })
  const beforeF = await page.evaluate(
    () =>
      [...document.querySelectorAll('.tree-row.tree-dir')]
        .find((el) => (el.textContent ?? '').trim() === 'dir-11')
        ?.getBoundingClientRect().top ?? null,
  )
  await dirRow('dir-10').click()
  await page.waitForFunction(() => window.releaseList !== undefined)
  await settle(80)
  results.placeholderFrame = await page.evaluate(
    () =>
      [...document.querySelectorAll('.tree-row.tree-dir')]
        .find((el) => (el.textContent ?? '').trim() === 'dir-11')
        ?.getBoundingClientRect().top ?? null,
  )
  results.placeholderFrameBefore = beforeF
  await page.evaluate(() => window.releaseList())
  await settle(200)
  results.placeholderFrameLoaded = await page.evaluate(
    () =>
      [...document.querySelectorAll('.tree-row.tree-dir')]
        .find((el) => (el.textContent ?? '').trim() === 'dir-11')
        ?.getBoundingClientRect().top ?? null,
  )

  // G. 手动刷新后，折叠目录再次展开时读取新内容。
  const refresh = page.getByTitle('刷新文件树')
  await dirRow('dir-00').click()
  await page.evaluate(() => {
    window.updatedDirectory = true
  })
  await refresh.click()
  await dirRow('dir-00').click()
  await page.getByTitle('dir-00/new.ts').waitFor()
  assert.equal(await page.getByTitle('dir-00/f1.ts').count(), 0)

  // H. 刷新使旧分页失效。即使刷新失败，加载更多也可重试。
  await page.evaluate(() => {
    window.holdList = null
    window.holdPage = 'dir-10'
    window.failRefresh = 'dir-10'
  })
  const more = page.getByRole('button', { name: '加载更多', exact: true })
  await more.click()
  await page.waitForFunction(() => window.releasePage !== undefined)
  await refresh.click()
  await page.getByText('加载失败，点上方刷新重试').waitFor()
  await page.evaluate(() => window.releasePage())
  assert.equal(await more.isEnabled(), true)

  results.pageErrors = errors
} finally {
  await browser?.close()
  await new Promise((resolve) => server.close(resolve))
  await rm(directory, { recursive: true, force: true })
}

console.log(JSON.stringify(results, null, 2))

assert.equal(results.afterExpandA.scrollTop, results.beforeExpandA.scrollTop)
assert.equal(results.afterExpandB.scrollTop, results.beforeExpandB.scrollTop)
assert.equal(results.B_newListCalls, 0)
assert.match(results.emptyDir.text, /目录为空/)
assert.deepEqual(results.pageErrors, [])
