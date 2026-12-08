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

test('composer selects and pastes up to four files, removes files and previews extracted text', async () => {
  const built = await build({
    absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
    stdin: {
      contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
import {Composer} from './frontend/components/Composer';
import {AssistantMessage} from './frontend/features/chat/message/AssistantMessage';
import {MessageFile} from './frontend/features/chat/message/MessageFile';
import './frontend/styles/style.css';
createRoot(document.getElementById('root')).render(<><Composer placeholder="输入消息" onSend={async(content,template,files)=>{window.sent={content,files:files.map(file=>file.name)}}}/><MessageFile part={{type:'file',assetId:'document',fileName:'历史代码.ts',mimeType:'text/plain',size:20,extraction:{format:'text',text:'1: const value = 42'}}}/><AssistantMessage message={{status:'completed',content:'',reasoning:'',parts:[{type:'image',assetId:'generated',mimeType:'image/png'}]}} toolCalls={[]} runActive={false} runDurationMs={null} runUsage={null} canRetry={false} onRetry={()=>{}}/></>);`,
      resolveDir: fileURLToPath(new URL('..', import.meta.url)),
      loader: 'tsx',
    },
    bundle: true,
    format: 'iife',
    jsx: 'automatic',
    write: false,
    outdir: '/tmp/attachment-ui-bundle',
    plugins: [
      {
        name: 'generated-asset-fixture',
        setup(build) {
          build.onLoad({ filter: /api[\\/]client\.ts$/ }, () => ({
            contents: `export async function request(method, params) {
            if (method !== 'asset.read' || params.assetId !== 'generated')
              throw new Error('Unexpected request: ' + method)
            return {
              asset: { mimeType: 'image/png', fileName: 'generated-1.png', size: 68 },
              base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
            }
          }
          export const requestList = request`,
          }))
        },
      },
    ],
  })
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({
      viewport: { width: 940, height: 800 },
    })
    // randomUUID requires the secure context supplied by the real desktop host.
    await page.route('https://attachments.test/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><meta charset="utf-8"><div id="root"></div>',
      }),
    )
    await page.goto('https://attachments.test/')
    await page.addStyleTag({
      content: built.outputFiles.find((file) => file.path.endsWith('.css'))
        .text,
    })
    await page.addScriptTag({
      content: built.outputFiles.find((file) => file.path.endsWith('.js')).text,
    })
    const files = Array.from({ length: 4 }, (_, index) => ({
      name: `code-${index}.ts`,
      mimeType: 'text/plain',
      buffer: Buffer.from('const x = 1'),
    }))
    const input = page.locator('input[type=file]')
    await input.setInputFiles(files)
    await page.waitForFunction(
      () => document.querySelectorAll('.composer-image').length === 4,
    )
    await input.setInputFiles({
      name: 'fifth.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('fifth'),
    })
    assert.match(await page.getByRole('alert').textContent(), /最多 4 个文件/)
    assert.equal(await page.locator('.composer-image').count(), 4)
    await page
      .getByRole('button', { name: '移除 code-0.ts', exact: true })
      .click()
    await page.locator('textarea').evaluate((element) => {
      const data = new DataTransfer()
      data.items.add(new File(['pasted'], 'pasted.txt', { type: 'text/plain' }))
      element.dispatchEvent(
        new ClipboardEvent('paste', {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      )
    })
    await page.waitForFunction(
      () => document.querySelectorAll('.composer-image').length === 4,
    )
    await page.locator('.composer-send').click()
    await page.waitForFunction(() => window.sent?.files.length === 4)
    assert.deepEqual(await page.evaluate(() => window.sent.files), [
      'code-1.ts',
      'code-2.ts',
      'code-3.ts',
      'pasted.txt',
    ])
    await page.waitForFunction(
      () => document.querySelectorAll('.composer-image').length === 0,
    )
    await page.locator('.message-file summary').click()
    assert.equal(
      await page.locator('.message-file pre').textContent(),
      '1: const value = 42',
    )
    const overflow = await page
      .locator('.message-file')
      .evaluate((element) => element.scrollWidth > element.clientWidth)
    assert.equal(overflow, false)
    const generated = page.getByRole('button', { name: '放大 generated-1.png' })
    await generated.click()
    const preview = page.getByRole('dialog', { name: '预览 generated-1.png' })
    await preview.waitFor()
    await page.waitForFunction(
      () => document.querySelector('dialog[open] img')?.naturalWidth === 1,
    )
    await page.keyboard.press('Escape')
    await preview.waitFor({ state: 'hidden' })
    assert.equal(
      await generated.evaluate((node) => node === document.activeElement),
      true,
    )
    await page.close()
  } finally {
    await browser.close()
  }
})

test('queue editor pastes files, enforces total limit, retries uploads once and preserves cancellation', async () => {
  const built = await build({
    absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
    stdin: {
      contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
import {QueueBar} from './frontend/features/chat/QueueBar';
import './frontend/styles/style.css';
const root=createRoot(document.getElementById('root'));
window.renderQueue=(sessionId)=>root.render(<QueueBar sessionId={sessionId} agentTemplates={[]}/>);
window.renderQueue('s');`,
      resolveDir: fileURLToPath(new URL('..', import.meta.url)),
      loader: 'tsx',
    },
    bundle: true,
    format: 'iife',
    jsx: 'automatic',
    write: false,
    outdir: '/tmp/queue-ui-bundle',
    plugins: [
      {
        name: 'queue-fixture',
        setup(build) {
          build.onLoad({ filter: /lib[\\/]transport\.ts$/ }, () => ({
            contents: `export const transport={onEvent(handler){window.queueListener=handler;return ()=>{window.queueListener=null}}}`,
          }))
          build.onLoad({ filter: /api[\\/]client\.ts$/ }, () => ({
            contents: `
window.q={id:'q',sessionId:'s',content:'original',attachmentAssetIds:['old'],position:0};
window.uploads=0;window.deletes=[];window.updates=0;window.resumes=0;window.resumeSessions=[];
const assets={old:{fileName:'old.txt',mimeType:'text/plain'}};
export async function request(method,p){
 if(method==='queue.list')return {items:[{...window.q,sessionId:p.sessionId}],paused:false};
 if(method==='queue.pause'){if(window.delayPause)await new Promise(resolve=>window.releasePause=resolve);return {paused:!window.alreadyPaused}};
 if(method==='queue.resume'){window.resumes++;window.resumeSessions.push(p.sessionId);return {resumed:true}};
 if(method==='asset.read')return {asset:assets[p.assetId],text:'text',base64:null};
 if(method==='asset.upload_document'){const id='new-'+(++window.uploads);assets[id]={fileName:p.fileName,mimeType:'text/plain'};return {asset:{assetId:id}}};
 if(method==='asset.delete'){window.deletes.push(p.assetId);return {removed:true}};
 if(method==='queue.update'){
 window.updates++;if(window.failUpdate){window.failUpdate=false;throw new Error('save failed')};
 window.q={...window.q,content:p.content,attachmentAssetIds:p.attachmentAssetIds};
 window.queueListener?.({type:'queue.changed',sessionId:'s',items:[window.q],paused:true});return {item:window.q};
 }
 throw new Error('unexpected '+method);
}
export const requestList=request;`,
          }))
        },
      },
    ],
  })
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({
      viewport: { width: 700, height: 800 },
    })
    await page.route('https://queue.test/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><meta charset="utf-8"><div id="root"></div>',
      }),
    )
    await page.goto('https://queue.test/')
    await page.addStyleTag({
      content: built.outputFiles.find((file) => file.path.endsWith('.css'))
        .text,
    })
    await page.addScriptTag({
      content: built.outputFiles.find((file) => file.path.endsWith('.js')).text,
    })
    await page.getByText('old.txt', { exact: true }).waitFor()
    await page.getByRole('button', { name: '修改', exact: true }).click()
    const editor = page.getByRole('textbox', { name: '编辑待发送消息' })
    await editor.evaluate((element) => {
      const data = new DataTransfer()
      for (let i = 0; i < 3; i++)
        data.items.add(
          new File(['text'], 'pasted-' + i + '.txt', { type: 'text/plain' }),
        )
      element.dispatchEvent(
        new ClipboardEvent('paste', {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      )
    })
    await page.waitForFunction(
      () => document.querySelectorAll('.composer-image').length === 4,
    )
    await page.locator('input[type=file]').setInputFiles({
      name: 'extra.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('extra'),
    })
    assert.match(await page.getByRole('alert').textContent(), /最多 4/)
    await page
      .getByRole('button', { name: '移除 old.txt', exact: true })
      .click()
    await editor.fill('edited')
    await page.evaluate(() => {
      window.failUpdate = true
    })
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await page.getByText('save failed', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.uploads), 3)
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await editor.waitFor({ state: 'hidden' })
    assert.equal(await page.evaluate(() => window.uploads), 3)
    assert.deepEqual(await page.evaluate(() => window.q.attachmentAssetIds), [
      'new-1',
      'new-2',
      'new-3',
    ])
    assert.deepEqual(await page.evaluate(() => window.deletes), [])
    assert.equal(await page.evaluate(() => window.resumes), 1)
    await page.getByRole('button', { name: '修改', exact: true }).click()
    await page
      .getByRole('button', { name: '移除 pasted-0.txt', exact: true })
      .click()
    await editor.fill('discarded')
    await page.getByRole('button', { name: '取消', exact: true }).click()
    assert.equal(await page.evaluate(() => window.q.content), 'edited')
    assert.deepEqual(await page.evaluate(() => window.q.attachmentAssetIds), [
      'new-1',
      'new-2',
      'new-3',
    ])
    // Cancelling a failed edit only reclaims its own new uploads.
    await page.getByRole('button', { name: '修改', exact: true }).click()
    await page.locator('input[type=file]').setInputFiles({
      name: 'cancelled.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('draft'),
    })
    await page.evaluate(() => {
      window.failUpdate = true
    })
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await page.getByText('save failed', { exact: true }).waitFor()
    await page.getByRole('button', { name: '取消', exact: true }).click()
    await page.waitForFunction(() => window.deletes.includes('new-4'))
    assert.deepEqual(await page.evaluate(() => window.deletes), ['new-4'])

    // A pre-existing pause belongs to the user, not the editor.
    const resumed = await page.evaluate(() => window.resumes)
    await page.evaluate(() => {
      window.alreadyPaused = true
    })
    await page.getByRole('button', { name: '修改', exact: true }).click()
    await editor.waitFor()
    await page.getByRole('button', { name: '取消', exact: true }).click()
    assert.equal(await page.evaluate(() => window.resumes), resumed)
    await page.evaluate(() => {
      window.alreadyPaused = false
    })

    // Removing the entry from another surface must release our edit pause.
    await page.getByRole('button', { name: '修改', exact: true }).click()
    await editor.waitFor()
    await page.evaluate(() =>
      window.queueListener({
        type: 'queue.changed',
        sessionId: 's',
        items: [],
        paused: true,
      }),
    )
    await page.waitForFunction((count) => window.resumes === count + 1, resumed)
    await page.evaluate(() =>
      window.queueListener({
        type: 'queue.changed',
        sessionId: 's',
        items: [window.q],
        paused: false,
      }),
    )

    // A late pause response after session switching only resumes its old session.
    await page.evaluate(() => {
      window.delayPause = true
    })
    await page.getByRole('button', { name: '修改', exact: true }).click()
    await page.waitForFunction(() => typeof window.releasePause === 'function')
    await page.evaluate(() => window.renderQueue('other-session'))
    await page.getByRole('button', { name: '修改', exact: true }).waitFor()
    await page.evaluate(() => window.releasePause())
    await page.waitForFunction((count) => window.resumes === count + 2, resumed)
    assert.equal(await editor.count(), 0)
    assert.equal(await page.evaluate(() => window.resumeSessions.at(-1)), 's')
    await page.close()
  } finally {
    await browser.close()
  }
})

