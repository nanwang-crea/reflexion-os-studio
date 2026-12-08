import { useCallback, useEffect, useRef, useState } from 'react'
import { MAX_MESSAGE_ATTACHMENTS } from '@reflexion-os-studio/runtime-client'
import { validateAttachmentFile } from '../../features/chat/attachments/upload-message-files'

export type FrameSlot = 'first' | 'last'

export interface DraftAttachment {
  frame?: FrameSlot
  id: string
  file: File
  url: string
}

function draftAttachment(file: File, frame?: FrameSlot): DraftAttachment {
  return {
    id: crypto.randomUUID(),
    file,
    url: URL.createObjectURL(file),
    frame,
  }
}

export function useComposerAttachments(
  frameCount = 0,
  imageTypes?: readonly string[],
) {
  const [images, setImages] = useState<DraftAttachment[]>([])
  const [error, setError] = useState<string | null>(null)
  const current = useRef<DraftAttachment[]>([])
  useEffect(
    () => () =>
      current.current.forEach((image) => URL.revokeObjectURL(image.url)),
    [],
  )
  const add = useCallback(
    (files: File[]) => {
      try {
        if (current.current.length + files.length > MAX_MESSAGE_ATTACHMENTS)
          throw new Error('每条消息最多 4 个文件（含图片）')
        files.forEach(validateAttachmentFile)
        const slots: FrameSlot[] = ['first', 'last']
        const available = slots
          .slice(0, frameCount)
          .filter(
            (slot) => !current.current.some(({ frame }) => frame === slot),
          )
        if (frameCount && files.length > available.length)
          throw new Error('当前模型的关键帧槽位已满')
        if (frameCount) files.forEach((file) => validateFrame(file, imageTypes))
        const next = [
          ...current.current,
          ...files.map((file, index) =>
            draftAttachment(file, available[index]),
          ),
        ]
        current.current = next
        setImages(next)
        setError(null)
      } catch (error) {
        setError(error instanceof Error ? error.message : '文件添加失败')
      }
    },
    [frameCount, imageTypes],
  )
  const setFrame = useCallback(
    (frame: FrameSlot, file: File) => {
      try {
        validateFrame(file, imageTypes)
        const existing = current.current.find((image) => image.frame === frame)
        const next = [
          ...current.current.filter((image) => image.frame !== frame),
          draftAttachment(file, frame),
        ]
        if (existing) URL.revokeObjectURL(existing.url)
        current.current = next
        setImages(next)
        setError(null)
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : '无法添加关键帧')
      }
    },
    [imageTypes],
  )
  const remove = useCallback((id: string) => {
    const image = current.current.find((image) => image.id === id)
    if (image) URL.revokeObjectURL(image.url)
    const next = current.current.filter((image) => image.id !== id)
    current.current = next
    setImages(next)
  }, [])
  const clear = useCallback(() => {
    current.current.forEach((image) => URL.revokeObjectURL(image.url))
    current.current = []
    setImages([])
    setError(null)
  }, [])
  return { images, error, add, setFrame, remove, clear }
}

function validateFrame(file: File, imageTypes?: readonly string[]): void {
  validateAttachmentFile(file)
  const allowed = imageTypes ?? ['image/png', 'image/jpeg', 'image/webp']
  if (!allowed.includes(file.type))
    throw new Error(
      '当前模型的关键帧支持 ' +
        allowed.map((type) => type.slice(6).toUpperCase()).join('、'),
    )
}
