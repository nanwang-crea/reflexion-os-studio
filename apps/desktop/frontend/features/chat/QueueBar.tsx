import { isComposing } from '../../lib/keyboard'
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AgentTemplate,
  QueueEntry,
} from '@reflexion-os-studio/runtime-client'
import {
  listQueue,
  onQueueChanged,
  pauseQueue,
  removeQueue,
  resumeQueue,
  sendNow,
  updateQueue,
} from '../../api/queue'
import { ListIcon, PencilIcon, SendIcon, TrashIcon } from '../../ui/icons'

const PREVIEW_MAX = 80

interface QueueBarProps {
  sessionId: string
  agentTemplates: AgentTemplate[]
}

/**
 * 会话发送队列：上一条回复进行中继续输入的消息在此排队(FIFO)，
 * 等待发送时支持修改内容、删除、立即发送(移到队首)。
 * 用户停止回复后队列进入暂停态：需显式点"继续发送"才恢复出队。
 */
export function QueueBar(props: QueueBarProps): React.JSX.Element {
  const [items, setItems] = useState<QueueEntry[]>([])
  const [paused, setPaused] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingPending, setEditingPending] = useState(false)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const resumeAfterEdit = useRef(false)

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const result = await listQueue(props.sessionId)
      setItems(result.items)
      setPaused(result.paused ?? false)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    }
  }, [props.sessionId])

  useEffect(() => {
    setItems([])
    setPaused(false)
    setEditingId(null)
    void refresh()
  }, [props.sessionId, refresh])

  useEffect(() => {
    const sessionId = props.sessionId
    return () => {
      if (!resumeAfterEdit.current) return
      resumeAfterEdit.current = false
      void resumeQueue(sessionId)
    }
  }, [props.sessionId])

  useEffect(() => {
    return onQueueChanged((sessionId, next, nextPaused) => {
      if (sessionId !== props.sessionId) return
      setItems(next)
      setPaused(nextPaused ?? false)
      // 编辑中的项不在队列里(被发送走了)时退出编辑态。
      setEditingId((current) =>
        current !== null && !next.some((entry) => entry.id === current)
          ? null
          : current,
      )
    })
  }, [props.sessionId])

  const startEdit = async (entry: QueueEntry): Promise<void> => {
    setEditingPending(true)
    try {
      const result = await pauseQueue(props.sessionId)
      resumeAfterEdit.current = result.paused
      setEditingId(entry.id)
      setDraft(entry.content)
      setError(null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setEditingPending(false)
    }
  }

  const finishEdit = async (): Promise<void> => {
    setEditingId(null)
    if (!resumeAfterEdit.current) return
    resumeAfterEdit.current = false
    try {
      await resumeQueue(props.sessionId)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    }
  }

  const saveEdit = async (): Promise<void> => {
    if (editingId === null || draft.trim() === '') return
    try {
      const result = await updateQueue(props.sessionId, editingId, draft.trim())
      if (result.item === null) setError('该消息已不在发送队列中')
      await finishEdit()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    }
  }

  const remove = async (queueId: string): Promise<void> => {
    try {
      await removeQueue(props.sessionId, queueId)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    }
  }

  const sendNowClick = async (queueId: string): Promise<void> => {
    try {
      await sendNow(props.sessionId, queueId)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    }
  }

  const resume = async (): Promise<void> => {
    try {
      await resumeQueue(props.sessionId)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    }
  }

  // 空队列且未暂停才隐藏；暂停但无排队项时同样隐藏——"队列已暂停"
  // 只在有消息可发时才有意义。
  if (items.length === 0) return <></>

  return (
    <section className="queue-bar" aria-label="发送队列">
      <div className="queue-head">
        <ListIcon />
        <span className="queue-title">{paused ? '队列已暂停' : '待发送'}</span>
        <span className="queue-count">{items.length} 条</span>
        {paused && (
          <button
            type="button"
            className="ghost queue-resume"
            onClick={() => void resume()}
            disabled={editingPending || editingId !== null}
          >
            <SendIcon />
            继续发送
          </button>
        )}
      </div>
      <ul className="queue-list">
        {items.map((entry) => (
          <li
            className={
              editingId === entry.id ? 'queue-item editing' : 'queue-item'
            }
            key={entry.id}
          >
            <div className="queue-message">
              {editingId === entry.id ? (
                <textarea
                  className="queue-edit"
                  aria-label="编辑待发送消息"
                  value={draft}
                  rows={2}
                  autoFocus
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (isComposing(event.nativeEvent)) return
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault()
                      void saveEdit()
                    }
                    if (event.key === 'Escape') void finishEdit()
                  }}
                />
              ) : (
                <span className="queue-content" title={entry.content}>
                  {entry.content.length > PREVIEW_MAX
                    ? `${entry.content.slice(0, PREVIEW_MAX)}…`
                    : entry.content}
                </span>
              )}
              <div className="queue-meta">
                {entry.permissionPreset === 'workspace-full' &&
                  editingId !== entry.id && (
                    <span
                      className="queue-trusted-badge"
                      data-risk="high"
                      title="该条消息发送时为「工作区完全允许」档：工作区内写入、删除与命令执行将自动放行"
                    >
                      完全允许
                    </span>
                  )}
                {entry.permissionPreset === 'workspace-write' &&
                  editingId !== entry.id && (
                    <span
                      className="queue-trusted-badge"
                      title="该条消息发送时为「工作区读写」档：写入自动放行，删除与命令仍询问"
                    >
                      读写
                    </span>
                  )}
                {entry.agentTemplateId && editingId !== entry.id && (
                  <span className="queue-trusted-badge">
                    委派：
                    {props.agentTemplates.find(
                      (template) => template.id === entry.agentTemplateId,
                    )?.name ?? entry.agentTemplateId}
                  </span>
                )}
              </div>
            </div>
            <span className="queue-actions">
              {editingId === entry.id ? (
                <>
                  <button
                    className="ghost"
                    onClick={() => void saveEdit()}
                    disabled={draft.trim() === ''}
                  >
                    保存
                  </button>
                  <button className="ghost" onClick={() => void finishEdit()}>
                    取消
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="修改"
                    title="修改"
                    onClick={() => void startEdit(entry)}
                    disabled={editingPending || editingId !== null}
                  >
                    <PencilIcon />
                  </button>
                  <button
                    type="button"
                    className="icon-btn queue-send"
                    aria-label="立即发送"
                    title="立即发送"
                    onClick={() => void sendNowClick(entry.id)}
                    disabled={editingPending || editingId !== null}
                  >
                    <SendIcon />
                  </button>
                </>
              )}
              <button
                type="button"
                className="icon-btn queue-remove"
                title="删除"
                aria-label="删除"
                onClick={() => void remove(entry.id)}
                disabled={editingPending || editingId !== null}
              >
                <TrashIcon />
              </button>
            </span>
          </li>
        ))}
      </ul>
      {error && (
        <div className="queue-error" role="alert">
          {error}
        </div>
      )}
    </section>
  )
}
