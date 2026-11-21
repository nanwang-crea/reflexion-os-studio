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

test('model submenus stay inside wide and narrow chat columns without hiding the browser', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'model-menu-layout-'))
  const server = createServer()
  let browser
  try {
    await build({
      absWorkingDir: desktop,
      stdin: {
        contents: `
          import React, {useState} from 'react';
          import {createRoot} from 'react-dom/client';
          import {GroupedSelect} from './frontend/components/forms/GroupedSelect';
          import {Select} from './frontend/components/forms/Select';
          import {isBrowserViewportBlocked} from './frontend/features/browser/viewport-obstruction';
          import './frontend/styles/style.css';
          const groups = new Map([
            ['Provider A', [{key:'a',label:'deepseek-v4-flash'}]],
            ['Provider B', [{key:'b',label:'grok-long-model-name-that-needs-to-fit-inside-the-chat-column'}]],
          ]);
          window.browserBlocked = () => isBrowserViewportBlocked(document.getElementById('browser').getBoundingClientRect());
          function Fixture() {
            const [value,setValue] = useState('a');
            return <><div className="chat-view" style={{position:'absolute',left:0,top:0,width:620,height:600}}>
              <div style={{position:'absolute',right:12,bottom:24}}>
                <GroupedSelect aria-label="对话模型" groups={groups} value={value} onValueChange={value=>{setValue(value);window.selected=value}} />
                <Select aria-label="思考强度" value="auto" onValueChange={()=>{}}><option value="auto">自动</option><option value="high">很长的思考强度说明文字</option></Select>
              </div>
            </div><div id="browser" style={{position:'absolute',left:620,top:0,width:400,height:600}} /></>;
          }
          createRoot(document.getElementById('root')).render(<Fixture />);
        `,
        resolveDir: desktop,
        loader: 'tsx',
      },
      bundle: true,
      format: 'iife',
      jsx: 'automatic',
      outfile: join(directory, 'app.js'),
    })
    const script = await readFile(join(directory, 'app.js'))
    const css = await readFile(join(directory, 'app.css'))
    server.on('request', (request, response) => {
      response.setHeader(
        'content-type',
        request.url === '/app.js'
          ? 'text/javascript'
          : request.url === '/app.css'
            ? 'text/css'
            : 'text/html',
      )
      response.end(
        request.url === '/app.js'
          ? script
          : request.url === '/app.css'
            ? css
            : '<meta charset="utf-8"><link rel="stylesheet" href="/app.css"><main id="root"></main><script src="/app.js"></script>',
      )
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    browser = await chromium.launch({
      channel: 'chromium',
      headless: true,
      chromiumSandbox: true,
    })
    const page = await browser.newPage({
      viewport: { width: 1100, height: 650 },
    })
    await page.goto(`http://127.0.0.1:${server.address().port}`)
    for (const width of [620, 420, 320]) {
      await page.evaluate((width) => {
        document.querySelector('.chat-view').style.width = width + 'px'
        document.getElementById('browser').style.left = width + 'px'
      }, width)
      await page.getByRole('button', { name: '对话模型', exact: true }).click()
      await page
        .getByRole('menuitem', { name: 'Provider B', exact: false })
        .hover()
      const item = page.getByRole('menuitemradio', {
        name: 'grok-long-model-name-that-needs-to-fit-inside-the-chat-column',
      })
      await item.waitFor()
      await page.waitForFunction(() => {
        const menus = [...document.querySelectorAll('.ui-grouped-menu')]
        const boundary = document
          .querySelector('.chat-view')
          .getBoundingClientRect()
        return (
          menus.length === 2 &&
          menus.every((menu) => {
            const rect = menu.getBoundingClientRect()
            return rect.left >= boundary.left && rect.right <= boundary.right
          })
        )
      })
      assert.equal(await page.evaluate(() => window.browserBlocked()), false)
      await item.click()
      assert.equal(await page.evaluate(() => window.selected), 'b')
      await page.getByRole('combobox', { name: '思考强度' }).click()
      await page.getByRole('option', { name: '自动', exact: true }).waitFor()
      assert.equal(await page.evaluate(() => window.browserBlocked()), false)
      await page.keyboard.press('Escape')
    }
  } finally {
    await browser?.close()
    await new Promise((resolve) => server.close(resolve))
    await rm(directory, { recursive: true, force: true })
  }
})
