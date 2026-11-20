import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('..', import.meta.url))
const directory = mkdtempSync(join(tmpdir(), 'reflexion-editor-language-'))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = join(directory, 'language.mjs')
await build({
  absWorkingDir: root,
  entryPoints: ['frontend/features/workspace/editor/language.ts'],
  bundle: true,
  format: 'esm',
  outfile,
})
const { registerFileLanguages, getLanguageForFile, getFileName } = await import(
  pathToFileURL(outfile).href
)

// 使用已安装 Monaco 的真实注册声明，只捕获元数据，不启动浏览器服务或 loader。
const definitions = [{ id: 'json', extensions: ['.json'] }]
const registry = join(
  root,
  'node_modules/monaco-editor/esm/vs/languages/definitions',
)
for (const entry of readdirSync(registry, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  const source = readFileSync(join(registry, entry.name, 'register.js'), 'utf8')
  runInNewContext(source.replace(/^import .*;\r?\n/gm, ''), {
    registerLanguage: (definition) => definitions.push(definition),
  })
}
registerFileLanguages(definitions)

test('真实注册表中的所有后缀和特殊文件名都能识别为有效语言', () => {
  const ids = new Set(definitions.map(({ id }) => id))
  for (const definition of definitions) {
    for (const extension of definition.extensions ?? []) {
      const result = getLanguageForFile(`src/example${extension}`)
      assert.notEqual(result, 'plaintext', extension)
      assert.ok(ids.has(result), extension)
    }
    for (const filename of definition.filenames ?? []) {
      assert.ok(ids.has(getLanguageForFile(filename)), filename)
    }
  }
})

test('脚本、JSX、TSX、JSONC 及常见配置使用 Monaco 支持的 ID', () => {
  for (const [file, expected] of Object.entries({
    'tools/menu-variants.mjs': 'javascript',
    'tools/test.cjs': 'javascript',
    'App.jsx': 'javascript',
    'App.tsx': 'typescript',
    'module.mts': 'typescript',
    'module.cts': 'typescript',
    'tsconfig.json': 'json',
    'settings.jsonc': 'json',
    'Cargo.toml': 'ini',
    '.prettierrc': 'json',
    '.zshrc': 'shell',
    'script.ps1': 'powershell',
    'script.cmd': 'bat',
    'query.graphql': 'graphql',
    'schema.proto': 'proto',
    'Dockerfile.dev': 'dockerfile',
    Containerfile: 'dockerfile',
    Gemfile: 'ruby',
    'src/FILE.MJS': 'javascript',
    'C:\\project\\src\\file.tsx': 'typescript',
  })) {
    assert.equal(getLanguageForFile(file), expected, file)
  }
})

test('未知后缀和对象原型名称保持纯文本，路径分隔符均可用', () => {
  for (const file of [
    'README',
    'file.unknown',
    'constructor',
    'file.toString',
  ]) {
    assert.equal(getLanguageForFile(file), 'plaintext', file)
  }
  assert.equal(getFileName('C:\\project\\file.ts'), 'file.ts')
  assert.equal(getFileName('/project/file.ts'), 'file.ts')
})