test('removing the first frame keeps the tail slot and blocks sending until replaced', async () => {
  const built = await build({
    absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
    stdin: {
      contents: `import {createRoot} from 'react-dom/client';
import {Composer} from './frontend/components/Composer';
createRoot(document.getElementById('root')).render(
  <Composer placeholder="输入消息" selectedModelKey="video" modelOptions={[{
    key:'video', label:'Video', group:'Test', purpose:'video',
    mediaInput:{imageSlots:'frames', maxImages:2, imageTypes:['image/png']}
  }]} onSend={async(_text, _agent, files)=>{window.sent=files.map(file=>file.name)}}/>
);`,
      resolveDir: fileURLToPath(new URL('..', import.meta.url)),
      loader: 'tsx',
    },
    bundle: true,
    format: 'iife',
    jsx: 'automatic',
    write: false,
    outdir: '/tmp/frame-slots-bundle',
  })
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage()
    await page.route('https://frames.test/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><meta charset="utf-8"><div id="root"></div>',
      }),
    )
    await page.goto('https://frames.test/')
    await page.addScriptTag({
      content: built.outputFiles.find((item) => item.path.endsWith('.js')).text,
    })
    async function choose(label, name, mimeType = 'image/png') {
      const pending = page.waitForEvent('filechooser')
      await page.getByRole('button', { name: label, exact: true }).click()
      await (
        await pending
      ).setFiles({ name, mimeType, buffer: Buffer.from('fixture') })
    }
    await choose('添加尾帧', 'last.png')
    await choose('添加首帧', 'invalid.jpg', 'image/jpeg')
    assert.match(await page.getByRole('alert').textContent(), /PNG/)
    await choose('添加首帧', 'first.png')
    await page
      .getByRole('button', { name: '移除 first.png', exact: true })
      .click()
    assert.match(
      await page.locator('.composer-image').textContent(),
      /尾帧 · last.png/,
    )
    await page.getByPlaceholder('输入消息').fill('生成一个镜头')
    await page.getByRole('button', { name: '发送', exact: true }).click()
    assert.match(await page.getByRole('alert').textContent(), /补上首帧/)
    await choose('添加首帧', 'replacement.png')
    await page.getByRole('button', { name: '发送', exact: true }).click()
    assert.deepEqual(await page.evaluate(() => window.sent), [
      'replacement.png',
      'last.png',
    ])
  } finally {
    await browser.close()
  }
})
