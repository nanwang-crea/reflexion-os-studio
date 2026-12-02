import type {
  PluginRecord,
  SkillPrepared,
  SkillResourceReadOptions,
  SkillSaveParams,
  SkillLocalInstallInput,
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
  }>
  installLocal(
    input: SkillLocalInstallInput,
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
