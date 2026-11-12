// 覆盖缺口:思考/过程增长与 transcript 贴底状态机只在真实布局下成立。
//
// useTranscriptFollow 依赖真实 scrollHeight / clientHeight、原生 scroll 事件
// 与嵌套滚动区的 overflow 样式,纯函数与 SSR 渲染都观察不到。这里用真实
// 浏览器布局驱动这个 hook,把用户明确要求的四种行为固化下来:
//   1. 用户上滚后新内容继续增长,不能被拉回底部;
//   2. 长思考展开造成的局部增高,不能把视口锚点跳到无关位置;
//   3. 向下滚到距底 80px 以内要重新贴底;
//   4. "回到底部"按钮能把脱离的用户带回底部;
// 附加:思考正文内部滚到非顶部时,外层不应误判为用户上滚而暂停贴底。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { browserWorkerPaths } from '../../runtime/dist/browser/agent/paths.js'

// Playwright 装在 runtime 包里，且浏览器目录由 runtime 统一管理；
// 直接裸导入 'playwright' 在这里解析不到，必须从 runtime 入口解析。
const require = createRequire(
  new URL('../../runtime/package.json', import.meta.url),
)
process.env.PLAYWRIGHT_BROWSERS_PATH = browserWorkerPaths().browsers
const { chromium } = require('playwright')

const root = fileURLToPath(new URL('..', import.meta.url))

test('follow state machine keeps user scroll intent under growth', async () => {
  const built = await build({
    absWorkingDir: root,
    stdin: {
      contents: `
        import { createElement, useRef, useState } from 'react'
        import { createRoot } from 'react-dom/client'
        import { useTranscriptFollow } from './frontend/features/chat/transcript/useTranscriptFollow'
        function Fixture(){
          const scrollRef = useRef(null)
          const follow = useTranscriptFollow(scrollRef, 's1')
          const [lines, setLines] = useState(100)
          const [detail, setDetail] = useState(0)
          window.fixture = { setLines, setDetail }
          return createElement('div', {
            ref: scrollRef,
            className: 'scroll',
            'data-pinned': String(follow.pinned),
            style: { height: '200px', overflowY: 'auto' },
            onScroll: follow.handleScroll,
            onWheel: follow.handleWheel,
          },
            createElement('div', { style: { height: (lines * 20) + 'px' } }, 'stream'),
            createElement('div', { className: 'nested', style: { height: '60px', overflowY: 'auto' } },
              createElement('div', { className: 'nested-inner', style: { height: '300px' } }, 'thinking')),
            createElement('div', { style: { height: detail + 'px' } }, 'detail'),
            createElement('button', { className: 'to-bottom', onClick: follow.scrollToBottom }, '回到底部'),
          )
        }
        createRoot(document.getElementById('root')).render(createElement(Fixture));
      `,
      resolveDir: root,
    },
    bundle: true,
    format: 'iife',
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    write: false,
  })

  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage()
    const pageErrors = []
    page.on('pageerror', (error) =>
      pageErrors.push(error.stack ?? error.message),
    )
    await page.setContent('<div id="root"></div>')
    await page.addScriptTag({ content: built.outputFiles[0].text })
    if (pageErrors.length > 0) {
      throw new Error(`页面渲染出错: ${pageErrors.join(' / ')}`)
    }

    const state = () =>
      page.$eval('.scroll', (el) => ({
        top: el.scrollTop,
        max: el.scrollHeight - el.clientHeight,
        pinned: el.dataset.pinned === 'true',
      }))
    const pinTo = (top) =>
      page.$eval(
        '.scroll',
        (el, value) => {
          el.scrollTop = value
        },
        top,
      )
    const pinNearBottom = (offset) =>
      page.$eval(
        '.scroll',
        (el, value) => {
          el.scrollTop = el.scrollHeight - el.clientHeight - value
        },
        offset,
      )
    const wheelUp = (selector) =>
      page.$eval(selector, (el) => {
        el.dispatchEvent(
          new WheelEvent('wheel', {
            deltaY: -120,
            bubbles: true,
            cancelable: true,
          }),
        )
      })
    const waitPinned = (value) =>
      page.waitForFunction(
        (expected) =>
          document.querySelector('.scroll').dataset.pinned === expected,
        value,
      )

    // 挂载即贴底（useLayoutEffect 的首屏贴底）。
    await page.waitForSelector('.scroll')
    await waitPinned('true')
    const initial = await state()
    assert.equal(initial.top, initial.max)

    // 思考正文内部已滚动到非顶部：同样的滚轮上滚不应让外层暂停贴底。
    await page.$eval('.nested', (el) => {
      el.scrollTop = 120
    })
    await wheelUp('.nested-inner')
    await page.waitForTimeout(60)
    let current = await state()
    assert.equal(current.pinned, true, '嵌套区不在顶部时外层不应误暂停')
    assert.equal(current.top, current.max, '外层应继续贴底')

    // 嵌套区回顶后手势可以到达 transcript：此时才暂停。
    await page.$eval('.nested', (el) => {
      el.scrollTop = 0
    })
    await wheelUp('.nested-inner')
    await waitPinned('false')

    // 用户上滚后内容继续增长（流式正文追加 / 新思考抵达）：保持锚点。
    await pinTo(900)
    await waitPinned('false')
    const beforeGrowth = await state()
    assert.equal(beforeGrowth.top, 900)
    await page.evaluate(() => window.fixture.setLines(200))
    await page.waitForTimeout(60)
    const afterGrowth = await state()
    assert.equal(afterGrowth.top, beforeGrowth.top, '增长不应改变滚动位置')
    assert.equal(afterGrowth.pinned, false, '增长不应重新贴底')

    // 展开长思考造成的局部增高同理：不能把锚点跳到无关位置。
    await page.evaluate(() => window.fixture.setDetail(600))
    await page.waitForTimeout(60)
    const afterDetail = await state()
    assert.equal(afterDetail.top, afterGrowth.top, '展开不应移动锚点')
    assert.equal(afterDetail.pinned, false)

    // 向下滚到距底 80px 以内：重新贴底。
    await pinNearBottom(40)
    await waitPinned('true')

    // 再次上滚脱离，然后用“回到底部”一键贴底。
    await pinTo(300)
    await waitPinned('false')
    await page.$eval('.to-bottom', (el) => {
      el.click()
    })
    await waitPinned('true')
    const bottom = await state()
    assert.equal(bottom.top, bottom.max, '回到底部应贴到最底')
  } finally {
    await browser.close()
  }
})
