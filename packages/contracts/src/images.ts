import { z } from 'zod'

export const MAX_IMAGE_BYTES = 4 * 1024 * 1024
export const MAX_GENERATED_IMAGE_BYTES = 16 * 1024 * 1024
export const MAX_MESSAGE_IMAGES = 4
export const IMAGE_GENERATION_COMMAND = '/image'
export const ImageMimeTypeSchema = z.enum([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
])
const imageUpload = (limit: number) =>
  z.object({
    sessionId: z.string().min(1),
    fileName: z.string().min(1).max(255),
    mimeType: ImageMimeTypeSchema,
    base64: z
      .string()
      .min(4)
      .max(Math.ceil(limit / 3) * 4)
      .refine(
        (value) =>
          value.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(value),
        '图片编码无效',
      ),
  })

export const ImageUploadSchema = imageUpload(MAX_IMAGE_BYTES)
export const GeneratedImageUploadSchema = imageUpload(MAX_GENERATED_IMAGE_BYTES)
export type ImageUpload = z.infer<typeof ImageUploadSchema>
