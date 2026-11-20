import { memo, useEffect, useState } from 'react'
import { readAsset } from '../../../api/assets'
import { ImagePreview } from '../../../components/images/ImagePreview'

/** Stable asset identity prevents queue snapshots from reloading file bytes. */
export const QueueAttachment = memo(function QueueAttachment({
  assetId,
  disabled = false,
  onRemove,
}: {
  assetId: string
  disabled?: boolean
  onRemove?: (id: string) => void
}) {
  const [file, setFile] = useState<{ name: string; src?: string } | null>(null)
  const [failed, setFailed] = useState(false)
  const [expanded, setExpanded] = useState(false)
  useEffect(() => {
    let active = true
    void readAsset(assetId)
      .then(({ asset, base64 }) => {
        if (!active) return
        setFile({
          name: asset.fileName,
          src:
            asset.mimeType.startsWith('image/') && base64
              ? `data:${asset.mimeType};base64,${base64}`
              : undefined,
        })
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [assetId])
  return (
    <div className="composer-image">
      {file?.src ? (
        <button
          type="button"
          className="composer-image-open"
          aria-label={`预览 ${file.name}`}
          onClick={() => setExpanded(true)}
        >
          <img src={file.src} alt={file.name} loading="lazy" />
        </button>
      ) : (
        <span className="composer-file-label">
          {failed ? '附件不可用' : '文件 · 待发送'}
        </span>
      )}
      <span>{file?.name ?? (failed ? '附件不可用' : '加载附件…')}</span>
      {onRemove && (
        <button
          type="button"
          className="composer-image-remove"
          disabled={disabled}
          aria-label={`移除 ${file?.name ?? '附件'}`}
          onClick={() => onRemove(assetId)}
        >
          ×
        </button>
      )}
      {expanded && file?.src && (
        <ImagePreview
          src={file.src}
          name={file.name}
          onClose={() => setExpanded(false)}
        />
      )}
    </div>
  )
})
