import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import type { ComponentProps } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertIcon,
  CopyIcon,
  EyeIcon,
  PencilIcon,
  RefreshIcon,
} from '../../../ui/icons'
import { BrowserIcon } from '../../browser/BrowserIcon'
import { IS_MAC } from '../../../lib/platform'
import './external-editor-menu.css'
import type {
  PreviewZoom,
  ZoomAction,
} from '../../../components/preview/PreviewZoom'
import type { MonacoSurfaceState } from '../editor/MonacoSurface'

export function FileViewActions({
  target,
  state,
  saved,
  editing,
  modeLabel,
  onModeChange,
  onCopy,
  onReload,
  onDiscard,
  onSave,
  refreshDisabled,
  zoom,
}: {
  target: HTMLDivElement | null
  state?: Pick<
    MonacoSurfaceState,
    'externalChanged' | 'dirty' | 'saving'
  > | null
  saved?: boolean
  editing: boolean
  modeLabel?: string
  onModeChange?: (edit: boolean) => void
  onCopy?: () => void
  onReload?: () => void
  onDiscard?: () => void
  onSave?: () => void
  refreshDisabled?: boolean
  zoom?: ComponentProps<typeof PreviewZoom>
}) {
  if (!target) return null

  const conflict = state?.externalChanged === true
  const dirty = state?.dirty === true
  const saving = state?.saving === true
  const status = conflict
    ? '磁盘内容已变化'
    : saving
      ? '正在保存…'
      : dirty
        ? '未保存'
        : saved
          ? '已保存'
          : undefined
  const modeActionLabel = modeLabel ?? (editing ? '预览' : '编辑')
  const reload = onReload && (conflict || !dirty) ? onReload : undefined
  const discard = dirty && !conflict ? onDiscard : undefined
  const save = dirty && !conflict ? onSave : undefined
  const showMenu = onModeChange || save || onCopy || reload || discard || zoom
  if (!status && !showMenu) return null

  return createPortal(
    <div className="file-view-actions" role="group" aria-label="文件操作">
      <span className="visually-hidden" role="status">
        {status}
      </span>
      {showMenu && (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              className="file-view-button"
              aria-label="更多文件操作"
              title={conflict ? '磁盘内容已变化' : '更多文件操作'}
              data-file-conflict={conflict || undefined}
              data-tauri-drag-region="false"
            >
              {conflict ? <AlertIcon /> : <BrowserIcon name="more" />}
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              className="external-editor-menu"
              align="end"
              sideOffset={4}
              collisionPadding={8}
            >
              {status && (
                <DropdownMenu.Label className="external-editor-status">
                  {status}
                </DropdownMenu.Label>
              )}
              {onModeChange && (
                <DropdownMenu.Item
                  className="external-editor-item"
                  onSelect={() => onModeChange(!editing)}
                >
                  {editing ? <EyeIcon /> : <PencilIcon />}
                  {modeActionLabel}
                </DropdownMenu.Item>
              )}
              {save && (
                <DropdownMenu.Item
                  className="external-editor-item"
                  disabled={saving}
                  onSelect={save}
                  textValue="保存"
                >
                  保存
                  <span className="file-menu-shortcut" aria-hidden="true">
                    {IS_MAC ? '⌘S' : 'Ctrl+S'}
                  </span>
                </DropdownMenu.Item>
              )}
              {onCopy && (
                <DropdownMenu.Item
                  className="external-editor-item"
                  onSelect={onCopy}
                >
                  <CopyIcon />
                  复制全文
                </DropdownMenu.Item>
              )}
              {reload && (
                <DropdownMenu.Item
                  className="external-editor-item"
                  disabled={refreshDisabled || saving}
                  onSelect={reload}
                >
                  <RefreshIcon />
                  {conflict ? '重新加载' : '刷新预览'}
                </DropdownMenu.Item>
              )}
              {discard && (
                <DropdownMenu.Item
                  className="external-editor-item"
                  disabled={saving}
                  onSelect={discard}
                >
                  放弃修改
                </DropdownMenu.Item>
              )}
              {zoom &&
                (onModeChange || save || onCopy || reload || discard) && (
                  <DropdownMenu.Separator className="external-editor-separator" />
                )}
              {zoom && <FileZoomItems {...zoom} />}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      )}
    </div>,
    target,
  )
}

function FileZoomItems({
  scale,
  min = 0.25,
  max = 4,
  onZoom,
}: ComponentProps<typeof PreviewZoom>) {
  const zoomItems: { action: ZoomAction; label: string; disabled?: boolean }[] =
    [
      { action: 'in', label: '放大', disabled: scale >= max },
      { action: 'out', label: '缩小', disabled: scale <= min },
      { action: 'reset', label: '恢复 100%', disabled: scale === 1 },
    ]
  return (
    <>
      <DropdownMenu.Label className="external-editor-status">
        缩放 · {Math.round(scale * 100)}%
      </DropdownMenu.Label>
      {zoomItems.map(({ action, label, disabled }) => (
        <DropdownMenu.Item
          key={action}
          className="external-editor-item"
          disabled={disabled}
          onSelect={(event) => {
            event.preventDefault()
            onZoom(action)
          }}
        >
          {label}
        </DropdownMenu.Item>
      ))}
    </>
  )
}
