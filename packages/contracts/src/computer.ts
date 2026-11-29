import { z } from 'zod'
import { MAX_IMAGE_BYTES } from './images.js'

export const ComputerEmptySchema = z.object({}).strict()
export const ComputerFocusSchema = z
  .object({ windowId: z.string().min(1).max(128) })
  .strict()
export const ComputerObserveSchema = z
  .object({
    windowId: z.string().min(1).max(128).optional(),
    displayId: z.string().min(1).max(128).optional(),
  })
  .strict()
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
      type: z.literal('doubleclick'),
      x: z.number().int().nonnegative(),
      y: z.number().int().nonnegative(),
      button: z.enum(['left', 'right']),
    })
    .strict(),
  z
    .object({
      type: z.literal('drag'),
      x: z.number().int().nonnegative(),
      y: z.number().int().nonnegative(),
      toX: z.number().int().nonnegative(),
      toY: z.number().int().nonnegative(),
      durationMs: z.number().int().min(100).max(2000),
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
  windowId: z.string().optional(),
  displayId: z.string().optional(),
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

export const ComputerEmptyJsonSchema = z.toJSONSchema(ComputerEmptySchema)
export const ComputerFocusJsonSchema = z.toJSONSchema(ComputerFocusSchema)
export const ComputerWindowSchema = z.object({
  id: z.string(),
  application: z.string(),
  title: z.string(),
})
export const ComputerWindowsSchema = z.object({
  windows: z.array(ComputerWindowSchema).max(256),
})
export const ComputerDisplaySchema = z.object({
  id: z.string().min(1).max(128),
  primary: z.boolean(),
  geometry: z.object({
    x: z.number(),
    y: z.number(),
    width: z.number().positive(),
    height: z.number().positive(),
  }),
  pixelWidth: z.number().int().positive(),
  pixelHeight: z.number().int().positive(),
})
export const ComputerStatusSchema = z.object({
  platform: z.enum(['macos', 'windows', 'linux-portal']),
  displays: z.array(ComputerDisplaySchema).optional(),
  checks: z.array(
    z.object({
      name: z.string(),
      status: z.enum([
        'available',
        'missing',
        'permission-required',
        'unknown',
        'unsupported',
      ]),
      message: z.string(),
    }),
  ),
  capabilities: z.object({
    windows: z.boolean(),
    focus: z.boolean(),
    focusGuard: z.boolean(),
    doubleClick: z.boolean(),
    drag: z.boolean(),
  }),
})
export type ComputerStatus = z.infer<typeof ComputerStatusSchema>
export type ComputerWindow = z.infer<typeof ComputerWindowSchema>
