import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ATTACHMENT_ACCEPT,
  MAX_MESSAGE_ATTACHMENTS,
  type QueueEntry,
} from '@reflexion-os-studio/runtime-client'
import { deleteAsset } from '../../../api/assets'
import { updateQueue } from '../../../api/queue'
import { FileAttachments } from '../../../components/composer/FileAttachments'
import { useComposerAttachments } from '../../../components/composer/useComposerAttachments'
import { useComposerFileDrop } from '../../../components/composer/useComposerFileDrop'
import { isComposing } from '../../../lib/keyboard'
import { uploadMessageFiles } from '../attachments/upload-message-files'
import { QueueAttachment } from './QueueAttachment'

export function QueueEditor({
  entry,
  onFinish,
}: {
  entry: QueueEntry
  onFinish: () => Promise<void>
}) {
  const [draft, setDraft] = useState(entry.content)
  const [ids, setIds] = useState([
    ...(entry.attachmentAssetIds ?? []),
    ...(entry.imageAssetIds ?? []),
  ])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const files = useComposerAttachments()
  const { add: addFiles, images } = files
  const input = useRef<HTMLInputElement>(null)
  const zone = useRef<HTMLDivElement>(null)
  const pending = useRef(false)
  const active = useRef(true)
  const owned = useRef(new Set<string>())
  useEffect(() => {
    active.current = true
    const uploads = owned.current
    return () => {
      active.current = false
      // Only newly uploaded drafts are ours to reclaim. Referenced assets are
      // additionally protected by the Runtime asset deletion boundary.
      void Promise.allSettled([...uploads].map(deleteAsset))
    }
  }, [])
  const add = useCallback(
    (incoming: File[]) => {
      if (
        ids.length + images.length + incoming.length >
        MAX_MESSAGE_ATTACHMENTS
      ) {
        setError('每条消息最多 4 个文件（含图片）')
        return
      }
      setError(null)
      addFiles(incoming)
    },
    [ids.length, images.length, addFiles],
  )
  const drop = useComposerFileDrop({
    zoneRef: zone,
    disabled: saving,
    remainingSlots: MAX_MESSAGE_ATTACHMENTS - ids.length - files.images.length,
    onFiles: add,
  })
  const remove = useCallback(
    (id: string) => setIds((current) => current.filter((item) => item !== id)),
    [],
  )
  const save = async () => {
    if (pending.current || drop.reading) return
    const content =
      draft.trim() ||
      (ids.length + files.images.length ? '请分析这些附件。' : '')
    if (!content) return
    pending.current = true
    setSaving(true)
    setError(null)
    try {
      const uploaded = await uploadMessageFiles(
        entry.sessionId,
        files.images.map((item) => item.file),
      )
      uploaded.forEach((id) => owned.current.add(id))
      if (!active.current) {
        await Promise.allSettled(uploaded.map(deleteAsset))
        return
      }
      const next = [...ids, ...uploaded]
      // Keep successful uploads for retry if updating the queue fails.
      setIds(next)
      files.clear()
      const result = await updateQueue(entry.sessionId, entry.id, content, next)
      if (!result.item) throw new Error('该消息已不在发送队列中')
      next.forEach((id) => owned.current.delete(id))
      if (active.current) await onFinish()
    } catch (caught) {
      if (active.current)
        setError(caught instanceof Error ? caught.message : '保存失败，请重试')
    } finally {
      pending.current = false
      if (active.current) setSaving(false)
    }
  }
  return (
    <div ref={zone} className="queue-editor">
      <div className="composer-images">
        {ids.map((id) => (
          <QueueAttachment
            key={id}
            assetId={id}
            disabled={saving}
            onRemove={remove}
          />
        ))}
      </div>
      <FileAttachments
        images={files.images}
        disabled={saving}
        onRemove={files.remove}
      />
      <textarea
        className="queue-edit"
        aria-label="编辑待发送消息"
        value={draft}
        rows={2}
        autoFocus
        disabled={saving}
        onChange={(event) => setDraft(event.target.value)}
        onPaste={(event) => {
          const incoming = Array.from(event.clipboardData.items)
            .filter((item) => item.kind === 'file')
            .flatMap((item) => {
              const file = item.getAsFile()
              return file ? [file] : []
            })
          if (incoming.length) {
            event.preventDefault()
            add(incoming)
          }
        }}
        onKeyDown={(event) => {
          if (isComposing(event.nativeEvent)) return
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            void save()
          }
          if (event.key === 'Escape' && !pending.current && !drop.reading)
            void onFinish()
        }}
      />
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={ATTACHMENT_ACCEPT}
        disabled={saving}
        onChange={(event) => {
          add(Array.from(event.target.files ?? []))
          event.target.value = ''
        }}
      />
      {(error || files.error || drop.error) && (
        <div className="queue-error" role="alert">
          {error || files.error || drop.error}
        </div>
      )}
      {(drop.dragging || drop.reading || saving) && (
        <div role="status">
          {saving
            ? '正在保存附件与消息…'
            : drop.reading
              ? '正在读取文件…'
              : '松开以添加附件'}
        </div>
      )}
      <div className="queue-editor-actions">
        <button
          type="button"
          className="ghost"
          disabled={saving || drop.reading}
          onClick={() => input.current?.click()}
        >
          添加附件
        </button>
        <button
          type="button"
          className="ghost"
          disabled={
            saving ||
            drop.reading ||
            (!draft.trim() && !ids.length && !files.images.length)
          }
          onClick={() => void save()}
        >
          保存
        </button>
        <button
          type="button"
          className="ghost"
          disabled={saving || drop.reading}
          onClick={() => void onFinish()}
        >
          取消
        </button>
      </div>
    </div>
  )
}
