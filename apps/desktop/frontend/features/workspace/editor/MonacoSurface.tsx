import { useTheme } from '../../../lib/theme/useTheme'
import { getResolvedTheme } from '../../../lib/theme'
/**
 * 无头 Monaco 单文件编辑内核：加载（行数上限内）、编辑、脏跟踪、保存。
 * 不含头部工具栏，由宿主提供界面——MonacoEditor（完整视图）与
 * MarkdownFilePreview（源码即编辑模式）共用。
 * 截断守卫：实际行数超过本次加载数（含 Rust 侧单次行数钳制）时强制
 * 只读，防止把截断内容写回覆盖全文。
 */
import {
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from 'react'
import Editor from '@monaco-editor/react'
import type { OnMount } from '@monaco-editor/react'
import type { editor as MonacoEditorType } from 'monaco-editor'
import type { RuntimeEvent } from '@reflexion-os-studio/runtime-client'
import {
  readFile,
  unwatchDir,
  watchDir,
  writeFile,
} from '../../../api/workspace'
import { transport } from '../../../lib/transport'
import { getLanguageForFile } from './language'
import './monaco-worker'
import { DEFAULT_EDITOR_OPTIONS, registerThemes } from './monaco'
import { EDITOR_CONFIG } from './types'
import { normalizeLineEndings, preserveLineEndings } from './file-format'
import { copyTextToClipboard } from '../../../lib/clipboard'
import { showToast } from '../../../components/Toast'
import { FileFitWidthContext } from '../FileDisplayLayout'

/** 上抛给宿主的编辑内核状态（仅变化时通知）。 */
export interface MonacoSurfaceState {
  loading: boolean
  error: string | null
  dirty: boolean
  saving: boolean
  /** 成功写入磁盘后递增，供宿主显示短暂保存反馈。 */
  saveVersion: number
  /** 文件在磁盘上已变化，当前草稿需要用户决定是否重新加载。 */
  externalChanged: boolean
  /** 干净缓冲区因磁盘变化自动重载后递增。 */
  externalReloadVersion: number
  /** 是否允许编辑（外部只读 / 大小超限 / 截断守卫命中时为 false）。 */
  canEdit: boolean
  editMode: boolean
}

export interface MonacoSurfaceHandle {
  save: () => Promise<boolean>
  dirtyDraft: () => object | null
  discardChanges: () => void
  reloadFromDisk: () => void
  setEditMode: (editMode: boolean) => void
  copyText: () => Promise<void>
}

export interface MonacoSurfaceProps {
  projectId: string
  path: string
  initialLine?: number
  initialLineNonce?: number
  focusRevealedLine?: boolean
  /** 外部强制只读（与大小/截断守卫取与）。 */
  readOnly?: boolean
  zoom?: number
  /** 编辑内核状态上抛（宿主据此渲染保存/切换按钮）。 */
  onStateChange?: (state: MonacoSurfaceState) => void
  /** 编辑内容变化（透传，宿主可忽略）。 */
  onContentChange?: (content: string) => void
  /** React 19 ref-as-prop：保存/切换/复制句柄。 */
  ref?: Ref<MonacoSurfaceHandle>
}

function sameState(a: MonacoSurfaceState, b: MonacoSurfaceState): boolean {
  return (
    a.loading === b.loading &&
    a.error === b.error &&
    a.dirty === b.dirty &&
    a.saving === b.saving &&
    a.saveVersion === b.saveVersion &&
    a.externalChanged === b.externalChanged &&
    a.externalReloadVersion === b.externalReloadVersion &&
    a.canEdit === b.canEdit &&
    a.editMode === b.editMode
  )
}

export function MonacoSurface(props: MonacoSurfaceProps): React.JSX.Element {
  const { resolved } = useTheme()
  const fitWidth = useContext(FileFitWidthContext)
  const {
    projectId,
    path,
    initialLine,
    initialLineNonce,
    focusRevealedLine,
    readOnly,
    zoom = 1,
    onStateChange,
    onContentChange,
  } = props
  const [content, setContent] = useState<string | null>(null)
  const [baseline, setBaseline] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [canEdit, setCanEdit] = useState(false)
  const [editMode, setEditMode] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveVersion, setSaveVersion] = useState(0)
  const [externalChanged, setExternalChanged] = useState(false)
  const [externalReloadVersion, setExternalReloadVersion] = useState(0)
  const [reloadRequest, setReloadRequest] = useState<{
    draft: object
    automatic: boolean
  } | null>(null)
  const editorRef = useRef<MonacoEditorType.IStandaloneCodeEditor | null>(null)
  const contentRef = useRef<string | null>(null)
  const baselineRef = useRef('')
  const draftRef = useRef<object>({})
  // 保留本次加载的格式基准，保存后撤销删除仍可恢复被删行的原始分隔符。
  const readTokenRef = useRef<string | undefined>(undefined)
  const formatSourceRef = useRef('')
  const stateRef = useRef<MonacoSurfaceState | null>(null)
  const savingRef = useRef(false)
  const ignoreChangesUntilRef = useRef(0)

  const dirty =
    content !== null &&
    normalizeLineEndings(content) !== normalizeLineEndings(baseline)
  const language = getLanguageForFile(path)
  const updateContent = useCallback((next: string) => {
    if (next !== contentRef.current) draftRef.current = {}
    contentRef.current = next
    setContent(next)
  }, [])
  const dirtyDraft = useCallback(() => {
    const content = contentRef.current
    return content !== null &&
      normalizeLineEndings(content) !==
        normalizeLineEndings(baselineRef.current)
      ? draftRef.current
      : null
  }, [])

  // 加载文件内容；重置编辑态（canEdit 按大小/截断守卫判定）。
  useEffect(() => {
    let disposed = false
    if (reloadRequest && reloadRequest.draft !== draftRef.current) {
      setExternalChanged(true)
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    setSaveVersion(0)
    setExternalChanged(false)
    void (async () => {
      try {
        const result = await readFile(projectId, path, {
          limit: EDITOR_CONFIG.READ_LINE_LIMIT,
        })
        if (disposed) return
        if (reloadRequest && reloadRequest.draft !== draftRef.current) {
          setExternalChanged(true)
          setLoading(false)
          return
        }
        const editable =
          readOnly !== true &&
          result.sizeBytes < EDITOR_CONFIG.EDIT_READ_ONLY_THRESHOLD &&
          result.readComplete
        setCanEdit(editable)
        setEditMode(editable)
        readTokenRef.current = result.readToken
        formatSourceRef.current = result.content
        updateContent(result.content)
        baselineRef.current = result.content
        setBaseline(result.content)
        setLoading(false)
        if (reloadRequest?.automatic)
          setExternalReloadVersion((version) => version + 1)
      } catch (err) {
        if (disposed) return
        setError(err instanceof Error ? err.message : String(err))
        if (reloadRequest) setExternalChanged(true)
        setLoading(false)
      }
    })()
    return () => {
      disposed = true
    }
  }, [projectId, path, readOnly, reloadRequest, updateContent])

  useEffect(() => {
    const directory = parentDirectory(path)
    let watchId: string | null = null
    let disposed = false
    let reloadTimer: ReturnType<typeof setTimeout> | null = null
    void watchDir(projectId, directory)
      .then((result) => {
        if (disposed) void unwatchDir(result.watchId).catch(() => {})
        else watchId = result.watchId
      })
      .catch(() => {})
    const unlisten = transport.onEvent((event: RuntimeEvent) => {
      if (
        event.type !== 'workspace.changed' ||
        event.projectId !== projectId ||
        event.path !== path ||
        savingRef.current ||
        Date.now() < ignoreChangesUntilRef.current
      ) {
        return
      }
      if (reloadTimer !== null) clearTimeout(reloadTimer)
      reloadTimer = setTimeout(() => {
        if (dirtyDraft() !== null || savingRef.current) setExternalChanged(true)
        else {
          setReloadRequest({ draft: draftRef.current, automatic: true })
        }
      }, 120)
    })
    return () => {
      disposed = true
      unlisten()
      if (reloadTimer !== null) clearTimeout(reloadTimer)
      if (watchId !== null) void unwatchDir(watchId).catch(() => {})
    }
  }, [dirtyDraft, path, projectId])

  // 首次异步挂载与同一行重复点击都使用最新定位请求，不重建编辑器。
  const pendingLineRef = useRef({ line: initialLine, focus: focusRevealedLine })
  const revealTargetLine = useCallback((): void => {
    const editor = editorRef.current
    const { line, focus } = pendingLineRef.current
    const node = editor?.getDomNode()
    if (
      !editor ||
      line === undefined ||
      !node ||
      node.offsetHeight === 0 ||
      node.offsetWidth === 0
    )
      return
    // 浏览器/协作面板切回时可能先更新行号、后显示编辑器；保留请求到布局就绪。
    pendingLineRef.current = { line: undefined, focus: undefined }
    // 从隐藏标签切回时先同步尺寸，再计算居中位置。
    editor.layout()
    editor.setPosition({ lineNumber: line, column: 1 })
    editor.revealLineInCenter(line)
    if (focus) editor.focus()
  }, [])
  useEffect(() => {
    pendingLineRef.current = { line: initialLine, focus: focusRevealedLine }
  }, [initialLine, initialLineNonce, focusRevealedLine])

  // Loading can delay a pending navigation, but it must not recreate a consumed one.
  useEffect(() => {
    if (!loading) revealTargetLine()
  }, [
    initialLine,
    initialLineNonce,
    focusRevealedLine,
    loading,
    revealTargetLine,
  ])

  // 状态上抛（去重，避免宿主随键击重渲染）。
  useEffect(() => {
    if (onStateChange === undefined) return
    const next: MonacoSurfaceState = {
      loading,
      error,
      dirty,
      saving,
      saveVersion,
      externalChanged,
      externalReloadVersion,
      canEdit,
      editMode,
    }
    const prev = stateRef.current
    if (prev !== null && sameState(prev, next)) return
    stateRef.current = next
    onStateChange(next)
  }, [
    loading,
    error,
    dirty,
    saving,
    saveVersion,
    externalChanged,
    externalReloadVersion,
    canEdit,
    editMode,
    onStateChange,
  ])

  const handleChange = useCallback(
    (value: string | undefined) => {
      if (value === undefined) return
      // Monaco 默认 getValue() 不带 BOM；原文件含 BOM 时也应保留。
      const originalBom = baselineRef.current.startsWith('\uFEFF')
      const next =
        originalBom && !value.startsWith('\uFEFF') ? `\uFEFF${value}` : value
      updateContent(next)
      onContentChange?.(next)
    },
    [onContentChange, updateContent],
  )

  const handleSave = useCallback(async (): Promise<boolean> => {
    const content = contentRef.current
    const baseline = baselineRef.current
    if (content === null || savingRef.current || !canEdit) return false
    // 内容未变化视为保存成功：Cmd+S 不触发对磁盘的无意义写入。
    if (normalizeLineEndings(content) === normalizeLineEndings(baseline))
      return true
    setSaving(true)
    savingRef.current = true
    setError(null)
    ignoreChangesUntilRef.current = Date.now() + 800
    try {
      const savedContent = preserveLineEndings(
        formatSourceRef.current,
        content,
        baseline,
      )
      if (readTokenRef.current === undefined)
        throw new Error('读取快照不可用，请重新加载后保存。')
      const result = await writeFile(
        projectId,
        path,
        savedContent,
        readTokenRef.current,
      )
      readTokenRef.current = result.readToken
      baselineRef.current = savedContent
      setBaseline(savedContent)
      setSaveVersion((version) => version + 1)
      setExternalChanged(false)
      // 关闭、外部打开和切换守卫只在当前内容全部落盘时继续。
      if (dirtyDraft() !== null) {
        setError('本次写入已完成，保存期间有新的修改，请再次保存。')
        return false
      }
      return true
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setError(message)
      if (isRevisionConflict(message)) setExternalChanged(true)
      return false
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }, [canEdit, dirtyDraft, projectId, path])

  const handleSaveRef = useRef(handleSave)
  handleSaveRef.current = handleSave

  const handleEditorMount: OnMount = useCallback(
    (editor, monaco) => {
      editorRef.current = editor
      editor.onDidLayoutChange(revealTargetLine)
      revealTargetLine()
      registerThemes(monaco)
      monaco.editor.setTheme(`reflexion-${getResolvedTheme()}`)
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
        void handleSaveRef.current()
      })
    },
    [revealTargetLine],
  )

  const handleCopy = useCallback(async (): Promise<void> => {
    if (content === null) return
    const ok = await copyTextToClipboard(content)
    showToast(
      ok ? '已复制全文到剪贴板' : '复制失败，请重试',
      ok ? 'success' : 'error',
    )
  }, [content])

  useImperativeHandle(
    props.ref,
    () => ({
      save: handleSave,
      dirtyDraft,
      discardChanges: (): void => {
        const baseline = baselineRef.current
        updateContent(baseline)
        onContentChange?.(baseline)
      },
      reloadFromDisk: (): void => {
        setReloadRequest({ draft: draftRef.current, automatic: false })
      },
      setEditMode: (next: boolean): void => {
        if (canEdit) setEditMode(next)
      },
      copyText: handleCopy,
    }),
    [
      handleSave,
      handleCopy,
      canEdit,
      dirtyDraft,
      updateContent,
      onContentChange,
    ],
  )

  return (
    <div className="monaco-body">
      {!loading && error !== null && content !== null && (
        <div className="content-hint" role="status">
          {error}
        </div>
      )}
      {loading ? (
        <div className="content-hint">加载中…</div>
      ) : error !== null && content === null ? (
        <div className="content-hint">{error}</div>
      ) : (
        <Editor
          language={language}
          value={content ?? ''}
          theme={`reflexion-${resolved}`}
          beforeMount={registerThemes}
          options={{
            ...DEFAULT_EDITOR_OPTIONS,
            wordWrap: fitWidth ? 'on' : 'off',
            fontSize: Math.round(
              (DEFAULT_EDITOR_OPTIONS.fontSize ?? 13) * zoom,
            ),
            lineHeight: Math.round(
              (DEFAULT_EDITOR_OPTIONS.lineHeight ?? 22) * zoom,
            ),
            readOnly: !editMode,
            domReadOnly: !editMode,
          }}
          onMount={handleEditorMount}
          onChange={handleChange}
          className="monaco-editor-instance"
        />
      )}
    </div>
  )
}

function parentDirectory(path: string): string {
  const index = path.lastIndexOf('/')
  return index < 0 ? '.' : path.slice(0, index) || '.'
}

function isRevisionConflict(message: string): boolean {
  const normalized = message.toLowerCase()
  return (
    normalized.includes('stale_revision') ||
    normalized.includes('revision conflict') ||
    normalized.includes('file changed since last read')
  )
}
