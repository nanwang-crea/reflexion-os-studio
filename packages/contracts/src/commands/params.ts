import { z } from 'zod'
import { MediaOptionsSchema } from '../providers/media-options.js'
import { MAX_MESSAGE_IMAGES } from '../images.js'
import { PermissionPresetSchema, ReasoningEffortSchema } from '../entities.js'
export const RequestIdSchema = z.string().min(1)
export type RequestId = z.infer<typeof RequestIdSchema>

export const PluginInstallParamsSchema = z.discriminatedUnion('source', [
  z.object({
    requestId: RequestIdSchema,
    source: z.literal('dir'),
    projectId: z.string().min(1),
    path: z.string().min(1),
    installScope: z.enum(['global', 'project']).optional(),
    installProjectId: z.string().min(1).optional(),
  }),
  z.object({
    requestId: RequestIdSchema,
    source: z.literal('local'),
    path: z.string().min(1),
    installScope: z.enum(['global', 'project']).optional(),
    installProjectId: z.string().min(1).optional(),
  }),
  z.object({
    requestId: RequestIdSchema,
    source: z.literal('git'),
    url: z.string().url(),
    installScope: z.enum(['global', 'project']).optional(),
    installProjectId: z.string().min(1).optional(),
  }),
])

export const MessageSendParamsSchema = z.object({
  requestId: RequestIdSchema,
  sessionId: z.string().min(1),
  content: z.string().min(1),
  attachmentAssetIds: z.array(z.string().min(1)).max(4).optional(),
  // Compatibility for clients that only sent images. New clients use attachmentAssetIds.
  imageAssetIds: z.array(z.string().min(1)).max(MAX_MESSAGE_IMAGES).optional(),
  // 不传则使用启用的 Provider 及其第一个模型。
  providerId: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  // 当前 UI 请求意图；只参与内存执行，不落 Run/Message。null 表示自动。
  reasoningEffort: ReasoningEffortSchema.nullable().optional(),
  mediaOptions: MediaOptionsSchema.optional(),

  // 本次发送的权限预设快照；缺省 workspace-read（保守回落，不静默扩大写权限）。
  permissionPreset: PermissionPresetSchema.optional(),
  // @deprecated 兼容一个协议版本：legacy `permissionMode`/`trusted` 双轨。
  // 新前端不再发送；Runtime 按下表映射（workspace/read-only→workspace-read、
  // trusted=true→workspace-full），冲突时新字段优先。下一协议版本删除。
  permissionMode: z.enum(['workspace', 'read-only']).optional(),
  trusted: z.boolean().optional(),
  // 显式激活的 Skill；内容以 /<skillId> 开头时也可隐式激活（显式优先）。
  skillId: z.string().min(1).optional(),
  // 用户显式指定本次根 Run 的默认子 Agent 模板；优先于模型在 task 中的选择。
  agentTemplateId: z.string().min(1).optional(),
})
export type ChatCommand = z.infer<typeof MessageSendParamsSchema>

/** 消息编辑重发命令参数。 */
export const MessageEditResendParamsSchema = z.object({
  requestId: RequestIdSchema,
  sessionId: z.string().min(1),
  messageId: z.string().min(1),
  content: z.string(),
  attachmentAssetIds: z.array(z.string().min(1)).max(4).optional(),
  // Compatibility for clients that only sent images. New clients use attachmentAssetIds.
  imageAssetIds: z
    .array(z.string().min(1))
    .max(MAX_MESSAGE_IMAGES)
    .describe('省略则保留原消息图片；显式数组替换图片集合，空数组移除全部图片')
    .optional(),
  // 可选覆盖 Provider/模型；运行参数从模型配置与 Provider 默认解析。
  providerId: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  reasoningEffort: ReasoningEffortSchema.nullable().optional(),
  mediaOptions: MediaOptionsSchema.optional(),
  permissionPreset: PermissionPresetSchema.optional(),
  skillId: z.string().min(1).optional(),
  agentTemplateId: z.string().min(1).optional(),
})
export type MessageEditResendParams = z.infer<
  typeof MessageEditResendParamsSchema
>

/** 消息编辑重发结果。 */
export const MessageEditResendResultSchema = z.object({
  queued: z.boolean(),
  messageId: z.string().min(1).nullable(),
  runId: z.string().min(1).nullable(),
  queueId: z.string().min(1).nullable(),
  position: z.number().int().nonnegative().nullable(),
})
export type MessageEditResendResult = z.infer<
  typeof MessageEditResendResultSchema
>

/**
 * 审批裁决：只接受 toolCallId + choiceId。choiceId 必须属于当前 pending
 * approval，Runtime 据此查服务端保存的真实 effect；旧的 decision + scope
 * 不再作为权威输入。
 */
export const ApprovalResolveParamsSchema = z.object({
  requestId: RequestIdSchema,
  toolCallId: z.string().min(1),
  choiceId: z.string().min(1),
})
export type ApprovalResolveCommand = z.infer<typeof ApprovalResolveParamsSchema>

export const RunCancelParamsSchema = z.object({
  requestId: RequestIdSchema,
  runId: z.string().min(1),
})
export type CancelCommand = z.infer<typeof RunCancelParamsSchema>

export const RunRetryParamsSchema = z.object({
  requestId: RequestIdSchema,
  runId: z.string().min(1),
  providerId: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  reasoningEffort: ReasoningEffortSchema.nullable().optional(),
  mediaOptions: MediaOptionsSchema.optional(),
  // 重试沿用用户当前档位（选择即生效）；缺省沿用原 Run 记录过的档位，
  // 仅在同进程无记录时才回落最窄日常档（旧调用/跨进程兜底）。
  permissionPreset: PermissionPresetSchema.optional(),
})
export type RunRetryParams = z.infer<typeof RunRetryParamsSchema>
