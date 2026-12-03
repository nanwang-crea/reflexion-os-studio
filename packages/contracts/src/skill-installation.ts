import { z } from 'zod'

export const SkillLocalInstallInputSchema = z
  .object({
    path: z
      .string()
      .trim()
      .min(1)
      .max(4096)
      .describe(
        '本机 Skill 目录或 SKILL.md 的绝对路径，也可使用当前项目相对路径；不支持 URL。',
      ),
    scope: z.enum(['project', 'global']),
  })
  .strict()

export type SkillLocalInstallInput = z.infer<
  typeof SkillLocalInstallInputSchema
>
export const skillLocalInstallParameters = z.toJSONSchema(
  SkillLocalInstallInputSchema,
  { io: 'input' },
)

export const SkillLocalUpdateInputSchema = SkillLocalInstallInputSchema.extend({
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]*$/)
    .max(128),
})
export type SkillLocalUpdateInput = z.infer<typeof SkillLocalUpdateInputSchema>
export const skillLocalUpdateParameters = z.toJSONSchema(
  SkillLocalUpdateInputSchema,
  { io: 'input' },
)
