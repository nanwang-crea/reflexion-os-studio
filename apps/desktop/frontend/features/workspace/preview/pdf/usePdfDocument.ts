import { useEffect, useState } from 'react'
import {
  getDocument,
  PasswordException,
  PDFWorker,
  type PDFDocumentLoadingTask,
} from 'unpdf/pdfjs'
// The standalone PDF.js bundle initializes its message handler in a worker.
import workerUrl from 'unpdf/pdfjs?url'
import { WorkspacePdfRange } from './WorkspacePdfRange'
import { PdfCMapFactory } from './PdfCMapFactory'

const WORKER_SHUTDOWN_TIMEOUT_MS = 2_000

type PdfDocument = Awaited<PDFDocumentLoadingTask['promise']>

type PdfState =
  | { status: 'loading' }
  | { status: 'ready'; document: PdfDocument }
  | { status: 'error'; message: string }

export function usePdfDocument(token: string, sizeBytes: number): PdfState {
  const [state, setState] = useState<PdfState>({ status: 'loading' })

  useEffect(() => {
    let active = true
    let thread: Worker | undefined
    let worker: PDFWorker | undefined
    let loading: PDFDocumentLoadingTask | undefined
    let shutdownTimer: ReturnType<typeof setTimeout> | undefined
    const workerEvents = new AbortController()

    const fail = (error: unknown): void => {
      if (active) {
        setState({
          status: 'error',
          message: error instanceof Error ? error.message : String(error),
        })
      }
    }

    const closeThread = (): void => {
      clearTimeout(shutdownTimer)
      workerEvents.abort()
      worker?.destroy()
      thread?.terminate()
      worker = undefined
      thread = undefined
    }

    const closeDocument = (): void => {
      const task = loading
      loading = undefined
      if (!task) {
        if (!shutdownTimer) closeThread()
        return
      }
      // Some WebViews terminate the thread before it can acknowledge the destroy request.
      if (thread)
        shutdownTimer = setTimeout(closeThread, WORKER_SHUTDOWN_TIMEOUT_MS)
      void task
        .destroy()
        .catch(() => {})
        .finally(closeThread)
    }

    const open = (): void => {
      try {
        const range = new WorkspacePdfRange(token, sizeBytes, (error) => {
          fail(error)
          closeDocument()
        })
        const task = getDocument({
          range,
          disableStream: true,
          disableAutoFetch: true,
          rangeChunkSize: 128 * 1024,
          worker,
          useWasm: false,
          useSystemFonts: true,
          BinaryDataFactory: PdfCMapFactory,
          useWorkerFetch: false,
        })
        loading = task
        void task.promise
          .then((document) => {
            if (active && loading === task)
              setState({ status: 'ready', document })
          })
          .catch((error: unknown) => {
            if (loading !== task) return
            fail(
              error instanceof PasswordException
                ? '此 PDF 需要密码才能打开。'
                : error,
            )
          })
      } catch (error) {
        closeThread()
        fail(error)
      }
    }

    setState({ status: 'loading' })
    try {
      const port = new Worker(workerUrl, { type: 'module' })
      thread = port
      // Start after PDF.js announces readiness. Some WebViews restrict workers
      // on custom protocols, so let unpdf use its in-process worker on startup failure.
      port.addEventListener(
        'message',
        () => {
          if (active) {
            worker = PDFWorker.create({ port })
            open()
          }
        },
        { once: true, signal: workerEvents.signal },
      )
      port.addEventListener(
        'error',
        () => {
          const workerWasLoading = loading !== undefined
          // The dead port cannot acknowledge PDF.js's destroy request.
          loading = undefined
          closeThread()
          if (!active) return
          if (workerWasLoading) fail('PDF 渲染进程意外停止。')
          else open()
        },
        { once: true, signal: workerEvents.signal },
      )
    } catch {
      open()
    }

    return () => {
      active = false
      closeDocument()
    }
  }, [sizeBytes, token])
  return state
}
