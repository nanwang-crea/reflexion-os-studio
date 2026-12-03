import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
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

test('shared sidebar settings have no standalone installer and preserve pages when stopping automation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'browser-component-ui-'))
  let browser
  const server = createServer()
  try {
    await build({
      absWorkingDir: desktop,
      stdin: {
        contents: `import React from 'react'; import { createRoot } from 'react-dom/client'; import { AgentBrowserSettingsPanel } from './frontend/features/settings/agent-browser/AgentBrowserSettingsPanel'; const root = createRoot(document.getElementById('root')); root.render(React.createElement(AgentBrowserSettingsPanel)); window.unmount = () => root.unmount();`,
        resolveDir: desktop,
        loader: 'tsx',
      },
      bundle: true,
      format: 'iife',
      jsx: 'automatic',
      outfile: join(directory, 'app.js'),
      plugins: [
        {
          name: 'fixture-api',
          setup(build) {
            build.onLoad(
              { filter: /api[/\\]agent-browser-settings\.ts$/ },
              () => ({
                contents: `
            let state = { engine: 'cef', state: 'installed', phase: 'ready', progress: null, version: 'fixture', error: null, systemChromeAvailable: true };
            window.requests = { status: 0, install: 0, cancel: 0, sources: [], lifetimes: [], closed: 0 };
            let settings = { enabled: false, source: 'auto', display: 'headless', approval: 'follow-session', lifetime: 'session' };
            export async function getAgentBrowserSettings() { return { ...settings }; }
            export async function updateAgentBrowserSettings(next) { settings = next; window.requests.sources.push(next.source); window.requests.lifetimes.push(next.lifetime); return { ...settings }; }
            export async function closeAgentBrowserWindows() { window.requests.closed++; }
            export async function getAgentBrowserRuntime() { window.requests.status++; const snapshot = { ...state }; if (window.holdNextStatus) { window.holdNextStatus = false; return new Promise(resolve => window.releaseStatus = () => resolve(snapshot)); } return snapshot; }
            export async function installAgentBrowserRuntime() { window.requests.install++; state = { ...state, state: 'downloading', phase: 'download', progress: 25 }; return { ...state }; }
            export async function cancelAgentBrowserRuntime() { window.requests.cancel++; state = { ...state, state: 'failed', phase: 'failed', error: 'download-cancelled' }; return { ...state }; }
            window.corruptManager = () => state = { ...state, state: 'not-installed', error: 'runtime-unavailable' };
            window.complete = () => state = { ...state, state: 'installed', phase: 'ready', progress: null, error: null };
          `,
                loader: 'js',
              }),
            )
          },
        },
      ],
    })
    const script = await readFile(join(directory, 'app.js'))
    server.on('request', (request, response) => {
      response.setHeader(
        'content-type',
        request.url === '/app.js' ? 'text/javascript' : 'text/html',
      )
      response.end(
        request.url === '/app.js'
          ? script
          : '<meta charset="utf-8"><main id="root"></main><script src="/app.js"></script>',
      )
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    browser = await chromium.launch({
      channel: 'chromium',
      headless: true,
      chromiumSandbox: true,
    })
    const page = await browser.newPage()
    await page.goto(`http://127.0.0.1:${server.address().port}`)
    await page
      .getByRole('heading', { name: '侧边栏浏览器', exact: true })
      .waitFor()
    assert.equal(
      await page
        .getByRole('button', { name: '下载浏览器组件', exact: true })
        .count(),
      0,
    )
    assert.equal(
      await page
        .getByRole('combobox', { name: 'Agent 浏览器来源', exact: true })
        .count(),
      0,
    )
    assert.equal(
      await page
        .getByRole('combobox', { name: 'Agent 浏览器保留方式', exact: true })
        .count(),
      0,
    )
    await page
      .getByRole('button', { name: '停止全部浏览器自动化', exact: true })
      .click()
    await page
      .getByText('已停止全部浏览器自动化，侧边栏页面保持打开。', {
        exact: true,
      })
      .waitFor()
    assert.equal(await page.evaluate(() => window.requests.closed), 1)
    await page.evaluate(() => window.corruptManager())
    await page.getByRole('button', { name: '重新检查', exact: true }).click()
    await page
      .getByText(
        '当前应用构建不支持侧边栏自动化，请使用包含 CEF 的桌面版本。',
        { exact: true },
      )
      .waitFor()
    await page.evaluate(() => window.unmount())
    assert.equal(await page.evaluate(() => window.requests.install), 0)
    assert.equal(await page.evaluate(() => window.requests.cancel), 0)
  } finally {
    await browser?.close()
    if (server.listening) await new Promise((resolve) => server.close(resolve))
    await rm(directory, { recursive: true, force: true })
  }
})
