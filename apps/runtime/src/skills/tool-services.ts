import type {
  PluginRecord,
  SkillPrepared,
  SkillResourceReadOptions,
  SkillSaveParams,
  SkillLocalInstallInput,
  SkillLocalUpdateInput,
  PluginPackageManifest,
} from '@reflexion-os-studio/contracts'

/** Capability injection keeps agent execution independent of plugin lifecycle ownership. */
export interface SkillToolServices {
  previewLocal(
    input: SkillLocalInstallInput,
    projectId: string | null,
    signal: AbortSignal,
  ): Promise<{
    manifest: PluginPackageManifest
    installed: PluginRecord | null
    warnings: string[]
  }>
  installLocal(
    input: SkillLocalInstallInput,
    projectId: string | null,
    signal: AbortSignal,
  ): Promise<PluginRecord>
  updateLocal(
    input: SkillLocalUpdateInput,
    projectId: string | null,
    signal: AbortSignal,
  ): Promise<PluginRecord>
  save(input: SkillSaveParams): Promise<PluginRecord>
  prepare(
    skillId: string,
    projectId: string | null,
    runId: string,
    resource?: string,
    options?: SkillResourceReadOptions,
  ): SkillPrepared
  releaseRun(runId: string): void
}
