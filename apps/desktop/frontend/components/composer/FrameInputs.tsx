import { useRef } from 'react'
import type { DraftAttachment, FrameSlot } from './useComposerAttachments'

export function FrameInputs({
  images,
  maxImages,
  accept,
  disabled,
  onChoose,
}: {
  images: DraftAttachment[]
  maxImages: number
  accept: string
  disabled: boolean
  onChoose: (slot: FrameSlot, file: File) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const frame = useRef<FrameSlot>('first')
  const slots = ['first', 'last'] as const
  return (
    <div className="composer-images" role="group" aria-label="视频关键帧">
      {['首帧', '尾帧'].slice(0, maxImages).map((label, index) => (
        <button
          type="button"
          key={label}
          className="ghost"
          disabled={disabled}
          onClick={() => {
            frame.current = slots[index]
            input.current?.click()
          }}
        >
          {images.some(({ frame }) => frame === slots[index])
            ? '更换' + label
            : '添加' + label}
        </button>
      ))}
      <input
        hidden
        type="file"
        accept={accept}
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
