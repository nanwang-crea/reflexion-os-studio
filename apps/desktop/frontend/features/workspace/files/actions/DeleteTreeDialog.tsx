import { useRef, useState } from 'react'
import { useModalDialog } from '../../../../hooks/ui/useModalDialog'

/** 删除保留明确确认；新建和重命名使用树内输入。 */
export function DeleteTreeDialog({
  path,
  onSubmit,
  onClose,
}: {
  path: string
  onSubmit: () => Promise<void>
  onClose: () => void
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  const dialog = useModalDialog(true, cancel)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function submit() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await onSubmit()
      onClose()
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <dialog
      ref={dialog}
      className="dialog-overlay confirm-dialog-modal"
      aria-label="删除"
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
    >
      <form
        className="dialog tree-action-dialog"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <h3 className="dialog-title">删除文件或目录？</h3>
        <p className="dialog-message">
          永久删除「{path}」及其内容？此操作不会移入废纸篓。
        </p>
        {error && (
          <p className="tree-action-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button
            ref={cancel}
            type="button"
            className="ghost"
            disabled={busy}
            onClick={onClose}
          >
            取消
          </button>
          <button type="submit" className="dialog-danger" disabled={busy}>
            {busy ? '删除中…' : '永久删除'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
