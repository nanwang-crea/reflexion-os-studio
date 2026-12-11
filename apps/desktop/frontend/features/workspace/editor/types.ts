import type { MonacoSurfaceHandle } from './MonacoSurface'
import type { ConfirmDialogState } from '../../../components/ConfirmDialog'

/** 编辑内核脏状态上抛（仅脏/净切换时触发）。 */
export interface MonacoEditorProps {
  actionTarget: HTMLDivElement | null
  tableView?: {
    showingPreview: boolean
    setShowingPreview: (preview: boolean) => void
  }
  projectId: string
  path: string
  initialLine?: number
  initialLineNonce?: number
  readOnly?: boolean
  onContentChange?: (content: string) => void
  onDirtyChange?: (path: string, dirty: boolean) => void
  confirm?: (state: ConfirmDialogState) => Promise<boolean>
  /** 注册 surface 句柄 getter（null 注销）；getter 调用时才解引用，规避闭包陈旧。 */
  registerSurface?: (
    path: string,
    getter: (() => MonacoSurfaceHandle | null) | null,
  ) => void
}

/** Monaco DiffEditor Props。 */
export interface MonacoDiffEditorProps {
  projectId: string
  path: string
  oldPath?: string
  staged?: boolean
  source?: 'git' | 'chat'
  before?: string
  after?: string
  /** chat 通道（before/after 直传）的二进制提示：true 时呈现二进制占位。 */
  binary?: boolean
  /** chat 通道的截断提示：true 时呈现截断标记。 */
  truncated?: boolean
  /** 头部徽标文案覆盖（如历史对比），优先于按 source/staged 推导的默认文案。 */
  label?: string
  onClose: () => void
}

/** 编辑器配置常量。 */
export const EDITOR_CONFIG = {
  READ_LINE_LIMIT: 10_000, // Matches the Rust file.read line limit.
  /** 超过此大小进入只读模式（字节）。 */
  EDIT_READ_ONLY_THRESHOLD: 500 * 1024, // 500KB — matches Rust file.read limit
} as const
