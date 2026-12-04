import { useState } from 'react'
import { readAsset } from '../../../api/assets'

export function MessageVideo({
  assetId,
}: {
  assetId: string
}): React.JSX.Element {
  const [source, setSource] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  async function load(): Promise<void> {
    setLoading(true)
    setError(false)
    try {
      const { asset, base64 } = await readAsset(assetId)
      if (asset.mimeType !== 'video/mp4' || !base64)
        throw new Error('视频不可用')
      setSource('data:video/mp4;base64,' + base64)
    } catch {
      setError(true)
    } finally {
      setLoading(false)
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
    />
  ) : (
    <button
      type="button"
      className="ghost"
      disabled={loading}
      onClick={() => void load()}
    >
      {loading
        ? '加载视频中…'
        : error
          ? '视频加载失败，重试'
          : '查看生成的视频'}
    </button>
  )
}
