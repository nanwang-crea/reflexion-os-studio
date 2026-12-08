import { useEffect, useRef, useState } from 'react'
import { readVideoChunk } from '../../../api/assets'

export function MessageVideo({
  assetId,
}: {
  assetId: string
}): React.JSX.Element {
  const [source, setSource] = useState<string | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState(false)
  const loader = useRef<AbortController | null>(null)
  const objectUrl = useRef<string | null>(null)
  useEffect(
    () => () => {
      loader.current?.abort()
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
    },
    [],
  )

  async function load(): Promise<void> {
    if (loader.current) return
    const controller = new AbortController()
    loader.current = controller
    setProgress(0)
    setError(false)
    try {
      const chunks: Uint8Array<ArrayBuffer>[] = []
      let offset = 0
      while (!controller.signal.aborted) {
        const { asset, base64, nextOffset } = await readVideoChunk(
          assetId,
          offset,
        )
        controller.signal.throwIfAborted()
        if (asset.mimeType !== 'video/mp4' || !base64)
          throw new Error('视频不可用')
        // Decode a bounded IPC response and release its Base64 string before the next request.
        const bytes = Uint8Array.from(atob(base64), (value) =>
          value.charCodeAt(0),
        )
        chunks.push(bytes)
        const end = offset + bytes.byteLength
        if (end === asset.size && nextOffset === null) break
        if (nextOffset !== end || end > asset.size)
          throw new Error('视频分段校验失败')
        offset = nextOffset
        setProgress(Math.floor((offset * 100) / asset.size))
      }
      controller.signal.throwIfAborted()
      objectUrl.current = URL.createObjectURL(
        new Blob(chunks, { type: 'video/mp4' }),
      )
      setSource(objectUrl.current)
    } catch {
      if (!controller.signal.aborted) setError(true)
    } finally {
      if (loader.current === controller) {
        loader.current = null
        if (!controller.signal.aborted) setProgress(null)
      }
    }
  }

  return source ? (
    <video
      controls
      playsInline
      preload="metadata"
      src={source}
      aria-label="生成的视频"
      style={{ maxWidth: '100%' }}
      onError={() => {
        if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
        objectUrl.current = null
        setSource(null)
        setError(true)
      }}
    />
  ) : (
    <button
      type="button"
      className="ghost"
      disabled={progress !== null}
      onClick={() => void load()}
    >
      {progress !== null
        ? `加载视频 ${progress}%`
        : error
          ? '视频加载失败，重试'
          : '查看生成的视频'}
    </button>
  )
}
