import { PluginPackageError } from '../plugins/package-error.js'
import { materializeBuiltinSkills } from './builtin/packages.js'
import { saveAuthoredSkill } from './authoring/save.js'
import { SkillResourceStager } from './resources/stager.js'
import type {
  SkillResourceReadOptions,
  SkillSaveParams,
} from '@reflexion-os-studio/contracts'
import { BUILTIN_SKILLS } from './builtin/index.js'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  PluginPackageManifestSchema,
  type PluginInstallSource,
  type PluginPackageManifest,
  type PluginRecord,
  type PluginTask,
} from '@reflexion-os-studio/contracts'
import { ResourceEventEmitter, type EventNotifier } from '../events.js'
import type { Store } from '../store/index.js'
import {
  loadSkillPackage,
  packageManifestForBuiltin,
} from '../plugins/package.js'
import { uninstallSkill } from './lifecycle/uninstall.js'
import { localInstallSource } from './lifecycle/local-source.js'
import type {
  SkillLocalInstallInput,
  SkillLocalUpdateInput,
} from '@reflexion-os-studio/contracts'
import { PluginPackageInstaller } from '../plugins/installer.js'
import { skillRoot } from './locations.js'
import { migrateSkillLocations } from './catalog/migration.js'
import { recoverPluginTransactions } from '../plugins/recovery.js'
import { PluginTaskManager } from '../plugins/tasks.js'
import { SkillRegistry } from './registry.js'

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/

/** Owns discovery and lifecycle for declarative skill plugins. */
export class SkillPluginService {
  private readonly resources = new SkillResourceStager()
  private readonly builtinPaths: Map<string, string>
  readonly registry: SkillRegistry
  readonly pluginsRoot: string
  private readonly emitters = new Map<string, ResourceEventEmitter>()
  private readonly builtinManifests = new Map<string, PluginPackageManifest>()
  private readonly installer: PluginPackageInstaller
  private readonly tasks: PluginTaskManager

  constructor(
    private readonly store: Store,
    dataDir: string,
    private readonly notify: EventNotifier,
  ) {
    this.registry = createBuiltinRegistry()
    for (const definition of BUILTIN_SKILLS) {
      const manifest = packageManifestForBuiltin(definition)
      this.builtinManifests.set(manifest.id, manifest)
    }
    this.pluginsRoot = join(dataDir, 'skills')
    skillRoot(this.store, this.pluginsRoot, null, true)
    this.builtinPaths = materializeBuiltinSkills(this.pluginsRoot)
    const builtinIds = new Set(this.builtinManifests.keys())
    migrateSkillLocations(
      this.store,
      join(dataDir, 'plugins'),
      this.pluginsRoot,
      builtinIds,
    )
    for (const { root } of this.discoveryRoots()) {
      if (existsSync(root)) recoverPluginTransactions(root, this.store)
    }
    this.installer = new PluginPackageInstaller(
      this.store,
      this.pluginsRoot,
      builtinIds,
      (projectId) => skillRoot(this.store, this.pluginsRoot, projectId, true),
    )
    this.tasks = new PluginTaskManager(this.installer, this.notify, (id) => {
      this.reloadRegistry()
      const plugin = this.store.plugins.get(id)
      if (plugin) this.emit(plugin)
    })
    this.rescan()
  }

  list(): PluginRecord[] {
    const now = new Date(0).toISOString()
    const builtins = [...this.builtinManifests.values()].map((manifest) => ({
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      description: manifest.description,
      kind: manifest.type,
      source: 'builtin' as const,
      sourceRef: null,
      scope: 'global' as const,
      projectId: null,
      status: 'enabled' as const,
      installPath: this.builtinPaths.get(manifest.id) ?? null,
      enabled: true,
      manifest,
      error: null,
      createdAt: now,
      updatedAt: now,
    }))
    return [...builtins, ...this.store.plugins.list()]
  }

  async save(input: SkillSaveParams): Promise<PluginRecord> {
    if (this.builtinManifests.has(input.id))
      throw new Error('内置 Skill 不能覆盖')
    const plugin = await saveAuthoredSkill(
      this.store,
      skillRoot(this.store, this.pluginsRoot, input.projectId, true),
      this.installer,
      input,
    )
    this.reloadRegistry()
    this.emit(plugin)
    return plugin
  }

