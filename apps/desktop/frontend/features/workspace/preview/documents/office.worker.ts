import type { DocumentContent, SpreadsheetContent } from './document-content'
import { readLegacyWord } from './legacy-word'
import { readSpreadsheet } from './spreadsheet'

export type OfficeWorkerResponse =
  | { status: 'document'; content: DocumentContent }
  | { status: 'spreadsheet'; content: SpreadsheetContent }
  | { status: 'error'; message: string }

self.onmessage = async (
  event: MessageEvent<{ bytes: Uint8Array; extension: string }>,
) => {
  const { bytes, extension } = event.data
  let response: OfficeWorkerResponse
  try {
    response =
      extension === 'doc'
        ? { status: 'document', content: readLegacyWord(bytes) }
        : {
            status: 'spreadsheet',
            content: await readSpreadsheet(bytes, extension),
          }
  } catch (error) {
    response = {
      status: 'error',
      message: error instanceof Error ? error.message : '无法读取文件。',
    }
  }
  self.postMessage(response)
}
