import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { FileIcon, FolderIcon } from '../../../../ui/icons'
import { isComposing } from '../../../../lib/keyboard'
import { fileNameError } from './file-name'
import type { WorkspaceFileMutation } from '@reflexion-os-studio/contracts'

/** 文件树原位输入：不打开模态框；展开目标目录后将新条目插入对应列表。 */
export function InlineTreeEditor({
  root,
  action,
  path,
  directory,
  onSubmit,
  onClose,
}: {
  root: RefObject<HTMLDivElement | null>
  action: Exclude<WorkspaceFileMutation['action'], 'delete'>
  path: string
  directory: boolean
  onSubmit: (name: string) => Promise<void>
  onClose: () => void
}) {
  const [mount, setMount] = useState<HTMLElement | null>(null)
  const [indent, setIndent] = useState('28px')
  const [name, setName] = useState(
    action === 'move' ? (path.split('/').pop() ?? '') : '',
  )
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const initialName = useRef(name)
  useEffect(() => {
    const tree = root.current
    if (!tree) return
    const attribute =
      action === 'move' && !directory ? 'data-file' : 'data-directory'
    const row = [...tree.querySelectorAll<HTMLElement>(`[${attribute}]`)].find(
      (element) => element.getAttribute(attribute) === path,
    )
    if (!row?.parentElement) {
      closeRef.current()
      return
    }
    const node = row.parentElement
    if (action === 'move') {
      const oldPosition = node.style.position
      const oldHidden = row.getAttribute('aria-hidden')
      const oldInert = row.inert
      node.style.position = 'relative'
      row.inert = true
      row.setAttribute('aria-hidden', 'true')
      setIndent(getComputedStyle(row).paddingLeft)
      setMount(node)
      return () => {
        node.style.position = oldPosition
        row.inert = oldInert
        if (oldHidden === null) row.removeAttribute('aria-hidden')
        else row.setAttribute('aria-hidden', oldHidden)
      }
    }
    if (row.getAttribute('aria-expanded') === 'false') row.click()
    const attach = () => {
      const list = node.querySelector<HTMLElement>(':scope > .tree-children')
      if (list) {
        setIndent(`${parseFloat(getComputedStyle(row).paddingLeft) + 16}px`)
        setMount(list)
      }
    }
    attach()
    const observer = new MutationObserver(attach)
    observer.observe(node, { childList: true })
    return () => observer.disconnect()
  }, [root, action, path, directory])
  useEffect(() => {
    if (!mount) return
    input.current?.focus()
    const name = initialName.current
    const dot = name.lastIndexOf('.')
    input.current?.setSelectionRange(
      0,
      action === 'move' && !directory && dot > 0 ? dot : name.length,
    )
    input.current?.scrollIntoView({ block: 'nearest' })
  }, [mount, action, directory])
  if (!mount) return null
  async function submit() {
    if (submitting.current) return
    const error = fileNameError(name)
    if (error) {
      setError(error)
      return
    }
    submitting.current = true
    setBusy(true)
    setError(null)
    try {
      await onSubmit(name)
      onClose()
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  const form = (
    <form
      className={`tree-row tree-inline-editor${action === 'move' ? ' renaming' : ''}`}
      style={{ paddingLeft: indent }}
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <span className="tree-file-icon">
        {(directory && action === 'move') || action === 'mkdir' ? (
          <FolderIcon />
        ) : (
          <FileIcon />
        )}
      </span>
      <input
        ref={input}
        aria-label={
          action === 'move'
            ? '重命名'
            : action === 'mkdir'
              ? '新建目录名称'
              : '新建文件名称'
        }
        aria-invalid={error !== null}
        title={error ?? 'Enter 确认，Esc 取消'}
        value={name}
        readOnly={busy}
        aria-busy={busy}
        onBlur={() => {
          if (!submitting.current) onClose()
        }}
        onChange={(event) => {
          setName(event.target.value)
          setError(null)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !busy) {
            event.preventDefault()
            event.stopPropagation()
            onClose()
          }
          if (event.key === 'Enter' && isComposing(event.nativeEvent))
            event.preventDefault()
        }}
      />
      {error && (
        <span className="tree-inline-error" role="alert">
          {error}
        </span>
      )}
    </form>
  )
  return createPortal(action === 'move' ? form : <li>{form}</li>, mount)
}
