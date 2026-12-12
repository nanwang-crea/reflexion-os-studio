import type { WorkspaceTabGuard } from '../../../hooks/workspace/useWorkspaceTabGuard'
import { GitInstallNotice } from './GitInstallNotice'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { GitChangeEntry } from '@reflexion-os-studio/runtime-client'
import {
  gitBranchCreate,
  gitBranches,
  gitBranchSwitch,
  gitCommit,
  gitPull,
  gitPush,
  gitRemoteAdd,
  gitRemotes,
  gitRemoteRemove,
  gitStage,
  gitUnstage,
  type GitRemote,
} from '../../../api/workspace'
import { classifyGitError, isGitUnavailable } from '../../../lib/git-errors'
import { BranchPicker } from './BranchPicker'
import { GitChangeList } from './GitChangeList'
import { GitCommitBox } from './GitCommitBox'
import type {
  DirtyDrafts,
  ReloadWorkspaceTabs,
  OpenDiffHandler,
} from '../types'
import type { WorkspaceGitStatus } from '../../../hooks/workspace/useWorkspaceGitStatus'
import { GitSourceTabs } from './GitSourceTabs'
import { useAgentChanges } from './useAgentChanges'

type GitAction = 'commit' | 'push' | 'pull' | 'stage' | 'unstage' | 'branch'
type Busy = GitAction | 'refresh'

interface GitChangesProps {
  projectId: string
  activeSessionId: string | null
  systemReady: boolean
  /** 点击变更文件时直接交给右侧只读文件查看器。 */
  onOpenFile: (path: string) => void
  onOpenDiff?: OpenDiffHandler
  /** 切分支/pull 前的脏 buffer 守卫（返回 false 中止）；必选注入，缺省不得放行。 */
  guardDirtyBuffersThen: WorkspaceTabGuard['guardDirtyBuffersThen']
  /** checkout/pull 成功后强制重载全部文本标签；缺省跳过（Rust 侧凭陈旧 revision 拒绝覆盖，fail-safe）。 */
  reloadAllTextTabs?: ReloadWorkspaceTabs
  /** Git 面板每次完成刷新后的回调：文件树 git 徽章随变更联动刷新。 */
  onAfterMutation?: () => void
  /** 由父级 workspace 事件 Hook 维护的共享状态快照，避免重复订阅事件。 */
  statusSnapshot: WorkspaceGitStatus | null
  loadGitStatus: () => Promise<WorkspaceGitStatus>
}

const BUSY_LABELS: Record<Busy, string> = {
  commit: '提交中',
  push: '推送中',
  pull: '拉取中',
  stage: '暂存中',
  unstage: '取消暂存中',
  branch: '分支操作中',
  refresh: '刷新中',
}

