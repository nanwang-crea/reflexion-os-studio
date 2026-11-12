import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { browserWorkerPaths } from '../../runtime/dist/browser/agent/paths.js'

const require = createRequire(
  new URL('../../runtime/package.json', import.meta.url),
)
process.env.PLAYWRIGHT_BROWSERS_PATH = browserWorkerPaths().browsers
const { chromium } = require('playwright')

test('streaming growth keeps the reader position, and the bottom threshold re-pins', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const built = await build({
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `import React,{useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {VirtualTranscript} from './frontend/features/chat/transcript/VirtualTranscript';
import {useTranscriptFollow} from './frontend/features/chat/transcript/useTranscriptFollow';
const initial=Array.from({length:40},(_,i)=>({kind:'plain',item:{message:{id:String(i)}}}));
function Fixture(){
 const ref=useRef(null);
 const follow=useTranscriptFollow(ref,'s');
 const [blocks]=useState(initial);
 const [text,setText]=useState('起始正文');
 window.fixture={grow:(n)=>setText(t=>t+' '+('流式新增的一句话，用于增长高度。'.repeat(2)+' ').repeat(n))};
 return <><output id="pinned">{String(follow.pinned)}</output>
 {follow.pinned?null:<button id="jump" onClick={follow.scrollToBottom}>回到底部</button>}
 <div id="scroll" ref={ref} onScroll={follow.handleScroll}
 style={{height:400,width:600,overflow:'auto',overflowAnchor:'none'}}>
 <VirtualTranscript blocks={blocks} scrollRef={ref} pinned={follow.pinned}
 onScrollPositioned={follow.recordPosition}
 renderBlock={b=><div className="row" data-id={b.item.message.id} style={{minHeight:150}}>
 {b.item.message.id==='39'?<p id="live" style={{margin:0,whiteSpace:'pre-wrap'}}>{text}</p>:b.item.message.id}
 </div>}/>
 </div></>;}
createRoot(document.getElementById('root')).render(<Fixture/>);`,
    },
    bundle: true,
    format: 'iife',
    jsx: 'automatic',
    write: false,
  })
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage()
    await page.setContent('<div id="root"></div>')
    await page.addScriptTag({ content: built.outputFiles[0].text })

    const scroll = page.locator('#scroll')
    const gap = async () =>
      scroll.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)
    const pinned = async () => page.locator('#pinned').textContent()
    const settledAtBottom = async () => {
      await page.waitForFunction(() => {
        const el = document.querySelector('#scroll')
        return (
          document.querySelector('#pinned').textContent === 'true' &&
          el.scrollHeight - el.scrollTop - el.clientHeight <= 1
        )
      })
      await page.waitForFunction(() => !document.querySelector('#jump'))
    }

    await settledAtBottom()

    // Reading upward pauses follow, and the jump-back affordance appears.
    await scroll.evaluate((el) => {
      el.scrollTop -= 250
    })
    await page.waitForFunction(
      () => document.querySelector('#pinned').textContent === 'false',
    )
    await page.waitForFunction(() => document.querySelector('#jump'))
    const readingGap = await gap()
    assert.ok(readingGap > 200, `上滚后应明显离开底部: ${readingGap}`)

    // Streaming growth must not drag the reader back down, and the distance
    // from the bottom only ever grows while the reply keeps streaming.
    let lastGap = readingGap
    for (let i = 0; i < 4; i++) {
      await page.evaluate(() => window.fixture.grow(4))
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      )
      assert.equal(await pinned(), 'false')
      const currentGap = await gap()
      assert.ok(
        currentGap >= lastGap - 1,
        `流式增长不应把视口拉回底部: ${currentGap} < ${lastGap}`,
      )
      lastGap = currentGap
    }

    // Entering the bottom threshold (<80px) resumes following on its own.
    await scroll.evaluate((el) => {
      el.scrollTop = el.scrollHeight - el.clientHeight - 40
    })
    await settledAtBottom()

    // Leaving the threshold again pauses, and the button returns to the bottom.
    await scroll.evaluate((el) => {
      el.scrollTop -= 200
    })
    await page.waitForFunction(
      () => document.querySelector('#pinned').textContent === 'false',
    )
    await page.evaluate(() => window.fixture.grow(2))
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    )
    assert.equal(await pinned(), 'false')
    await page.locator('#jump').click()
    await settledAtBottom()
    assert.ok((await gap()) <= 1)
  } finally {
    await browser.close()
  }
})
