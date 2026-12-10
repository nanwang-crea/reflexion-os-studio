import { WORKSPACE_PREVIEW_RANGE_BYTES } from '@reflexion-os-studio/contracts'
import { PDFDataRangeTransport } from 'unpdf/pdfjs'
import { readWorkspacePreview } from '../../../../api/workspace'

export class WorkspacePdfRange extends PDFDataRangeTransport {
  private disposed = false

  constructor(
    private readonly token: string,
    sizeBytes: number,
    private readonly onError: (error: unknown) => void,
  ) {
    super(sizeBytes, null, true)
  }

  override requestDataRange(begin: number, end: number): void {
    void this.read(begin, end).catch((error: unknown) => {
      if (this.disposed) return
      this.abort()
      this.onError(error)
    })
  }

  override abort(): void {
    this.disposed = true
  }

  private async read(begin: number, end: number): Promise<void> {
    const bytes = new Uint8Array(end - begin)
    for (let offset = begin; offset < end && !this.disposed;) {
      const length = Math.min(WORKSPACE_PREVIEW_RANGE_BYTES, end - offset)
      const { dataBase64 } = await readWorkspacePreview(
        this.token,
        offset,
        length,
      )
      const chunk = atob(dataBase64)
      if (chunk.length !== length) throw new Error('PDF 数据读取不完整')
      for (let index = 0; index < length; index++) {
        bytes[offset - begin + index] = chunk.charCodeAt(index)
      }
      offset += length
    }
    if (!this.disposed) this.onDataRange(begin, bytes)
  }
}
