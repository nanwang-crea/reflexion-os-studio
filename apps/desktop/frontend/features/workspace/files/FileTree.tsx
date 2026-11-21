import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type { WorkspaceEntry } from '@reflexion-os-studio/runtime-client'
import type { RuntimeEvent } from '@reflexion-os-studio/runtime-client'
import { listDir, unwatchDir, watchDir } from '../../../api/workspace'
import { transport } from '../../../lib/transport'
import {
  ChevronIcon,
  FileIcon,
  FolderIcon,
  RefreshIcon,
} from '../../../ui/icons'

interface FileTreeProps {
  projectId: string
  /** Rust 不可用时降级为错误提示（索引仍可用）。 */
  systemReady: boolean
  activePath: string | null
  /** 各文件的 Git 状态（workspace 相对路径 → 状态）；缺省不显示标记。 */
  gitStatus?: ReadonlyMap<string, string>
  onOpenFile: (path: string, line?: number) => void
  /** 外部刷新（换项目/手动刷新）时重新加载根目录。 */
  onRefresh: () => void
  refreshEpoch?: number
}

type DirState = 'idle' | 'loading' | 'loaded' | 'error'

interface DirPage {
  nextOffset: number | null
  truncated: boolean
}

const EMPTY_STATUS: ReadonlyMap<string, string> = new Map()

/**
 * 按需加载的目录树（非递归、惰性展开）：目录条目在展开时才调 file.list，
 * 避免大工作区一次性把整个树拉下来。目录在前、文件在后，各自按名排序。
 */
