import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { listDir } from '../../../api/workspace'
import { FileIcon, FolderIcon } from '../../../ui/icons'
import './external-editor-menu.css'
import './file-breadcrumbs.css'

type Directory = { label: string; path: string }
type DirectoryPage = Directory & { offset: number }
const PAGE_SIZE = 50
const fileName = (path: string) => path.split('/').at(-1) ?? path

export function FileBreadcrumbs({
  projectId,
  projectName,
  path,
  activeContentPath,
  onOpenFile,
}: {
  projectId: string
  projectName: string
  path: string
  activeContentPath?: string
  onOpenFile?: (path: string) => void
}) {
  const segments = path.split('/')
  const directories: Directory[] = [
    { label: projectName, path: '.' },
    ...segments.slice(0, -1).map((label, i) => ({
      label,
      path: segments.slice(0, i + 1).join('/'),
    })),
  ]
  const parent = directories[directories.length - 1]
  const navRef = useRef<HTMLElement>(null)
  const [visibleCount, setVisibleCount] = useState(2)

  useLayoutEffect(() => {
    const nav = navRef.current
    if (!nav) return
    const update = () => {
      const width = nav.clientWidth
      if (width > 0) setVisibleCount(width <= 135 ? 0 : width <= 250 ? 1 : 2)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(nav)
    return () => observer.disconnect()
  }, [])

  const hiddenCount = Math.max(0, directories.length - visibleCount)
  const hidden = directories.slice(0, hiddenCount)
  const visible = directories.slice(hiddenCount)

  return (
    <nav
      ref={navRef}
      className="file-breadcrumbs"
      aria-label="文件路径"
      title={path}
    >
      {hidden.length > 0 && (
        <div className="file-breadcrumb-overflow" key={hiddenCount}>
          <DirectoryMenu
            projectId={projectId}
            label="…"
            accessibleLabel="上级目录"
            ancestors={hidden}
            onOpenFile={onOpenFile}
          />
        </div>
      )}
      {visible.map((directory, index) => (
        <div className="file-breadcrumb-segment" key={directory.path}>
          {(hiddenCount > 0 || index > 0) && <span aria-hidden="true">/</span>}
          <DirectoryMenu
            projectId={projectId}
            label={directory.label}
            accessibleLabel={`浏览目录 ${directory.label}`}
            start={directory}
            onOpenFile={onOpenFile}
          />
        </div>
      ))}
      <div className="file-breadcrumb-segment file-breadcrumb-current">
        <span aria-hidden="true">/</span>
        <DirectoryMenu
          projectId={projectId}
          label={fileName(path)}
          accessibleLabel={`浏览 ${fileName(path)} 所在目录`}
          start={parent}
          currentPath={activeContentPath}
          onOpenFile={onOpenFile}
        />
      </div>
    </nav>
  )
}

function DirectoryMenu({
  projectId,
  label,
  accessibleLabel,
  start,
  ancestors = [],
  currentPath,
  onOpenFile,
}: {
  projectId: string
  label: string
  accessibleLabel: string
  start?: Directory
  ancestors?: Directory[]
  currentPath?: string
  onOpenFile?: (path: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [trail, setTrail] = useState<DirectoryPage[]>(
    start ? [{ ...start, offset: 0 }] : [],
  )
  const directory = trail.at(-1)
  const offset = directory?.offset ?? 0
  const menuRef = useRef<HTMLDivElement>(null)
  const requestRevision = useRef(0)
  const [result, setResult] = useState<Awaited<ReturnType<typeof listDir>>>()
  const nextOffset = result?.nextOffset
  const [failed, setFailed] = useState(false)
  const directoryPath = directory?.path

  useEffect(() => {
    if (!open || directoryPath === undefined) return
    const revision = ++requestRevision.current
    void listDir(projectId, directoryPath, offset, PAGE_SIZE).then(
      (page) => {
        if (revision === requestRevision.current) setResult(page)
      },
      () => {
        if (revision === requestRevision.current) setFailed(true)
      },
    )
    return () => {
      requestRevision.current += 1
    }
  }, [open, projectId, directoryPath, offset])

  function navigate(next: DirectoryPage[]) {
    requestRevision.current += 1
    setResult(undefined)
    setFailed(false)
    setTrail(next)
  }

  return (
    <DropdownMenu.Root
      open={open}
      onOpenChange={(next) => {
        if (next) navigate(start ? [{ ...start, offset: 0 }] : [])
        else requestRevision.current += 1
        setOpen(next)
      }}
    >
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className="file-breadcrumb-button"
          aria-label={accessibleLabel}
          title={label}
        >
          {label}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="external-editor-menu file-breadcrumb-menu"
          ref={menuRef}
          align="start"
          sideOffset={6}
          collisionPadding={8}
        >
          {directory ? (
            <>
              <DropdownMenu.Label
                className="external-editor-status"
                title={directory.path}
              >
                {directory.path === '.' ? '项目根目录' : directory.path}
              </DropdownMenu.Label>
              {trail.length > (start ? 1 : 0) && (
                <DropdownMenu.Item
                  className="external-editor-item"
                  onSelect={(event) => {
                    event.preventDefault()
                    menuRef.current?.focus()
                    navigate(trail.slice(0, -1))
                  }}
                >
                  返回上一级
                </DropdownMenu.Item>
              )}
              {result?.entries.map((entry) => (
                <DropdownMenu.Item
                  key={entry.path}
                  className="external-editor-item"
                  title={entry.path}
                  disabled={entry.kind === 'file' && !onOpenFile}
                  data-current={entry.path === currentPath || undefined}
                  onSelect={(event) => {
                    if (entry.kind === 'dir') {
                      event.preventDefault()
                      menuRef.current?.focus()
                      navigate([
                        ...trail,
                        {
                          path: entry.path,
                          label: fileName(entry.path),
                          offset: 0,
                        },
                      ])
                    } else if (entry.path !== currentPath)
                      onOpenFile?.(entry.path)
                  }}
                >
                  {entry.kind === 'dir' ? <FolderIcon /> : <FileIcon />}
                  <span>{fileName(entry.path)}</span>
                </DropdownMenu.Item>
              ))}
              {offset > 0 && (
                <DropdownMenu.Item
                  className="external-editor-item"
                  onSelect={(event) => {
                    event.preventDefault()
                    menuRef.current?.focus()
                    navigate([
                      ...trail.slice(0, -1),
                      { ...directory, offset: Math.max(0, offset - PAGE_SIZE) },
                    ])
                  }}
                >
                  上一页
                </DropdownMenu.Item>
              )}
              {nextOffset !== undefined && (
                <DropdownMenu.Item
                  className="external-editor-item"
                  onSelect={(event) => {
                    event.preventDefault()
                    menuRef.current?.focus()
                    navigate([
                      ...trail.slice(0, -1),
                      { ...directory, offset: nextOffset },
                    ])
                  }}
                >
                  下一页
                </DropdownMenu.Item>
              )}
              {(!result ||
                result.entries.length === 0 ||
                (result.truncated && nextOffset === undefined)) && (
                <DropdownMenu.Label
                  className="external-editor-status"
                  role="status"
                >
                  {failed
                    ? '目录读取失败'
                    : !result
                      ? '正在读取目录…'
                      : result.truncated
                        ? '目录结果不完整，部分条目无法读取或已达到上限'
                        : '此目录为空'}
                </DropdownMenu.Label>
              )}
            </>
          ) : (
            ancestors.map((ancestor) => (
              <DropdownMenu.Item
                key={ancestor.path}
                className="external-editor-item"
                onSelect={(event) => {
                  event.preventDefault()
                  menuRef.current?.focus()
                  navigate([{ ...ancestor, offset: 0 }])
                }}
              >
                <FolderIcon />
                <span>{ancestor.label}</span>
              </DropdownMenu.Item>
            ))
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
