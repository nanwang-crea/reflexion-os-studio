import { useCallback, useEffect, useRef, useState } from 'react'
import { MAX_MESSAGE_ATTACHMENTS } from '@reflexion-os-studio/runtime-client'
import { validateAttachmentFile } from '../../features/chat/attachments/upload-message-files'

export interface DraftAttachment {
  id: string
  file: File
  url: string
}

function draftAttachment(file: File): DraftAttachment {
  return { id: crypto.randomUUID(), file, url: URL.createObjectURL(file) }
}

export function useComposerAttachments() {
  const [images, setImages] = useState<DraftAttachment[]>([])
  const [error, setError] = useState<string | null>(null)
  const current = useRef<DraftAttachment[]>([])
  useEffect(
    () => () =>
      current.current.forEach((image) => URL.revokeObjectURL(image.url)),
    [],
  )
  const add = useCallback((files: File[]) => {
    try {
      if (current.current.length + files.length > MAX_MESSAGE_ATTACHMENTS)
        throw new Error('每条消息最多 4 个文件（含图片）')
      files.forEach(validateAttachmentFile)
      const next = [...current.current, ...files.map(draftAttachment)]
      current.current = next
      setImages(next)
      setError(null)
    } catch (error) {
      setError(error instanceof Error ? error.message : '文件添加失败')
    }
  }, [])
  const setFrame = useCallback((index: number, file: File) => {
    try {
      validateAttachmentFile(file)
      if (
        !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
        index > current.current.length
      )
        throw new Error('请先添加首帧，并使用 PNG、JPEG 或 WebP 图片')
      const next = [...current.current]
      const existing = next[index]
      next[index] = draftAttachment(file)
      if (existing) URL.revokeObjectURL(existing.url)
      current.current = next
      setImages(next)
      setError(null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '无法添加关键帧')
    }
  }, [])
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