  async installRoleSkill(
    directory: string,
    projectId: string | null,
  ): Promise<PluginRecord> {
    const plugin = await this.installer.install(
      {
        source: 'local',
        path: directory,
        installScope: projectId === null ? 'global' : 'project',
        ...(projectId ? { installProjectId: projectId } : {}),
      },
      {},
    )
    // The ZIP extraction directory is temporary, never persist it as an update source.
    try {
      const saved = this.store.plugins.upsert({ ...plugin, sourceRef: null })
      this.reloadRegistry()
      this.emit(saved)
      return saved
    } catch (error) {
      this.uninstall(plugin.id)
      throw error
    }
  }

  async previewLocal(
    input: SkillLocalInstallInput,
    projectId: string | null,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted()
    const warnings = new Set<string>()
    const result = await this.installer.preview(
      localInstallSource(this.store, input, projectId),
      { signal, onWarning: (warning) => warnings.add(warning) },
    )
    return { ...result, warnings: [...warnings] }
  }

  async installLocal(
    input: SkillLocalInstallInput,
    projectId: string | null,
    signal: AbortSignal,
  ): Promise<PluginRecord> {
    signal.throwIfAborted()
    const plugin = await this.installer.install(
      localInstallSource(this.store, input, projectId),
      { signal },
    )
    this.reloadRegistry()
    this.emit(plugin)
    return plugin
  }

  async updateLocal(
    input: SkillLocalUpdateInput,
    projectId: string | null,
    signal: AbortSignal,
  ): Promise<PluginRecord> {
    signal.throwIfAborted()
    const current = this.store.plugins.get(input.id)
    const targetProjectId = input.scope === 'project' ? projectId : null
    if (
      !current ||
      current.scope !== input.scope ||
      current.projectId !== targetProjectId
    )
      throw new PluginPackageError(
        'invalid_update_target',
        '指定范围内没有可更新的已安装 Skill，请核对已安装技能的 ID 和作用范围',
      )
    const source = localInstallSource(this.store, input, projectId, true)
    const plugin = await this.installer.updateFromSource(input.id, source, {
      signal,
    })
    this.reloadRegistry()
    this.emit(plugin)
    return plugin
  }

  prepare(
    skillId: string,
    projectId: string | null,
    runId: string,
    resource?: string,
    options?: SkillResourceReadOptions,
  ) {
    if (!this.registry.get(skillId, projectId))
      throw new Error('Skill 不可用或不属于当前项目')
    const plugin = this.builtinManifests.has(skillId)
      ? this.list().find(
          (item) => item.id === skillId && item.source === 'builtin',
        )
      : this.store.plugins.get(skillId)
    if (!plugin) throw new Error('该内置 Skill 没有外部资源包')
    return this.resources.prepare(
      plugin,
      skillRoot(this.store, this.pluginsRoot, plugin.projectId),
      runId,
      resource,
      options,
    )
  }
  releaseRun(runId: string): void {
    this.resources.releaseRun(runId)
  }
  dispose(): void {
    this.resources.dispose()
  }

  preview(source: PluginInstallSource): PluginTask {
    return this.tasks.startPreview(source)
  }

  install(source: PluginInstallSource): PluginTask {
    return this.tasks.startInstall(source)
  }

  update(id: string): PluginTask {
    return this.tasks.startUpdate(id)
  }

  listTasks(): PluginTask[] {
    return this.tasks.list()
  }

  cancelTask(id: string): PluginTask {
    return this.tasks.cancel(id)
  }

  projectDeleted(projectId: string): void {
    // DB records cascade on deletion; only workspace packages survive on disk.
    void projectId
    this.reloadRegistry()
  }

  toggle(id: string, enabled: boolean): PluginRecord {
    const current = this.store.plugins.get(id)
    if (!current) throw new Error(`external plugin not found: ${id}`)
    if (current.status === 'invalid') {
      throw new Error(`invalid plugin cannot be enabled: ${id}`)
    }
    const updated = this.store.plugins.setEnabled(id, enabled)
    if (!updated) throw new Error(`plugin not found: ${id}`)
    this.reloadRegistry()
    this.emit(updated)
    return updated
  }

  uninstall(id: string): boolean {
    const current = this.store.plugins.get(id)
    if (!current) return false
    uninstallSkill(this.store, this.pluginsRoot, current)
    this.reloadRegistry()
    this.emit(null, id)
    return true
  }

