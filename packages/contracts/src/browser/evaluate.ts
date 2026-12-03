import { z } from 'zod'
import { AgentBrowserPageSchema } from './agent.js'

export const BrowserEvaluateSchema = z.strictObject({
  page: AgentBrowserPageSchema,
  script: z
    .string()
    .min(1)
    .max(100000)
    .describe(
      '在当前网页执行的异步函数体；使用 return 返回结果，支持完整 JavaScript、DOM 和 await。不提供 Node 或 Playwright page 对象。',
    ),
  timeoutMs: z.number().int().min(100).max(60000).default(15000),
})
export const BrowserEvaluateResultSchema = z.strictObject({
  value: z.string().max(32000),
  truncated: z.boolean(),
})
export const BrowserEvaluateJsonSchema = z.toJSONSchema(BrowserEvaluateSchema, {
  io: 'input',
  override: ({ jsonSchema }) => {
    delete jsonSchema.format
  },
})
