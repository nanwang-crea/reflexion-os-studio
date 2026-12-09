export class PdfCMapFactory {
  async fetch({
    kind,
    filename,
  }: {
    kind: string
    filename: string
  }): Promise<Uint8Array> {
    const url =
      kind === 'cMapUrl'
        ? (await import('./pdf-cmap-assets')).pdfCMaps[filename]
        : undefined
    if (typeof url !== 'string')
      throw new Error(`PDF resource unavailable: ${filename}`)
    const bytes = atob(url.slice(url.indexOf(',') + 1))
    return Uint8Array.from(bytes, (byte) => byte.charCodeAt(0))
  }
}
