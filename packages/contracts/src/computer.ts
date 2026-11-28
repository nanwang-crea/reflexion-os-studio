import { z } from 'zod'
import { MAX_IMAGE_BYTES } from './images.js'

export const ComputerObserveSchema = z.object({}).strict()
export const ComputerActionSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('click'),
      x: z.number().int().nonnegative(),
      y: z.number().int().nonnegative(),
      button: z.enum(['left', 'right']),
    })
    .strict(),
  z
    .object({
      type: z.literal('move'),
      x: z.number().int().nonnegative(),
      y: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      type: z.literal('scroll'),
      delta: z.number().int().min(-20).max(20),
    })
    .strict(),
  z
    .object({ type: z.literal('type'), text: z.string().min(1).max(500) })
    .strict(),
  z
    .object({
      type: z.literal('key'),
      key: z.enum([
        'Enter',
        'Tab',
        'Escape',
        'Backspace',
        'Delete',
        'Space',
        'ArrowUp',
        'ArrowDown',
        'ArrowLeft',
        'ArrowRight',
        'Home',
        'End',
        'PageUp',
        'PageDown',
        'a',
        'c',
        'v',
        'x',
        'z',
        's',
        'f',
        'l',
        'n',
        't',
        'w',
      ]),
      modifiers: z.array(z.enum(['Control', 'Alt', 'Shift', 'Meta'])).max(4),
    })
    .strict(),
])
export const ComputerExecuteSchema = z
  .object({
    observationId: z.string().min(1).max(128),
    action: ComputerActionSchema,
  })
  .strict()
export const ComputerObservationSchema = z.object({
  observationId: z.string().min(1),
  width: z.number().int().positive().max(8192),
  height: z.number().int().positive().max(8192),
  platform: z.enum(['macos', 'windows', 'linux-portal']),
  expiresAt: z.number().int().positive(),
  image: z.object({
    mimeType: z.literal('image/png'),
    base64: z
      .string()
      .min(1)
      .max(Math.ceil(MAX_IMAGE_BYTES / 3) * 4),
  }),
})
export type ComputerAction = z.infer<typeof ComputerActionSchema>
export type ComputerExecute = z.infer<typeof ComputerExecuteSchema>
export type ComputerObservation = z.infer<typeof ComputerObservationSchema>

export const ComputerObserveJsonSchema = z.toJSONSchema(ComputerObserveSchema)
export const ComputerExecuteJsonSchema = z.toJSONSchema(ComputerExecuteSchema)
