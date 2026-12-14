import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { build } from 'esbuild'
import { browserWorkerPaths } from '../../runtime/dist/browser/agent/paths.js'

const require = createRequire(
  new URL('../../runtime/package.json', import.meta.url),
)
process.env.PLAYWRIGHT_BROWSERS_PATH = browserWorkerPaths().browsers
const { chromium } = require('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))

test('PDF continuous layout tracks page boundaries and keeps the reading position when resized', async () => {
  const { outputFiles } = await build({
    absWorkingDir: root,
    entryPoints: ['frontend/features/workspace/preview/pdf/pdf-page-layout.ts'],
    bundle: true,
    write: false,
    format: 'esm',
  })
  const { layoutPdfPages, pdfPageAtOffset, restorePdfOffset } = await import(
    'data:text/javascript;base64,' +
      Buffer.from(outputFiles[0].text).toString('base64')
  )
  const sizes = new Map([
    [1, { width: 800, height: 1000 }],
    [2, { width: 1000, height: 600 }],
  ])
  const narrow = layoutPdfPages(
    3,
    sizes,
    { width: 424, height: 624 },
    'page-width',
    0,
  )
  assert.deepEqual(
    narrow.pages.map(({ height }) => height),
    [500, 240, 500],
  )
  assert.equal(pdfPageAtOffset(narrow.pages, narrow.pages[1].top - 1), 0)
  assert.equal(pdfPageAtOffset(narrow.pages, narrow.pages[1].top), 1)
  assert.equal(narrow.height - narrow.pages[2].top, 600)
  assert.equal(narrow.scrollHeight, narrow.height)
  assert.equal(narrow.scrollRatio, 1)

  const resized = layoutPdfPages(
    3,
    sizes,
    { width: 824, height: 624 },
    'page-width',
    0,
  )
  const middleOfPage = narrow.pages[1].top + narrow.pages[1].height / 2
  assert.equal(
    restorePdfOffset(narrow.pages, resized.pages, middleOfPage),
    resized.pages[1].top + resized.pages[1].height / 2,
  )
  const rotated = layoutPdfPages(
    3,
    sizes,
    { width: 424, height: 224 },
    'page-fit',
    1,
  )
  assert.ok(rotated.pages.every(({ height }) => height <= 200))

  const long = layoutPdfPages(10_000, sizes, { width: 824, height: 624 }, 4, 0)
  assert.ok(long.height > 40_000_000)
  assert.ok(long.scrollHeight < 10_000_000)
  assert.equal(long.pages[1].width, 4000)
  assert.equal(long.pages.at(-1).height, 4000)
  const physicalOffset = long.pages.at(-1).top / long.scrollRatio
  assert.ok(physicalOffset < long.scrollHeight - 600)
  assert.equal(pdfPageAtOffset(long.pages, long.maxOffset), 9999)
  assert.equal(long.height - long.maxOffset, 600)
})

test('opens common Office and delimited formats and handles malformed input', async () => {
  const vite = await createServer({
    root,
    server: { host: '127.0.0.1', port: 0, ws: false },
  })
  let browser
  try {
    await vite.listen()
    browser = await chromium.launch({
      channel: 'chromium',
      headless: true,
      chromiumSandbox: true,
    })
    const page = await browser.newPage()
    await page.goto(
      `${vite.resolvedUrls.local[0]}test/fixtures/office-preview.html`,
    )
    const open = (name) =>
      page.getByRole('button', { name, exact: true }).click()
    await open('notice.docx')
    await page.getByRole('heading', { name: '会议纪要' }).waitFor()
    await page.getByRole('cell', { name: '预算' }).waitFor()
    await page.getByRole('searchbox').fill('会议')
    await page.locator('mark').filter({ hasText: '会议纪要' }).waitFor()

    await open('old.doc')
    await page.getByText('旧版 Word 正文', { exact: true }).waitFor()

    await open('brief.pptx')
    await page.getByText('项目概览', { exact: true }).waitFor()

    for (const [name, text] of [
      ['minutes.odt', '开放文档'],
      ['slides.odp', '开放幻灯片'],
    ]) {
      await open(name)
      await page.getByText(text, { exact: true }).waitFor()
    }

    for (const extension of ['xlsx', 'xls', 'ods']) {
      await open(`stock.${extension}`)
      await page.getByRole('cell', { name: '样品', exact: true }).waitFor()
      await page.getByRole('combobox', { name: '工作表' }).click()
      await page.getByRole('option', { name: '记录' }).click()
      await page.getByRole('cell', { name: '核对记录' }).waitFor()
    }

    await open('stock.csv')
    await page.getByRole('cell', { name: '001' }).waitFor()
    await page.getByRole('cell', { name: '第一项,带逗号' }).waitFor()
    await page.getByRole('searchbox').fill('missing')
    await page.getByText('没有匹配的行。').waitFor()

    await open('stock.tsv')
    await page.getByRole('cell', { name: '制表符数据' }).waitFor()

    await open('broken.xlsx')
    await page.getByText('文件格式不符', { exact: false }).waitFor()
  } finally {
    await browser?.close()
    await vite.close()
  }
})