export function FileTree(props: FileTreeProps): React.JSX.Element {
  const [entries, setEntries] = useState<Map<string, WorkspaceEntry[]>>(
    new Map(),
  )
  const [dirState, setDirState] = useState<Map<string, DirState>>(new Map())
  const [pages, setPages] = useState<Map<string, DirPage>>(new Map())
  const [loadingMore, setLoadingMore] = useState<Map<string, boolean>>(
    new Map(),
  )
  const [expanded, setExpanded] = useState<Set<string>>(new Set(['.']))
  const [rootError, setRootError] = useState<string | null>(null)
  const inFlight = useRef(new Set<string>())
  const watchGeneration = useRef(0)
  const watchesRef = useRef(new Map<string, string>())
  const pendingWatchesRef = useRef(new Set<string>())
  const refreshTimersRef = useRef(
    new Map<string, ReturnType<typeof setTimeout>>(),
  )
  // 项目代次：切项目/刷新时自增，旧的异步响应据此丢弃，避免污染新项目。
  const generationRef = useRef({ value: 0 })
  const treeRef = useRef<HTMLUListElement>(null)
  const revealedPath = useRef<string | null>(null)
  const clickedDirectory = useRef<HTMLButtonElement | null>(null)
  const directoryAnchor = useRef<{
    row: HTMLButtonElement
    top: number
    scrollTop: number
  } | null>(null)
  const activeRowRef = useRef<HTMLButtonElement | null>(null)
  const expandedRef = useRef(expanded)
  const entriesRef = useRef(entries)

  useLayoutEffect(() => {
    expandedRef.current = expanded
    entriesRef.current = entries
  }, [expanded, entries])

  useEffect(() => {
    const generation = generationRef.current
    generation.value++
    inFlight.current.clear()
    setLoadingMore(new Map())
    // 已展开目录保留旧内容直到刷新完成，折叠目录下次展开时重新读取。
    const open = expandedRef.current
    setEntries((map) => keepExpanded(map, open))
    setDirState((map) => keepExpanded(map, open))
    setPages((map) => keepExpanded(map, open))
    return () => {
      generation.value++
    }
  }, [props.projectId, props.systemReady, props.refreshEpoch])

  const loadOnce = useCallback(
    async (path: string): Promise<void> => {
      const generation = generationRef.current.value
      if (!props.systemReady || inFlight.current.has(path)) return
      inFlight.current.add(path)
      if (path === '.') setRootError(null)
      setDirState((state) => new Map(state).set(path, 'loading'))
      try {
        const result = await listDir(props.projectId, path)
        if (generation !== generationRef.current.value) return
        const tree = treeRef.current
        const row = clickedDirectory.current
        if (tree && row?.dataset.directory === path && tree.contains(row)) {
          const bounds = tree.getBoundingClientRect()
          const rowBounds = row.getBoundingClientRect()
          if (rowBounds.bottom > bounds.top && rowBounds.top < bounds.bottom) {
            directoryAnchor.current = {
              row,
              top: rowBounds.top,
              scrollTop: tree.scrollTop,
            }
          }
        }
        setEntries((map) => new Map(map).set(path, result.entries))
        setPages((map) =>
          new Map(map).set(path, {
            nextOffset: result.nextOffset ?? null,
            truncated: result.truncated,
          }),
        )
        setLoadingMore((map) => new Map(map).set(path, false))
        setDirState((state) => new Map(state).set(path, 'loaded'))
      } catch (error) {
        if (generation !== generationRef.current.value) return
        if (path === '.') {
          setRootError(error instanceof Error ? error.message : String(error))
        }
        setDirState((state) => new Map(state).set(path, 'error'))
      } finally {
        if (generation === generationRef.current.value)
          inFlight.current.delete(path)
      }
    },
    [props.projectId, props.systemReady],
  )

  useEffect(() => {
    for (const path of expandedRef.current) void loadOnce(path)
  }, [loadOnce, props.refreshEpoch])

  useEffect(() => {
    if (!props.systemReady) return
    const watches = watchesRef.current
    const pending = pendingWatchesRef.current
    for (const path of expanded) {
      if (watches.has(path) || pending.has(path)) continue
      const generation = watchGeneration.current
      pending.add(path)
      void watchDir(props.projectId, path)
        .then(({ watchId }) => {
          if (generation === watchGeneration.current) pending.delete(path)
          if (
            generation !== watchGeneration.current ||
            !expandedRef.current.has(path)
          ) {
            void unwatchDir(watchId).catch(() => {})
            return
          }
          watches.set(path, watchId)
        })
        .catch(() => {
          if (generation === watchGeneration.current) pending.delete(path)
        })
    }
    for (const [path, watchId] of watches) {
      if (expanded.has(path)) continue
      watches.delete(path)
      void unwatchDir(watchId).catch(() => {})
    }
  }, [expanded, props.projectId, props.systemReady])

  const changeHandler = useRef({ loadOnce, projectId: props.projectId })
  useLayoutEffect(() => {
    changeHandler.current = { loadOnce, projectId: props.projectId }
  }, [loadOnce, props.projectId])

  useEffect(() => {
    return transport.onEvent((event: RuntimeEvent) => {
      if (
        event.type !== 'workspace.changed' ||
        event.projectId !== changeHandler.current.projectId
      ) {
        return
      }
      const directory = parentDirectory(event.path)
      if (!expandedRef.current.has(directory)) return
      const current = refreshTimersRef.current.get(directory)
      if (current !== undefined) clearTimeout(current)
      refreshTimersRef.current.set(
        directory,
        setTimeout(() => {
          refreshTimersRef.current.delete(directory)
          if (expandedRef.current.has(directory)) {
            void changeHandler.current.loadOnce(directory)
          }
        }, 120),
      )
    })
  }, [])

  useEffect(
    () => () => {
      watchGeneration.current++
      for (const watchId of watchesRef.current.values()) {
        void unwatchDir(watchId).catch(() => {})
      }
      watchesRef.current.clear()
      pendingWatchesRef.current.clear()
      for (const timer of refreshTimersRef.current.values()) clearTimeout(timer)
      refreshTimersRef.current.clear()
    },
    [props.projectId, props.systemReady],
  )

  const loadMore = useCallback(
    async (path: string, offset: number): Promise<void> => {
      const generation = generationRef.current.value
      if (!props.systemReady || inFlight.current.has(path)) return
      inFlight.current.add(path)
      setLoadingMore((map) => new Map(map).set(path, true))
      try {
        const result = await listDir(props.projectId, path, offset)
        if (generation !== generationRef.current.value) return
        setEntries((map) => {
          const current = map.get(path) ?? []
          return new Map(map).set(path, mergeUnique(current, result.entries))
        })
        setPages((map) =>
          new Map(map).set(path, {
            nextOffset: result.nextOffset ?? null,
            truncated: result.truncated,
          }),
        )
        setDirState((state) => new Map(state).set(path, 'loaded'))
      } catch {
        if (generation !== generationRef.current.value) return
        setDirState((state) => new Map(state).set(path, 'error'))
      } finally {
        if (generation === generationRef.current.value) {
          inFlight.current.delete(path)
          setLoadingMore((map) => new Map(map).set(path, false))
        }
      }
    },
    [props.projectId, props.systemReady],
  )

  const toggle = useCallback(
    (path: string): void => {
      setExpanded((current) => {
        const next = new Set(current)
        if (next.has(path)) next.delete(path)
        else next.add(path)
        return next
      })
      if (!entries.has(path) && !inFlight.current.has(path)) {
        void loadOnce(path)
      }
    },
    [entries, loadOnce],
  )

  // 从搜索、Git 或标签切换打开文件时，展开其全部父目录并加载缺失层级。
  useEffect(() => {
    if (props.activePath === null || !props.systemReady) return
    const parents = parentDirectories(props.activePath)
    setExpanded((current) => {
      if (parents.every((path) => current.has(path))) return current
      const next = new Set(current)
      for (const path of parents) next.add(path)
      return next
    })
    for (const path of parents) {
      if (!entriesRef.current.has(path)) void loadOnce(path)
    }
  }, [loadOnce, props.activePath, props.systemReady])

  useLayoutEffect(() => {
    revealedPath.current = null
  }, [props.activePath])

  useLayoutEffect(() => {
    const tree = treeRef.current
    const anchor = directoryAnchor.current
    directoryAnchor.current = null
    if (
      tree &&
      anchor &&
      tree.scrollTop === anchor.scrollTop &&
      tree.contains(anchor.row)
    ) {
      tree.scrollTop += anchor.row.getBoundingClientRect().top - anchor.top
    }
    const row = activeRowRef.current
    if (!tree || !row || revealedPath.current === props.activePath) return
    revealedPath.current = props.activePath
    const bounds = tree.getBoundingClientRect()
    const rowBounds = row.getBoundingClientRect()
    if (rowBounds.top < bounds.top) tree.scrollTop += rowBounds.top - bounds.top
    else if (rowBounds.bottom > bounds.bottom) {
      tree.scrollTop += rowBounds.bottom - bounds.bottom
    }
  })

  const renderDir = (path: string, depth: number): React.JSX.Element => {
    const dirEntries = entries.get(path) ?? []
    const state = dirState.get(path) ?? 'idle'
    const page = pages.get(path)
    const isLoadingMore = loadingMore.get(path) === true
    const isExpanded = expanded.has(path)
    const gitStatus = props.gitStatus ?? EMPTY_STATUS
    return (
      <li key={path}>
        <button
          type="button"
          className={`tree-row tree-dir${isExpanded ? ' open' : ''}`}
          style={{ paddingLeft: `${12 + depth * 16}px` }}
          data-directory={path}
          aria-expanded={isExpanded}
          title={path === '.' ? '工作区根目录' : path}
          onClick={(event) => {
            clickedDirectory.current = event.currentTarget
            toggle(path)
          }}
        >
          <span className={`tree-chevron${isExpanded ? ' open' : ''}`}>
            <ChevronIcon />
          </span>
          <FolderIcon />
          <span className="tree-name">
            {path === '.' ? '工作区根目录' : basename(path)}
          </span>
        </button>
        {isExpanded && (
          <ul
            className="tree-children"
            style={{ backgroundPositionX: `${19 + depth * 16}px` }}
          >
            {state === 'loading' && !hasAnyEntries(dirEntries) && (
              <li className="tree-hint">加载中…</li>
            )}
            {state === 'loaded' &&
              !page?.truncated &&
              dirEntries.length === 0 && (
                <li className="tree-hint">目录为空。</li>
              )}
            {state === 'error' && (
              <li className="tree-hint tree-hint-error">
                加载失败，点上方刷新重试
              </li>
            )}
            {dirEntries
              .slice()
              .sort(compareEntries)
              .map((entry) =>
                entry.kind === 'dir' ? (
                  renderDir(entry.path, depth + 1)
                ) : (
                  <li key={entry.path}>
                    <button
                      ref={
                        props.activePath === entry.path
                          ? activeRowRef
                          : undefined
                      }
                      type="button"
                      className={`tree-row tree-file${
                        props.activePath === entry.path ? ' active' : ''
                      }`}
                      style={{ paddingLeft: `${12 + (depth + 1) * 16}px` }}
                      onClick={() => props.onOpenFile(entry.path)}
                      title={entry.path}
                      data-file={entry.path}
                      aria-current={
                        props.activePath === entry.path ? 'page' : undefined
                      }
                    >
                      <span className="tree-file-icon">
                        <FileIcon />
                      </span>
                      {gitStatus.has(entry.path) && (
                        <span
                          className={`git-dot git-dot-${gitStatus.get(entry.path)}`}
                          title={`Git 状态：${gitStatus.get(entry.path)}`}
                          aria-hidden="true"
                        />
                      )}
                      <span className="tree-name">{basename(entry.path)}</span>
                    </button>
                  </li>
                ),
              )}
            {page?.nextOffset != null && (
              <li className="tree-more-row">
                <button
                  type="button"
                  className="ghost"
                  disabled={isLoadingMore}
                  onClick={() => {
                    if (page.nextOffset != null) {
                      void loadMore(path, page.nextOffset)
                    }
                  }}
                >
                  {isLoadingMore ? '加载中…' : '加载更多'}
                </button>
              </li>
            )}
            {page?.truncated && page.nextOffset == null && (
              <li className="tree-hint tree-hint-error">
                目录结果不完整，部分条目无法读取或已达到上限
              </li>
            )}
          </ul>
        )}
      </li>
    )
  }

  return (
    <div className="file-tree">
      <div className="file-tree-bar">
        <span>文件</span>
        <button className="ghost" title="刷新文件树" onClick={props.onRefresh}>
          <RefreshIcon />
        </button>
      </div>
      {!props.systemReady && (
        <div className="tree-hint tree-hint-error">
          系统文件服务尚未就绪，暂时无法加载目录。
        </div>
      )}
      {rootError && (
        <div className="tree-hint tree-hint-error">{rootError}</div>
      )}
      <ul className="tree-root" ref={treeRef}>
        {renderDir('.', 0)}
      </ul>
    </div>
  )
}

