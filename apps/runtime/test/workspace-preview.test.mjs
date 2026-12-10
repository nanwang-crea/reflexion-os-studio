import assert from 'node:assert/strict'
import {
  closeSync,
  ftruncateSync,
  mkdtempSync,
  openSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { createServer, IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import { test } from 'node:test'
import { getDocument, PDFDataRangeTransport } from 'unpdf/pdfjs'
import { AssetService } from '../dist/assets/service.js'
import { workspacePreviewHandlers } from '../dist/workspace/preview/handlers.js'
import {
  SystemRuntimeClient,
  resolveSystemRuntimeBinary,
} from '../dist/system.js'

const BINARY = resolveSystemRuntimeBinary()

test(
  'workspace previews seek in large PDF and video files and revoke access on close',
  { skip: BINARY === null, timeout: 15_000 },
  async (t) => {
    const workspace = mkdtempSync(join(tmpdir(), 'reflexion-preview-'))
    const ready = Promise.withResolvers()
    const client = new SystemRuntimeClient(BINARY, [], (status) => {
      if (status === 'ready') ready.resolve()
    })
    const store = { projects: { get: () => ({ folderPath: workspace }) } }
    const assets = new AssetService(store, workspace)
    const context = { store, system: client, assets }
    t.after(async () => {
      assets.localPreview.stop()
      await client.shutdown()
      rmSync(workspace, { force: true, recursive: true })
    })
    const size = 24 * 1024 * 1024
    const video = openSync(join(workspace, 'large.mp4'), 'w')
    try {
      ftruncateSync(video, size)
      writeSync(video, Buffer.from('last'), 0, 4, size - 4)
    } finally {
      closeSync(video)
    }
    const pdfPath = join(workspace, 'large.pdf')
    writeSparsePdf(pdfPath, size)
    if (process.platform !== 'win32') {
      writeFileSync(join(workspace, '.env'), 'synthetic policy fixture')
      symlinkSync(join(workspace, '.env'), join(workspace, 'denied.pdf'))
    }

    client.start()
    await ready.promise
    const open = (path, mode = 'file') =>
      workspacePreviewHandlers['workspace.preview.open'](
        { projectId: 'workspace', path, mode },
        context,
      )
    const release = (token) =>
      workspacePreviewHandlers['workspace.preview.release']({ token }, context)
    const pdfPreview = await open('large.pdf')
    assert.equal(pdfPreview.kind, 'pdf')
    const requestedBytes = []
    const readFailure = Promise.withResolvers()
    const range = new PDFDataRangeTransport(pdfPreview.sizeBytes, null, true)
    const read = (offset, length) =>
      workspacePreviewHandlers['workspace.preview.read'](
        { token: pdfPreview.token, offset, length },
        context,
      )
    range.requestDataRange = (begin, end) => {
      requestedBytes.push(end - begin)
      void read(begin, end - begin)
        .then(({ dataBase64 }) => {
          range.onDataRange(
            begin,
            Uint8Array.from(Buffer.from(dataBase64, 'base64')),
          )
        })
        .catch(readFailure.reject)
    }
    const task = getDocument({
      range,
      disableStream: true,
      disableAutoFetch: true,
      rangeChunkSize: 128 * 1024,
    })
    try {
      const document = await Promise.race([task.promise, readFailure.promise])
      assert.equal(document.numPages, 1)
      assert.equal((await document.getPage(1)).pageNumber, 1)
      const bytesRead = requestedBytes.reduce(
        (total, count) => total + count,
        0,
      )
      assert.ok(bytesRead > 0 && bytesRead < size / 2)
      t.diagnostic(
        `PDF first page: ${bytesRead} of ${pdfPreview.sizeBytes} bytes read`,
      )
    } finally {
      await task.destroy()
      release(pdfPreview.token)
    }
    assert.throws(() => read(0, 16), /预览已失效/)
    let videoSource
    await workspacePreviewHandlers['workspace.preview.open'](
      { projectId: 'workspace', path: 'large.mp4', mode: 'file' },
      {
        ...context,
        assets: {
          localPreview: {
            publish(source) {
              videoSource = source
              return { url: 'http://127.0.0.1/preview', token: 'video-test' }
            },
          },
        },
      },
    )
    // Exercise the actual HTTP response and Rust ranges without binding a port.
    const request = new IncomingMessage(new PassThrough())
    request.method = 'GET'
    request.headers.range = 'bytes=-4'
    const response = new ServerResponse(request)
    const output = []
    response.assignSocket(
      new Writable({
        write(chunk, _encoding, callback) {
          output.push(Buffer.from(chunk))
          callback()
        },
      }),
    )
    try {
      await videoSource.serve(request, response)
      const [headers, body] = Buffer.concat(output).toString().split('\r\n\r\n')
      assert.match(headers, /^HTTP\/1\.1 206/)
      assert.equal(
        response.getHeader('content-range'),
        `bytes ${size - 4}-${size - 1}/${size}`,
      )
      assert.equal(body, 'last')
    } finally {
      videoSource.close()
    }
    await t.test(
      'video responds to ranges and release over loopback',
      async (videoTest) => {
        const probe = createServer()
        try {
          await new Promise((resolve, reject) => {
            probe.once('error', reject).listen(0, '127.0.0.1', resolve)
          })
        } catch (error) {
          if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error
          videoTest.skip(`loopback listener unavailable: ${error.code}`)
          return
        } finally {
          probe.close()
        }
        const videoPreview = await open('large.mp4')
        assert.equal(videoPreview.kind, 'video')
        const head = await fetch(videoPreview.url, { method: 'HEAD' })
        assert.equal(head.headers.get('content-length'), String(size))
        assert.equal(head.headers.get('accept-ranges'), 'bytes')
        const tail = await fetch(videoPreview.url, {
          headers: { range: 'bytes=-4' },
        })
        assert.equal(tail.status, 206)
        assert.equal(
          tail.headers.get('content-range'),
          `bytes ${size - 4}-${size - 1}/${size}`,
        )
        assert.equal(await tail.text(), 'last')
        const invalid = await fetch(videoPreview.url, {
          headers: { range: `bytes=${size}-` },
        })
        assert.equal(invalid.status, 416)
        release(videoPreview.token)
        assert.equal((await fetch(videoPreview.url)).status, 404)
      },
    )
    await assert.rejects(open('../large.pdf'), /\.\./)
    await assert.rejects(open('large.pdf', 'layout'), /不支持版式预览/)
    if (process.platform !== 'win32')
      await assert.rejects(open('denied.pdf'), /sensitive path denied/)
  },
)

function writeSparsePdf(path, offset) {
  const file = openSync(path, 'w')
  try {
    const header = '%PDF-1.4\n'
    const catalog = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'
    const pages = '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'
    const paddingLength = offset - 4096
    const padding = `4 0 obj\n<< /Length ${paddingLength} >>\nstream\n`
    const paddingOffset = header.length + catalog.length + pages.length
    const paddingStart = paddingOffset + padding.length
    writeSync(file, header + catalog + pages + padding)
    const paddingEnd = paddingStart + paddingLength
    writeSync(file, '\nendstream\nendobj\n', paddingEnd)
    const page =
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] >>\nendobj\n'
    const entries = [
      header.length,
      header.length + catalog.length,
      offset,
      paddingOffset,
    ]
      .map((position) => `${String(position).padStart(10, '0')} 00000 n \n`)
      .join('')
    const xref = offset + page.length
    const body = `${page}xref\n0 5\n0000000000 65535 f \n${entries}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
    writeSync(file, body, offset)
  } finally {
    closeSync(file)
  }
}