  rescan(): PluginRecord[] {
    const seen = new Set<string>()
    for (const { root, projectId } of this.discoveryRoots()) {
      if (!existsSync(root)) continue
      for (const entry of readdirSync(root, {
        withFileTypes: true,
      })) {
        if (entry.name === 'projects') continue
        if (!entry.isDirectory() || !ID_PATTERN.test(entry.name)) continue
        const installPath = join(root, entry.name)
        const existing = this.store.plugins.get(entry.name)
        if (existing && existing.projectId !== projectId) continue
        if (this.builtinManifests.has(entry.name)) continue
        seen.add(entry.name)
        try {
          const loaded = loadSkillPackage(installPath)
          if (loaded.manifest.id !== entry.name) {
            throw new Error('manifest id must match its directory name')
          }
          this.store.plugins.upsert({
            id: loaded.manifest.id,
            kind: loaded.manifest.type,
            version: loaded.manifest.version,
            name: loaded.manifest.name,
            description: loaded.manifest.description,
            source: existing?.source ?? 'local',
            sourceRef: existing?.sourceRef ?? installPath,
            scope: projectId === null ? 'global' : 'project',
            projectId: projectId,
            status: existing?.enabled === false ? 'disabled' : 'enabled',
            installPath,
            enabled: existing?.enabled ?? true,
            manifest: loaded.manifest,
            error: null,
          })
        } catch (error) {
          const manifest = existing?.manifest ?? invalidManifest(entry.name)
          this.store.plugins.upsert({
            id: entry.name,
            kind: manifest.type,
            version: manifest.version,
            name: manifest.name,
            description: manifest.description,
            source: existing?.source ?? 'local',
            sourceRef: existing?.sourceRef ?? installPath,
            scope: projectId === null ? 'global' : 'project',
            projectId: projectId,
            status: 'invalid',
            installPath,
            enabled: false,
            manifest,
            error: error instanceof Error ? error.message : String(error),
          })
        }
      }
    }
    for (const plugin of this.store.plugins.list()) {
      if (plugin.kind !== 'skill' || seen.has(plugin.id)) continue
      this.store.plugins.upsert({
        ...plugin,
        status: 'invalid',
        enabled: false,
        error: 'plugin directory is missing',
      })
    }
    this.reloadRegistry()
    return this.list()
  }

  private discoveryRoots() {
    const roots = [{ projectId: null as string | null, root: this.pluginsRoot }]
    for (const project of this.store.projects.list()) {
      try {
        roots.push({
          projectId: project.id,
          root: skillRoot(this.store, this.pluginsRoot, project.id),
        })
      } catch {
        continue
      }
    }
    return roots
  }

  private reloadRegistry(): void {
    this.registry.clearExternal()
    for (const plugin of this.store.plugins.list()) {
      if (!plugin.enabled || plugin.status !== 'enabled') continue
      if (plugin.kind !== 'skill' || plugin.installPath === null) continue
      try {
        this.registry.registerExternal(
          loadSkillPackage(plugin.installPath).definition,
          { scope: plugin.scope, projectId: plugin.projectId },
        )
      } catch (error) {
        process.stderr.write(
          `[runtime] skill plugin ${plugin.id} could not be loaded: ${String(error)}\n`,
        )
      }
    }
  }

  private emit(plugin: PluginRecord | null, id = plugin?.id ?? ''): void {
    let emitter = this.emitters.get(id)
    if (!emitter) {
      emitter = new ResourceEventEmitter(
        { scope: 'plugin', pluginId: id },
        this.notify,
      )
      this.emitters.set(id, emitter)
    }
    emitter.next({ type: 'plugin.changed', pluginId: id, plugin })
  }
}

function invalidManifest(id: string): PluginPackageManifest {
  return PluginPackageManifestSchema.parse({
    manifestVersion: 1,
    id,
    name: id,
    version: '0.0.0',
    description: 'Invalid skill plugin',
    type: 'skill',
    entry: 'SKILL.md',
    compatibility: { protocol: '^1.3' },
    capabilities: ['skill.instructions'],
    permissions: { filesystem: 'none', network: false, shell: false },
    skill: { tools: [], argumentHint: null },
  })
}

function createBuiltinRegistry(): SkillRegistry {
  const registry = new SkillRegistry()
  for (const skill of BUILTIN_SKILLS) registry.register(skill)
  return registry
}