function keepExpanded<T>(
  map: Map<string, T>,
  expanded: ReadonlySet<string>,
): Map<string, T> {
  return new Map([...map].filter(([path]) => expanded.has(path)))
}

function basename(path: string): string {
  return path.split('/').pop() ?? path
}

function parentDirectory(path: string): string {
  const index = path.lastIndexOf('/')
  return index < 0 ? '.' : path.slice(0, index) || '.'
}

function parentDirectories(path: string): string[] {
  const parts = path.split('/').filter(Boolean)
  parts.pop()
  const parents = ['.']
  let current = ''
  for (const part of parts) {
    current = current === '' ? part : `${current}/${part}`
    parents.push(current)
  }
  return parents
}

function hasAnyEntries(entries: WorkspaceEntry[]): boolean {
  return entries.length > 0
}

function mergeUnique(
  current: WorkspaceEntry[],
  incoming: WorkspaceEntry[],
): WorkspaceEntry[] {
  if (incoming.length === 0) return current
  const seen = new Set(current.map((entry) => entry.path))
  const merged = current.slice()
  for (const entry of incoming) {
    if (!seen.has(entry.path)) {
      seen.add(entry.path)
      merged.push(entry)
    }
  }
  return merged
}

function compareEntries(a: WorkspaceEntry, b: WorkspaceEntry): number {
  if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1
  return a.path.localeCompare(b.path)
}
