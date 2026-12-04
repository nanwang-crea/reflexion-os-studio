import { z } from 'zod'
import { MAX_MESSAGE_IMAGES } from '../images.js'

export const GeneratedImageResponseSchema = z.object({
  data: z
    .array(
      z.union([
        z.object({ b64_json: z.string().min(1) }),
        z.object({ url: z.url() }),
      ]),
    )
    .min(1)
    .max(MAX_MESSAGE_IMAGES),
})

export const GeneratedVideoJobSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/),
  status: z.enum(['queued', 'in_progress', 'completed', 'failed', 'cancelled']),
})

export const DashScopeVideoJobSchema = z.object({
  output: z.object({
    task_id: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/),
    task_status: z.enum([
      'PENDING',
      'RUNNING',
      'SUCCEEDED',
      'FAILED',
      'CANCELED',
      'UNKNOWN',
    ]),
    video_url: z.url({ protocol: /^https$/ }).optional(),
  }),
})
