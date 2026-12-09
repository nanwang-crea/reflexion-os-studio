import { useEffect, useState } from 'react'
import { decodePreviewBytes } from './archive'
import type { OfficeWorkerResponse } from './office.worker'
import { readTextDocument } from './text-document'

type State = { status: 'loading' } | OfficeWorkerResponse

export function useDocumentPreview(
  dataUrl: string,
  extension: string,
  spreadsheet: boolean,
): State {
  const [state, setState] = useState<State>({ status: 'loading' })
  useEffect(() => {
    let thread: Worker | undefined
    let timer: number | undefined
    const release = (): void => {
      window.clearTimeout(timer)
      thread?.terminate()
      thread = undefined
    }
    try {
      const bytes = decodePreviewBytes(dataUrl)
      if (!spreadsheet && extension !== 'doc') {
        setState({
          status: 'document',
          content: readTextDocument(bytes, extension),
        })
        return
      }
      const worker = new Worker(
        new URL('./office.worker.ts', import.meta.url),
        { type: 'module' },
      )
      thread = worker
      worker.onmessage = (event: MessageEvent<OfficeWorkerResponse>) => {
        if (!thread) return
        setState(event.data)
        release()
      }
      worker.onerror = () => {
        if (!thread) return
        setState({ status: 'error', message: '文件预览进程启动失败。' })
        release()
      }
      timer = window.setTimeout(() => {
        setState({
          status: 'error',
          message: '文件解析超时，请拆分文件后重试。',
        })
        release()
      }, 15_000)
      worker.postMessage({ bytes, extension }, [bytes.buffer])
    } catch (error) {
      release()
      setState({
        status: 'error',
        message: error instanceof Error ? error.message : '预览失败。',
      })
    }
    return release
  }, [dataUrl, extension, spreadsheet])
  return state
}
