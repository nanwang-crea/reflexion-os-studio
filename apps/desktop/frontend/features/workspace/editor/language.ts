import type { languages } from 'monaco-editor'

// Monaco 的注册表是语言 ID、后缀和特殊文件名的真源。
// 只补注册表未声明的常见别名；不把不支持的语言冒充为其他语言。
const EXTENSION_ALIASES: Record<string, string> = {
  '.jsonc': 'json',
  '.jsonl': 'json',
  '.ndjson': 'json',
  '.toml': 'ini',
  '.zsh': 'shell',
  '.ksh': 'shell',
  '.fish': 'shell',
  '.pyi': 'python',
  '.pyw': 'python',
  '.kts': 'kotlin',
  '.rmd': 'markdown',
}

const FILENAME_ALIASES: Record<string, string> = {
  '.babelrc': 'json',
  '.eslintrc': 'json',
  '.prettierrc': 'json',
  '.stylelintrc': 'json',
  '.bashrc': 'shell',
  '.bash_profile': 'shell',
  '.bash_login': 'shell',
  '.bash_logout': 'shell',
  '.zshrc': 'shell',
  '.zprofile': 'shell',
  '.zshenv': 'shell',
  '.zlogin': 'shell',
  '.zlogout': 'shell',
  '.profile': 'shell',
  Gemfile: 'ruby',
  Rakefile: 'ruby',
  Guardfile: 'ruby',
  Vagrantfile: 'ruby',
  Brewfile: 'ruby',
  Podfile: 'ruby',
  Containerfile: 'dockerfile',
}

let extensions = new Map<string, string>()
let filenames = new Map<string, string>()

/** 启动时由本地 Monaco 初始化一次，无需加载各语言 tokenizer。 */
export function registerFileLanguages(
  definitions: readonly languages.ILanguageExtensionPoint[],
): void {
  const supported = new Set(definitions.map(({ id }) => id))
  extensions = new Map()
  filenames = new Map()
  for (const definition of definitions) {
    for (const extension of definition.extensions ?? []) {
      extensions.set(extension.toLowerCase(), definition.id)
    }
    for (const filename of definition.filenames ?? []) {
      filenames.set(filename, definition.id)
    }
  }
  for (const [extension, id] of Object.entries(EXTENSION_ALIASES)) {
    if (supported.has(id) && !extensions.has(extension)) {
      extensions.set(extension, id)
    }
  }
  for (const [filename, id] of Object.entries(FILENAME_ALIASES)) {
    if (supported.has(id) && !filenames.has(filename)) {
      filenames.set(filename, id)
    }
  }
}

/** 根据文件路径返回已注册的 Monaco language ID。 */
export function getLanguageForFile(filePath: string): string {
  const filename = getFileName(filePath)
  const exact = filenames.get(filename)
  if (exact) return exact
  if (/^(dockerfile|containerfile)(\..+)?$/i.test(filename)) {
    return extensions.get('.dockerfile') ?? 'plaintext'
  }
  // 从最长后缀开始匹配，保留 .d.ts 等复合后缀的优先级。
  for (let dot = filename.indexOf('.'); dot >= 0;) {
    const language = extensions.get(filename.slice(dot).toLowerCase())
    if (language) return language
    dot = filename.indexOf('.', dot + 1)
  }
  return 'plaintext'
}

/** 返回文件基名；同时兼容 POSIX 与 Windows 路径。 */
export function getFileName(filePath: string): string {
  return filePath.split(/[\\/]/).pop() ?? filePath
}
