import { QueueEditor } from './queue/QueueEditor'
import { QueueAttachment } from './queue/QueueAttachment'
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
  return <SessionQueueBar key={props.sessionId} {...props} />
}

function SessionQueueBar(props: QueueBarProps): React.JSX.Element {
  const [items, setItems] = useState<QueueEntry[]>([])
  const [paused, setPaused] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingPending, setEditingPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const resumeAfterEdit = useRef(false)
  const active = useRef(true)
  const snapshotVersion = useRef(0)

  const refresh = useCallback(async (): Promise<void> => {
    const version = snapshotVersion.current
    try {
      const result = await listQueue(props.sessionId)
      if (!active.current || snapshotVersion.current !== version) return
      setItems(result.items)
      setPaused(result.paused ?? false)
    } catch (caught) {
      if (active.current)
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
    active.current = true
    return () => {
      active.current = false
      if (!resumeAfterEdit.current) return
      resumeAfterEdit.current = false
      void resumeQueue(sessionId).catch(() => {})
    }
  }, [props.sessionId])

  useEffect(() => {
    return onQueueChanged((sessionId, next, nextPaused) => {
      if (sessionId !== props.sessionId) return
      snapshotVersion.current += 1
      setItems(next)
      setPaused(nextPaused ?? false)
    })
  }, [props.sessionId])

  const startEdit = async (entry: QueueEntry): Promise<void> => {
    setEditingPending(true)
    try {
      const result = await pauseQueue(props.sessionId)
      if (!active.current) {
        if (result.paused) await resumeQueue(props.sessionId)
        return
      }
      resumeAfterEdit.current = result.paused
      // The item may have left the queue before the pause reached Runtime.
      const snapshot = await listQueue(props.sessionId)
      if (!active.current) return
      if (!snapshot.items.some((item) => item.id === entry.id)) {
        await finishEdit()
        setError('该消息已不在发送队列中')
        return
      }
      setEditingId(entry.id)
      setError(null)
    } catch (caught) {
      if (active.current) {
        await finishEdit()
        setError(caught instanceof Error ? caught.message : String(caught))
      }
    } finally {
      if (active.current) setEditingPending(false)
    }
  }

  const finishEdit = useCallback(async (): Promise<void> => {
    setEditingId(null)
    if (!resumeAfterEdit.current) return
    resumeAfterEdit.current = false
    try {
      await resumeQueue(props.sessionId)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    }
  }, [props.sessionId])

  useEffect(() => {
    if (editingId !== null && !items.some((item) => item.id === editingId))
      void finishEdit()
  }, [editingId, items, finishEdit])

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
                <QueueEditor
                  key={`${props.sessionId}:${entry.id}`}
                  entry={entry}
                  onFinish={finishEdit}
                />
              ) : (
                <span className="queue-content" title={entry.content}>
                  {entry.content.length > PREVIEW_MAX
                    ? `${entry.content.slice(0, PREVIEW_MAX)}…`
                    : entry.content}
                </span>
              )}
              {editingId !== entry.id && (
                <div className="composer-images">
                  {[
                    ...(entry.attachmentAssetIds ?? []),
                    ...(entry.imageAssetIds ?? []),
                  ].map((id) => (
                    <QueueAttachment key={id} assetId={id} />
                  ))}
                </div>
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
              {editingId !== entry.id && (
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
