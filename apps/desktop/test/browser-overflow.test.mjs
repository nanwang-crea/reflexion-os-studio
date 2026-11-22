import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { browserWorkerPaths } from '../../runtime/dist/browser/agent/paths.js'

const require = createRequire(
  new URL('../../runtime/package.json', import.meta.url),
)
process.env.PLAYWRIGHT_BROWSERS_PATH = browserWorkerPaths().browsers
const { chromium } = require('playwright')
const script = await readFile(
  new URL('../src-tauri/src/browser/cef/layout/overflow.js', import.meta.url),
  'utf8',
)

test('oversized centered content remains horizontally scrollable at its original font size', async () => {
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({
      viewport: { width: 620, height: 800 },
    })
    await page.setContent(`<!doctype html><style>
      body{margin:0;font-size:20px}.center{display:flex;justify-content:center}
      #content{width:1200px;flex-shrink:0} #end{float:right}
      #normal{width:200px;flex-shrink:0}
      </style><div class="center" id="container"><div id="content">START<span id="end">END</span></div></div>
      <div class="center" id="unchanged"><div id="normal">NORMAL</div></div>`)
    assert.ok(
      await page
        .locator('#content')
        .evaluate((element) => element.getBoundingClientRect().left < 0),
    )
    await page.addScriptTag({ content: script })
    await page.waitForFunction(
      () =>
        document.querySelector('#content').getBoundingClientRect().left >= 0,
    )
    assert.equal(
      await page
        .locator('#content')
        .evaluate((element) => getComputedStyle(element).fontSize),
      '20px',
    )
    assert.equal(
      await page
        .locator('#content')
        .evaluate((element) => element.getBoundingClientRect().width),
      1200,
    )
    assert.equal(await page.locator('#unchanged').getAttribute('style'), null)
    await page.evaluate(() =>
      window.scrollTo({ left: document.documentElement.scrollWidth }),
    )
    assert.ok(await page.evaluate(() => scrollX > 0))
    assert.ok(
      await page
        .locator('#end')
        .evaluate(
          (element) => element.getBoundingClientRect().right <= innerWidth,
        ),
    )
    await page.setViewportSize({ width: 1400, height: 800 })
    await page.waitForFunction(
      () =>
        document.querySelector('#content').getBoundingClientRect().left === 100,
    )
    assert.equal(
      await page
        .locator('#content')
        .evaluate((element) => getComputedStyle(element).fontSize),
      '20px',
    )
    // SPA content inserted later receives the same overflow correction.
    await page.setViewportSize({ width: 620, height: 800 })
    await page.evaluate(() => {
      const wrapper = document.createElement('div')
      wrapper.className = 'center'
      wrapper.innerHTML =
        '<div id="late" style="width:1200px;flex-shrink:0">LATE</div>'
      document.body.append(wrapper)
    })
    await page.waitForFunction(
      () => document.querySelector('#late').getBoundingClientRect().left >= 0,
    )
  } finally {
    await browser.close()
  }
})
