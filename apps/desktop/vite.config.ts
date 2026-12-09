import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import MonacoEditorPlugin from 'vite-plugin-monaco-editor'

// vite-plugin-monaco-editor exports CJS with .default wrapper; resolve to the actual plugin function
const monacoEditorPlugin =
  (MonacoEditorPlugin as unknown as { default?: typeof MonacoEditorPlugin })
    .default ?? MonacoEditorPlugin

const require = createRequire(import.meta.url)
const pdfCMapDir = join(
  dirname(require.resolve('pdfjs-dist/package.json')),
  'cmaps',
)

export default defineConfig({
  root: '.',
  base: './',
  worker: { format: 'es' },
  resolve: { alias: { '@pdf-cmaps': pdfCMapDir } },
  plugins: [
    react(),
    {
      name: 'preview-dependency-licenses',
      async generateBundle() {
        const licenses = {
          'pdf-cmaps': join(pdfCMapDir, 'LICENSE'),
          sheetjs: join(dirname(require.resolve('xlsx')), 'LICENSE'),
          fflate: join(dirname(require.resolve('fflate')), '..', 'LICENSE'),
        }
        for (const [name, source] of Object.entries(licenses)) {
          this.emitFile({
            type: 'asset',
            fileName: `licenses/${name}.txt`,
            source: await readFile(source),
          })
        }
      },
    },
    {
      name: 'remote-html-without-native-editor',
      transformIndexHtml: {
        order: 'post',
        handler: (html, context) =>
          context.filename.endsWith('remote.html')
            ? html.replace(
                /<script>self\["MonacoEnvironment"\][\s\S]*?<\/script>/,
                '',
              )
            : html,
      },
    },
    monacoEditorPlugin({
      languageWorkers: [
        'editorWorkerService',
        'typescript',
        'json',
        'css',
        'html',
      ],
    }),
  ],
  build: {
    manifest: true,
    outDir: 'dist-frontend',
    emptyOutDir: true,
    // Monaco 约 4 MB，首次打开编辑器时才加载，仍随桌面应用离线分发。
    // 保留现有告警线，监测这类大型资源的非预期增长。
    chunkSizeWarningLimit: 5_500,
    rollupOptions: {
      input: { desktop: 'index.html', remote: 'remote.html' },
      onwarn(warning, warn) {
        // Zod 4.5.x 的纯注释位置会触发 Rollup INVALID_ANNOTATION；Rollup 本身
        // 会安全删除该注释。只过滤这个第三方已知告警，其余 warning 原样上报。
        if (
          warning.code === 'INVALID_ANNOTATION' &&
          warning.id?.includes('/node_modules/.pnpm/zod@')
        ) {
          return
        }
        warn(warning)
      },
    },
  },
})
