import { z } from 'zod'

/** 用户文件树动作；只接受工作区相对路径，Rust 再校验实际落点。 */
export const WorkspaceFileMutationSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), path: z.string().min(1) }),
  z.object({ action: z.literal('mkdir'), path: z.string().min(1) }),
  z.object({ action: z.literal('delete'), path: z.string().min(1) }),
  z.object({
    action: z.literal('move'),
    path: z.string().min(1),
    to: z.string().min(1),
  }),
])
export type WorkspaceFileMutation = z.infer<typeof WorkspaceFileMutationSchema>
