import { z } from 'zod'
import { BrowserOriginSchema } from './origin.js'

/** Private Runtime↔Host protocol; never registered as an Agent or renderer command. */
export const HostBrowserRequestSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('tabs') }),
  z.strictObject({
    kind: z.literal('attach'),
    lease: z.uuid(),
    sessionId: z.string().min(1).max(256),
    tabId: z.number().int().positive().optional(),
  }),
  z.strictObject({
    kind: z.literal('open'),
    lease: z.uuid(),
    sessionId: z.string().min(1).max(256),
    origin: BrowserOriginSchema,
  }),
  z.strictObject({
    kind: z.enum(['check', 'close', 'release']),
    lease: z.uuid(),
  }),
])
export type HostBrowserRequest = z.infer<typeof HostBrowserRequestSchema>
export const HostBrowserLeaseSchema = z.strictObject({
  endpoint: z.string().regex(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/),
  marker: z.string().startsWith('about:blank#'),
  tabId: z.number().int().positive(),
  existing: z.boolean().optional(),
})

export const BrowserAttachSchema = z.strictObject({
  tabId: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      '侧栏标签数字 ID，来自 browser.tabs；省略则连接用户当前选中的标签，不刷新或跳转。',
    ),
})
export const BrowserTabsSchema = z.strictObject({})
export const BrowserTabsResultSchema = z.strictObject({
  activeTabId: z.number().int().positive().nullable(),
  tabs: z.array(
    z.strictObject({
      tabId: z.number().int().positive(),
      title: z.string(),
      url: z.string().nullable(),
      control: z.enum(['user', 'agent', 'paused']),
    }),
  ),
})
export type HostBrowserLease = z.infer<typeof HostBrowserLeaseSchema>
export const HostBrowserControlSchema = z.strictObject({
  lease: z.uuid(),
  paused: z.boolean(),
})
