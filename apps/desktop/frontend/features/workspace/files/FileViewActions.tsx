import { createPortal } from 'react-dom'
import { CopyIcon, EyeIcon, PencilIcon, RefreshIcon } from '../../../ui/icons'
import { IS_MAC } from '../../../lib/platform'
import type { MonacoSurfaceState } from '../editor/MonacoSurface'

export function FileViewActions({
  target,
  state,
  saved,
  editing,
  onModeChange,
  onCopy,
  onReload,
  onDiscard,
  onSave,
  refreshDisabled,
}: {
  target: HTMLDivElement | null
  state: Pick<MonacoSurfaceState, 'externalChanged' | 'dirty' | 'saving'> | null
  saved: boolean
  editing: boolean
  onModeChange?: (edit: boolean) => void
  onCopy?: () => void
  onReload?: () => void
  onDiscard: () => void
  onSave: () => void
  refreshDisabled?: boolean
}) {
  if (!target) return null

  const conflict = state?.externalChanged === true
  const dirty = state?.dirty === true
  const status = [
    conflict && {
      label: '磁盘内容已变化',
      className: 'content-conflict-status',
    },
    dirty && { label: '未保存', className: 'content-edit-status' },
    saved && { label: '已保存', className: 'content-save-status' },
  ].find(Boolean)
  const reloadLabel = conflict ? '重新加载' : '刷新预览'

  return createPortal(
    <div className="file-view-actions" role="group" aria-label="文件操作">
      {status && <span className={status.className}>{status.label}</span>}
      {onCopy && (
        <button
          type="button"
          className="file-view-icon-button"
          aria-label="复制全文"
          title="复制全文"
          onClick={onCopy}
        >
          <CopyIcon />
        </button>
      )}
      {onModeChange && (
        <div className="file-mode-switch" role="group" aria-label="文件模式">
          {[
            { label: '预览', edit: false, Icon: EyeIcon },
            { label: '编辑', edit: true, Icon: PencilIcon },
          ].map(({ label, edit, Icon }) => (
            <button
              key={label}
              type="button"
              aria-label={label}
              title={label}
              aria-pressed={editing === edit}
              onClick={() => onModeChange(edit)}
            >
              <Icon />
            </button>
          ))}
        </div>
      )}
      {onReload && (conflict || !dirty) && (
        <button
          type="button"
          className="file-view-icon-button"
          onClick={onReload}
          disabled={refreshDisabled}
          aria-label={reloadLabel}
          title={conflict ? '磁盘内容已变化，重新加载' : reloadLabel}
        >
          <RefreshIcon />
        </button>
      )}
      {dirty && !conflict && (
        <>
          <button
            type="button"
            className="ghost file-action"
            onClick={onDiscard}
          >
            还原
          </button>
          <button
            type="button"
            className="file-save-action"
            onClick={onSave}
            disabled={state?.saving}
            title={IS_MAC ? '保存（⌘S）' : '保存（Ctrl+S）'}
          >
            {state?.saving ? '保存中…' : '保存'}
          </button>
        </>
      )}
    </div>,
    target,
  )
}
