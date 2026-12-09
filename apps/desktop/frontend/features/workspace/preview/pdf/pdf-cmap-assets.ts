// Load the official assets only when a PDF requests a predefined CMap.
// Inline the bytes so both worker modes can read them under the desktop CSP.
const assets = import.meta.glob<string>('@pdf-cmaps/*.bcmap', {
  eager: true,
  import: 'default',
  query: '?url&inline',
})

export const pdfCMaps: Record<string, string> = Object.fromEntries(
  Object.entries(assets).map(([path, url]) => [
    path.slice(path.lastIndexOf('/') + 1),
    url,
  ]),
)
