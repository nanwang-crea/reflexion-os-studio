import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

// Mirror Vite's worker asset URL in workspace fixtures bundled with esbuild.
export const pdfWorkerAsset = {
  name: 'pdf-worker-asset',
  setup(build) {
    build.onResolve({ filter: /^unpdf\/pdfjs\?url$/ }, () => ({
      path: fileURLToPath(import.meta.resolve('unpdf/pdfjs')),
      namespace: 'pdf-worker-url',
    }))
    build.onLoad(
      { filter: /.*/, namespace: 'pdf-worker-url' },
      async ({ path }) => ({
        contents: await readFile(path),
        loader: 'file',
      }),
    )
  },
}