/** Git SCM 面板：分支芯片 + 提交框 + 暂存区分组列表（VS Code 布局）。 */
export function GitChanges(props: GitChangesProps): React.JSX.Element {
  const { loadGitStatus } = props
  const [repo, setRepo] = useState<boolean | null>(null)
  const [entries, setEntries] = useState<GitChangeEntry[]>([])
  const [truncated, setTruncated] = useState(false)
  const [branch, setBranch] = useState<string | null>(null)
  const [ahead, setAhead] = useState<number | null>(null)
  const [behind, setBehind] = useState<number | null>(null)
  const [branches, setBranches] = useState<string[]>([])
  const [remoteBranches, setRemoteBranches] = useState<string[]>([])
  const [remotes, setRemotes] = useState<GitRemote[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<Busy | null>(null)
  const [message, setMessage] = useState('')
  const [source, setSource] = useState<'workspace' | 'agent'>('workspace')
  const agentChangesState = useAgentChanges(
    props.projectId,
    props.activeSessionId,
    entries,
  )
  // latest-ref：onAfterMutation 多为行内箭头（每次渲染新身份），不进任何依赖数组。
  const onAfterMutationRef = useRef(props.onAfterMutation)
  useEffect(() => {
    onAfterMutationRef.current = props.onAfterMutation
  }, [props.onAfterMutation])

  // 外部文件变化由父级 useWorkspaceGitStatus 统一防抖刷新；面板只投影快照，
  // 不再为同一项目建立第二个 workspace.changed 订阅。
  useEffect(() => {
    const snapshot = props.statusSnapshot
    if (snapshot === null || busy !== null) return
    setRepo(snapshot.repo)
    setEntries(snapshot.entries)
    setTruncated(snapshot.truncated)
    setBranch(snapshot.branch)
    setAhead(snapshot.ahead)
    setBehind(snapshot.behind)
  }, [props.statusSnapshot, busy])

  const loadStatus = useCallback(
    async (includeRefs = true): Promise<void> => {
      const [status, branchList, remoteList] = await Promise.all([
        loadGitStatus(),
        (includeRefs
          ? gitBranches(props.projectId)
          : Promise.resolve(null)
        ).catch(() => ({
          repo: false,
          current: null,
          branches: [] as string[],
          remoteBranches: [] as string[],
        })),
        (includeRefs
          ? gitRemotes(props.projectId)
          : Promise.resolve(null)
        ).catch(() => ({
          repo: false,
          remotes: [] as GitRemote[],
        })),
      ])
      setRepo(status.repo)
      setEntries(status.entries)
      setTruncated(status.truncated)
      setBranch(status.branch)
      setAhead(status.ahead)
      setBehind(status.behind)
      if (branchList !== null) {
        setBranches(branchList.branches)
        setRemoteBranches(branchList.remoteBranches)
      }
      if (remoteList !== null) setRemotes(remoteList.remotes)
    },
    [loadGitStatus, props.projectId],
  )

  // 远端增删只动本地 config/refs：branches（remote remove 会删 refs/remotes/*）+
  // remotes 轻量重载即可；工作树与 status 不变，不走全量 refresh、不联动徽章。
  const refreshRefs = useCallback(async (): Promise<void> => {
    const [branchList, remoteList] = await Promise.all([
      gitBranches(props.projectId).catch(() => null),
      gitRemotes(props.projectId).catch(() => null),
    ])
    if (branchList !== null) {
      setBranches(branchList.branches)
      setRemoteBranches(branchList.remoteBranches)
    }
    if (remoteList !== null) setRemotes(remoteList.remotes)
  }, [props.projectId])

  const refresh = useCallback(
    async (
      options: { preserveError?: boolean; includeRefs?: boolean } = {},
    ): Promise<void> => {
      if (!props.systemReady) return
      setLoading(true)
      if (!options.preserveError) setError(null)
      try {
        await loadStatus(options.includeRefs ?? true)
      } catch (error_) {
        const message =
          error_ instanceof Error ? error_.message : String(error_)
        setError((previous) =>
          options.preserveError ? (previous ?? message) : message,
        )
      } finally {
        setLoading(false)
        // 每次完成刷新（含失败）都通知宿主联动文件树徽章；身份经 latest-ref 读取。
        onAfterMutationRef.current?.()
      }
    },
    [props.systemReady, loadStatus],
  )

  useEffect(() => {
    setRepo(null)
    setEntries([])
    setBranch(null)
    setAhead(null)
    setBehind(null)
    setBranches([])
    setRemoteBranches([])
    setRemotes([])
    setLoading(true)
    setError(null)
    void refresh()
  }, [props.projectId, props.systemReady, refresh])

  const { guardDirtyBuffersThen, reloadAllTextTabs } = props

  const runAction = useCallback(
    async (
      kind: Busy,
      action: () => Promise<unknown>,
      options: { guard?: boolean; reloadTabs?: boolean } = {},
    ): Promise<boolean> => {
      setBusy(kind)
      setError(null)
      let attempted = false
      try {
        let discardedDrafts: DirtyDrafts | undefined
        if (options.guard) {
          const proceed = await guardDirtyBuffersThen({
            onDiscard: (drafts) => {
              discardedDrafts = drafts
            },
          })
          if (!proceed) return false
        }
        attempted = true
        await action()
        if (options.reloadTabs) reloadAllTextTabs?.(discardedDrafts)
        return true
      } catch (error_) {
        setError(error_ instanceof Error ? error_.message : String(error_))
        return false
      } finally {
        // 复合动作（如提交并推送）部分失败时状态已变：成败都要重载
        // 状态，保留操作错误；暂存不触发网络或引用刷新。
        if (attempted) {
          setBusy('refresh')
          await refresh({
            preserveError: true,
            includeRefs: kind !== 'stage' && kind !== 'unstage',
          })
        }
        setBusy(null)
      }
    },
    [guardDirtyBuffersThen, reloadAllTextTabs, refresh],
  )

  const canCommit =
    message.trim() !== '' && entries.some((entry) => entry.staged)

  const runPaths = (kind: GitAction, paths: string[]): void => {
    if (paths.length === 0) return
    void runAction(kind, () =>
      kind === 'stage'
        ? gitStage(props.projectId, paths)
        : gitUnstage(props.projectId, paths),
    )
  }

  const runCommit = (andPush: boolean): void => {
    if (!canCommit) return
    void runAction('commit', async () => {
      await gitCommit(props.projectId, message.trim())
      setMessage('')
      if (andPush) await gitPush(props.projectId)
    })
  }

  const runActionWith =
    (
      kind: Busy,
      action: () => Promise<unknown>,
      options?: { guard?: boolean; reloadTabs?: boolean },
    ) =>
    () => {
      void runAction(kind, action, options)
    }

  const switchBranch = (name: string): void => {
    if (name === branch) return
    void runAction('branch', () => gitBranchSwitch(props.projectId, name), {
      guard: true,
      reloadTabs: true,
    })
  }

  const createBranch = (
    name: string,
    checkout: boolean,
    startRef?: string,
  ): void => {
    void runAction(
      'branch',
      () => gitBranchCreate(props.projectId, name, checkout, startRef),
      { guard: checkout, reloadTabs: checkout },
    )
  }

  // 远端增删走轻量路径（refreshRefs）：不触碰工作树，故跳过脏 buffer 守卫、
  // 标签重载、onAfterMutation 联动与静默 fetch；成败回传供 picker 清表单。
  const runRemote = useCallback(
    async (action: () => Promise<unknown>): Promise<boolean> => {
      setBusy('branch')
      setError(null)
      try {
        await action()
        await refreshRefs()
        return true
      } catch (error_) {
        setError(error_ instanceof Error ? error_.message : String(error_))
        return false
      } finally {
        setBusy(null)
      }
    },
    [refreshRefs],
  )

  const addRemote = (name: string, url: string): Promise<boolean> =>
    runRemote(() => gitRemoteAdd(props.projectId, name, url))

  const removeRemote = (name: string): Promise<boolean> =>
    runRemote(() => gitRemoteRemove(props.projectId, name))

  const openEntry = (entry: GitChangeEntry): void => {
    if (props.onOpenDiff !== undefined) {
      props.onOpenDiff(entry.path, {
        staged: entry.staged,
        oldPath: entry.oldPath,
      })
      return
    }
    props.onOpenFile(entry.path)
  }

  // runAction 成败都会刷新本地状态；纯刷新动作以空 action 表达。
  const busyRefresh = runActionWith('refresh', async () => {})

  const retryButton = (
    <button className="ghost" onClick={busyRefresh}>
      重试
    </button>
  )

  // 已知 git 报错给中文引导主行 + 原文小字详情；未识别时原样展示。
  const errorBanner = (text: string): React.JSX.Element => {
    if (isGitUnavailable(text))
      return <GitInstallNotice onRetry={() => void refresh()} />
    const friendly = classifyGitError(text)
    return (
      <div className="git-hint git-hint-error">
        <strong>{friendly ?? text}</strong>
        {friendly !== null && <div className="git-error-detail">{text}</div>}
        {retryButton}
      </div>
    )
  }

  if (!props.systemReady) {
    return (
      <div className="git-hint">工具 Runtime 不可用，Git 变更暂不可用。</div>
    )
  }
  if (loading && repo === null) {
    return <div className="git-hint">加载中…</div>
  }
  if (repo === null && error !== null) {
    return errorBanner(error)
  }
  if (repo === false) {
    return (
      <div className="git-hint">当前工作区不是 Git 仓库（未找到 .git）。</div>
    )
  }

  return (
    <div className="git-changes">
      <GitSourceTabs
        source={source}
        workspaceCount={entries.length}
        agentCount={agentChangesState.entries.length}
        agentAvailable={props.activeSessionId !== null}
        onChange={setSource}
      />
      {source === 'agent' && (
        <div className="git-task-scope-note" role="note">
          当前任务视图仅筛选文件变更；暂存操作按文件生效。提交仍会提交整个 Git
          暂存区，包含其他已暂存文件。
        </div>
      )}
      {source === 'agent' ? (
        <GitChangeList
          entries={agentChangesState.entries}
          truncated={false}
          busy={false}
          busyLabel={null}
          emptyLabel="当前任务还没有记录文件变更。"
          onOpen={openEntry}
          onStagePaths={(paths) => runPaths('stage', paths)}
          onUnstagePaths={(paths) => runPaths('unstage', paths)}
          onRefresh={() => {
            void agentChangesState.refresh().catch(() => {})
          }}
        />
      ) : (
        <>
          <div className="git-changes-head" data-tauri-drag-region="deep">
            <BranchPicker
              branch={branch}
              ahead={ahead}
              behind={behind}
              branches={branches}
              remoteBranches={remoteBranches}
              remotes={remotes}
              busy={busy !== null}
              onSwitch={switchBranch}
              onCreate={createBranch}
              onRemoteAdd={addRemote}
              onRemoteRemove={removeRemote}
              onRefresh={() => void refresh()}
            />
            <div className="git-head-actions">
              <button
                className="ghost"
                disabled={busy !== null}
                title="拉取并合并远端更新"
                onClick={runActionWith('pull', () => gitPull(props.projectId), {
                  guard: true,
                  reloadTabs: true,
                })}
              >
                ↓ 更新
              </button>
              <button
                className="ghost"
                disabled={busy !== null}
                title="推送本地提交到远端"
                onClick={runActionWith('push', () => gitPush(props.projectId))}
              >
                ↑ 推送
              </button>
            </div>
          </div>
          <GitCommitBox
            message={message}
            canCommit={canCommit}
            busy={busy !== null}
            onMessage={setMessage}
            onCommit={runCommit}
          />
          {error !== null && errorBanner(error)}
          <GitChangeList
            entries={entries}
            truncated={truncated}
            busy={busy !== null}
            busyLabel={busy === null ? null : BUSY_LABELS[busy]}
            onOpen={openEntry}
            onStagePaths={(paths) => runPaths('stage', paths)}
            onUnstagePaths={(paths) => runPaths('unstage', paths)}
            onRefresh={busyRefresh}
          />
        </>
      )}
    </div>
  )
}
