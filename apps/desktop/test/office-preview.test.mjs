import { createRequire } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { browserWorkerPaths } from '../../runtime/dist/browser/agent/paths.js'

const require = createRequire(
  new URL('../../runtime/package.json', import.meta.url),
)
process.env.PLAYWRIGHT_BROWSERS_PATH = browserWorkerPaths().browsers
const { chromium } = require('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))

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
