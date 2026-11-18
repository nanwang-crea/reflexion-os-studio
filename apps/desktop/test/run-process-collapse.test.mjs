import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { browserWorkerPaths } from '../../runtime/dist/browser/agent/paths.js'

const require = createRequire(
  new URL('../../runtime/package.json', import.meta.url),
)
process.env.PLAYWRIGHT_BROWSERS_PATH = browserWorkerPaths().browsers
const { chromium } = require('playwright')

/**
 * 平铺（verbose，stepGrouping=none）过程区的开合状态机：
 * - 平铺档位默认展开（DSH 平铺语义：选了这个档位就是要看过程）；
 * - 进入作答阶段**不再**自动收起：这一翻转会把整条时间线搬动一次；
 * - 轮次结束/中间态（runActivity 清理、正文尚未落库）同样不得反转开合；
 * - 正文恒在时间线原位，过程折叠不影响它的可见性与唯一性；
 * - 用户手动切换优先，并在本轮生命周期内保持。
 */
test('flat process body stays collapsed after the turn settles', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const built = await build({
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {RunBlock} from './frontend/features/chat/run/RunBlock';
import {setRunDisplayMode} from './frontend/hooks/ui/runDisplayMode';
setRunDisplayMode('verbose');
const message=(id,extra={})=>{const content=extra.content??'';return {id,runId:'r1',role:'assistant',
 status:'completed',content,reasoning:'',parts:content?[{type:'text',text:content}]:[],
 createdAt:'2026-01-01T00:00:00.000Z',...extra};};
const call={id:'c1',messageId:'m1',runId:'r1',toolName:'file.read',status:'completed',
 errorCode:null,args:{path:'src/app.ts'},output:null,result:null,
 createdAt:'2026-01-01T00:00:00.000Z'};
const item={message:message('m1'),toolCalls:[call]};
function Fixture(){
 const [phase,setPhase]=useState(null);
 const [answer,setAnswer]=useState('');
 const [replyHasCall,setReplyHasCall]=useState(false);
 window.fixture={setPhase,setAnswer,setReplyHasCall};
 // DSH 结构：正文消息恒在时间线里（processItems 含整轮），finalItem 只作收尾锚点。
 const reply={message:message('m2',phase
  ? {status:'streaming'}
  : {content:answer}),
  toolCalls:replyHasCall?[{...call,id:'c2',messageId:'m2'}]:[]};
 return <RunBlock processItems={[item,reply]} finalItem={reply} delegations={[]}
  runActive={phase!==null} runActivity={phase?{phase}:undefined}
  streaming={phase?{m2:answer}:{}} streamingReasoning={{}}
  runDurationMs={null} runUsage={null} runStatus="completed"
  runStartedAt="2026-01-01T00:00:00.000Z" canRetry={false} onRetry={()=>{}}
  projectId="p1"/>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);`,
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
    await page.waitForTimeout(300)
    if (pageErrors.length > 0) {
      throw new Error(`页面渲染出错: ${pageErrors.join(' / ')}`)
    }

    const toggle = page.locator('.run-process-toggle').first()
    const body = page.locator('.run-process-body')
    const reply = page.locator('.run-reply')
    const expanded = async () =>
      (await toggle.getAttribute('aria-expanded')) === 'true'

    // 平铺档位：过程正文默认展开。
    await page.waitForSelector('.run-process-toggle')
    assert.equal(await expanded(), true)
    assert.equal(await body.count(), 1)

    // 进入作答阶段不再自动收起：这一翻转会把整条时间线搬动一次，是正文
    // “反复显示/消失”的来源之一。
    await page.evaluate(() => window.fixture.setPhase('answering'))
    await page.waitForTimeout(200)
    assert.equal(await expanded(), true)
    assert.equal(await body.count(), 1)

    // 正文恒在时间线原位：答案只出现一次，且由 .run-reply 承载（不在过程组里
    // 再渲染一份）。
    await page.evaluate(() => window.fixture.setAnswer('最终回答正文'))
    await page.waitForFunction(() =>
      (document.querySelector('.run-reply')?.textContent ?? '').includes(
        '最终回答正文',
      ),
    )
    assert.equal(await reply.count(), 1)
    assert.equal(
      await page.evaluate(
        () => (document.body.textContent.match(/最终回答正文/g) ?? []).length,
      ),
      1,
    )

    // Tool metadata can arrive after the assistant has already started its reply.
    await reply.evaluate((element) => {
      window.replyElement = element
      window.fixture.setReplyHasCall(true)
    })
    await page.waitForFunction(
      () => document.querySelectorAll('.run-process-body').length === 2,
    )
    assert.equal(
      await reply.evaluate((element) => element === window.replyElement),
      true,
    )
    assert.equal(await reply.textContent(), '最终回答正文')
    await page.evaluate(() => window.fixture.setReplyHasCall(false))

    // 轮次结束（runActivity 被清理）：开合状态不得反转。
    await page.evaluate(() => window.fixture.setPhase(null))
    await page.waitForTimeout(200)
    assert.equal(await expanded(), true)

    // 最坏中间态：runActivity 已清理、正文尚未落到 message.content，也不搬动布局。
    await page.evaluate(() => window.fixture.setAnswer(''))
    await page.waitForTimeout(200)
    assert.equal(await expanded(), true)

    // 用户手动收起：过程行折叠，但正文始终留在原位、保持可见。
    await page.evaluate(() => window.fixture.setAnswer('最终回答正文'))
    await toggle.click()
    await page.waitForFunction(
      () =>
        document
          .querySelector('.run-process-toggle')
          .getAttribute('aria-expanded') === 'false',
    )
    assert.equal(await body.count(), 0)
    assert.equal(await reply.count(), 1)

    // 手动收起后，生命周期变化不再覆盖用户选择。
    await page.evaluate(() => window.fixture.setPhase('answering'))
    await page.waitForTimeout(200)
    assert.equal(await expanded(), false)
  } finally {
    await browser.close()
  }
})

test('collapsed run detail does not widen the chat scroll area', async () => {
  const css = await Promise.all(
    [
      '../frontend/features/chat/run/reasoning.css',
      '../frontend/features/chat/run/plan-card.css',
      '../frontend/features/chat/approvals/approvals.css',
      '../frontend/features/chat/transcript/layout.css',
    ].map((path) => readFile(new URL(path, import.meta.url), 'utf8')),
  )
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage()
    await page.setViewportSize({ width: 1200, height: 800 })
    await page.setContent(`
      <style>* { box-sizing: border-box; } ${css.join('\n')}</style>
      <div class="chat-view" style="width: 480px; height: 160px">
        <div class="chat-scroll">
          <div class="transcript">
            <div class="run-activity-status active">
              <div class="run-status-row">
                <button class="run-process-toggle" aria-expanded="false">
                  <span class="run-process-heading">
                    <span class="run-process-label">正在执行工具…</span>
                    <span class="run-process-count">已完成 4 项工具调用</span>
                  </span>
                  <span class="run-process-detail">${'Long reasoning and file paths '.repeat(20)}</span>
                </button>
                <button class="run-mode-toggle">标准</button>
              </div>
            </div>
            <section class="plan-float">
              <button class="plan-float-head" type="button">
                <span class="plan-float-eyebrow">执行计划</span>
                <span class="plan-float-preview">当前步骤摘要</span>
                <span class="plan-float-meta">执行中 1/5</span>
                <svg width="14" height="14"></svg>
              </button>
            </section>
            <div class="approval-card">
              <div class="approval-actions">
                <button type="button">拒绝</button>
                <button type="button">允许本次操作</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `)
    const chat = page.locator('.chat-scroll')
    const detail = page.locator('.run-process-detail')
    for (const width of [600, 320]) {
      await page.locator('.chat-view').evaluate((view, width) => {
        view.style.width = width + 'px'
      }, width)
      assert.equal(
        await chat.evaluate((node) => node.scrollWidth <= node.clientWidth),
        true,
      )
      assert.equal(
        await page
          .locator('.plan-float-head')
          .evaluate((node) => getComputedStyle(node).display),
        width === 320 ? 'grid' : 'flex',
      )
      assert.equal(
        await page
          .locator('.approval-actions')
          .evaluate((node) => getComputedStyle(node).flexDirection),
        width === 320 ? 'column-reverse' : 'row',
      )
      assert.equal(
        await detail.evaluate((node) => {
          const style = getComputedStyle(node)
          return Math.round(node.clientHeight / parseFloat(style.lineHeight))
        }),
        width === 320 ? 2 : 1,
      )
    }
  } finally {
    await browser.close()
  }
})
