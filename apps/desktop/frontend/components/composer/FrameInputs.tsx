import { useRef } from 'react'
import type { DraftAttachment } from './useComposerAttachments'

export function FrameInputs({
  images,
  maxImages,
  disabled,
  onChoose,
}: {
  images: DraftAttachment[]
  maxImages: number
  disabled: boolean
  onChoose: (index: number, file: File) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const frame = useRef(0)
  return (
    <div className="composer-images" role="group" aria-label="视频关键帧">
      {['首帧', '尾帧'].slice(0, maxImages).map((label, index) => (
        <button
          type="button"
          key={label}
          className="ghost"
          disabled={disabled || index > images.length}
          onClick={() => {
            frame.current = index
            input.current?.click()
          }}
        >
          {images[index] ? '更换' + label : '添加' + label}
        </button>
      ))}
      <input
        hidden
        type="file"
        accept="image/png,image/jpeg,image/webp"
        ref={input}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) onChoose(frame.current, file)
        }}
      />
    </div>
  )
}
