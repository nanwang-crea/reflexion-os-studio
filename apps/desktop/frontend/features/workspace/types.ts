/** 右侧文件查看器中一个已打开的标签。 */
export interface OpenFileTab {
  path: string
  line?: number
  nonce?: number
  /** Stable across reopen, line navigation and rename. */
  openedAt?: number
  /** 仅显式重载时更新；行号跳转不得重建编辑器。 */
  reloadNonce?: number
  mode?: 'content' | 'diff'
  staged?: boolean
  oldPath?: string
  source?: 'git' | 'chat'
  before?: string
  after?: string
  /** chat 通道（内容快照直传）的二进制提示：true 时 diff 呈现二进制占位。 */
  binary?: boolean
  /** chat 通道的截断提示：true 时呈现"内容过长已截断"标记。 */
  truncated?: boolean
  /** diff 头部徽标文案覆盖（如历史对比），优先于按 source 推导的默认文案。 */
  label?: string
}

/** openDiff 选项：GitChanges / GitHistory / Chat 卡片共用的 diff 打开参数。 */
export interface DiffOpenOptions {
  staged?: boolean
  oldPath?: string
  source?: 'git' | 'chat'
  before?: string
  after?: string
  binary?: boolean
  truncated?: boolean
  label?: string
}

/** 打开右侧 diff 的回调签名（App → Sidebar → ProjectFiles → Git* 透传链统一）。 */
export type OpenDiffHandler = (path: string, options: DiffOpenOptions) => void

/** 标签标识由类型和完整路径组成，路径中的字符按原样保留。 */
export function tabIdOf(tab: Pick<OpenFileTab, 'mode' | 'path'>): string {
  return `${tab.mode ?? 'content'}:${tab.path}`
}

export function isSameFileTabInstance(
  current: OpenFileTab,
  expected: OpenFileTab,
): boolean {
  return expected.openedAt === undefined
    ? current === expected
    : current.openedAt === expected.openedAt &&
        current.reloadNonce === expected.reloadNonce
}

/** 每次编辑产生独立标记，用于确认某份草稿在异步操作期间是否变化。 */
export type DirtyDrafts = ReadonlyMap<string, object>
export type ReloadWorkspaceTabs = (discardedDrafts?: DirtyDrafts) => void

export type WorkspaceOpenRequest =
  | {
      nonce: number
      kind: 'file'
      projectId: string
      path: string
      line?: number
    }
  | { nonce: number; kind: 'asset'; assetId: string }
