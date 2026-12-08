import { useEffect, useRef, useState } from 'react'
import { openVideoPreview, releaseVideoPreview } from '../../../api/assets'

type Preview = Awaited<ReturnType<typeof openVideoPreview>>

export function MessageVideo({
  assetId,
}: {
  assetId: string
}): React.JSX.Element {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const [preview, setPreview] = useState<Preview>()
  const player = useRef<HTMLVideoElement>(null)
  const activeRequest = useRef<AbortController | null>(null)
  const activePreview = useRef<Preview | undefined>(undefined)

  useEffect(() => {
    return () => {
      activeRequest.current?.abort()
      activeRequest.current = null
      const token = activePreview.current?.token
      activePreview.current = undefined
      void releaseVideoPreview(token).catch(() => {})
    }
  }, [assetId])

  useEffect(() => {
    const video = player.current
    return () => {
      video?.removeAttribute('src')
      video?.load()
    }
  }, [preview])

  async function load() {
    if (activeRequest.current) return
    const controller = new AbortController()
    activeRequest.current = controller
    setLoading(true)
    setError(false)
    try {
      const opened = await openVideoPreview(assetId)
      if (controller.signal.aborted) {
        void releaseVideoPreview(opened.token).catch(() => {})
        return
      }
      activePreview.current = opened
      setPreview(opened)
    } catch {
      if (!controller.signal.aborted) setError(true)
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null
        setLoading(false)
      }
    }
  }

  return preview ? (
    <video
      ref={player}
      controls
      playsInline
      preload="metadata"
      src={preview.url}
      aria-label="生成的视频"
      style={{ maxWidth: '100%' }}
      onError={() => {
        activePreview.current = undefined
        void releaseVideoPreview(preview.token).catch(() => {})
        setPreview(undefined)
        setError(true)
      }}
    />
  ) : (
    <button
      type="button"
      className="ghost"
      disabled={loading}
      onClick={() => void load()}
    >
      {loading
        ? '正在打开视频…'
        : error
          ? '视频加载失败，重试'
          : '查看生成的视频'}
    </button>
  )
}
