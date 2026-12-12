import type { editor } from 'monaco-editor'

/** Monaco 主题名常量。 */
export const THEME_NAME = 'reflexion-dark'

/** 主题 token 颜色映射。 */
export const THEME_DATA: editor.IStandaloneThemeData = {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '6a9955', fontStyle: 'italic' },
    { token: 'keyword', foreground: '569cd6' },
    { token: 'string', foreground: 'ce9178' },
    { token: 'number', foreground: 'b5cea8' },
    { token: 'type', foreground: '4ec9b0' },
    { token: 'function', foreground: 'dcdcaa' },
    { token: 'variable', foreground: '9cdcfe' },
    { token: 'operator', foreground: 'd4d4d4' },
    { token: 'delimiter', foreground: 'd4d4d4' },
    { token: 'tag', foreground: '569cd6' },
    { token: 'attribute.name', foreground: '9cdcfe' },
    { token: 'attribute.value', foreground: 'ce9178' },
    { token: 'regexp', foreground: 'd16969' },
  ],
  colors: {
    /* 与 style.css --bg-editor 同步（active 标签融合） */
    'editor.background': '#1e1e1e',
    'editor.foreground': '#d4d4d4',
    'editor.lineHighlightBackground': '#2a2d2e',
    'editor.selectionBackground': '#264f78',
    'editorCursor.foreground': '#aeafad',
    'editorLineNumber.foreground': '#858585',
    'editorLineNumber.activeForeground': '#c6c6c6',
    'editorIndentGuide.background1': '#303038',
    'editorIndentGuide.activeBackground1': '#555560',
    'editor.selectionHighlightBackground': '#add6ff26',
    'diffEditor.insertedTextBackground': '#2ea04333',
    'diffEditor.removedTextBackground': '#f8514933',
  },
}

/** Monaco 默认编辑器选项。 */
export const DEFAULT_EDITOR_OPTIONS: editor.IStandaloneEditorConstructionOptions =
  {
    fontSize: 13,
    fontFamily: "'SF Mono', 'Menlo', 'Monaco', 'Consolas', monospace",
    fontLigatures: true,
    lineHeight: 22,
    padding: { top: 14, bottom: 14 },
    lineNumbersMinChars: 4,
    renderLineHighlight: 'gutter',
    overviewRulerBorder: false,
    hideCursorInOverviewRuler: true,
    scrollbar: {
      verticalScrollbarSize: 9,
      horizontalScrollbarSize: 9,
      useShadows: false,
    },
    scrollBeyondLastLine: false,
    renderWhitespace: 'selection',
    bracketPairColorization: { enabled: true },
    guides: { bracketPairs: true, indentation: true },
    minimap: { enabled: false },
    smoothScrolling: true,
    cursorBlinking: 'smooth',
    cursorSmoothCaretAnimation: 'on',
    wrappingIndent: 'same',
    automaticLayout: true,
    tabSize: 2,
  }

/** Both themes are registered before the editor is created. */
export function registerThemes(monaco: typeof import('monaco-editor')): void {
  monaco.editor.defineTheme(THEME_NAME, THEME_DATA)
  monaco.editor.defineTheme('reflexion-light', {
    base: 'vs',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#ffffff',
      'editor.foreground': '#202123',
      'editor.lineHighlightBackground': '#f7f7f8',
      'editor.selectionBackground': '#dbeafe',
      'editorCursor.foreground': '#202123',
      'editorLineNumber.foreground': '#9396a1',
      'editorLineNumber.activeForeground': '#334155',
      'editorIndentGuide.background1': '#eceef2',
      'editorIndentGuide.activeBackground1': '#cbd5e1',
      'editorGutter.background': '#ffffff',
      'diffEditor.insertedTextBackground': '#16803c20',
      'diffEditor.removedTextBackground': '#c42b3220',
    },
  })
}
