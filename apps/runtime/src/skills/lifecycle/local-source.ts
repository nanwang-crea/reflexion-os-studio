import { lstatSync } from 'node:fs'
import { PluginPackageError } from '../../plugins/package-error.js'
import { resolveSkillSourcePath } from './source-path.js'
import type {
  PluginInstallSource,
  SkillLocalInstallInput,
} from '@reflexion-os-studio/contracts'
import type { Store } from '../../store/index.js'

/** Package lifecycle boundary: validate before the installer reads any content. */
export function localInstallSource(
  store: Store,
  input: SkillLocalInstallInput,
  projectId: string | null,
  directoryOnly = false,
): PluginInstallSource {
  const workspace =
    projectId === null ? null : store.projects.get(projectId)?.folderPath
  if (input.scope === 'project' && !workspace)
    throw new PluginPackageError(
      'invalid_source',
      '项目安装需要当前会话关联工作区',
    )
  const canonical = resolveSkillSourcePath(input.path, workspace)
  if (directoryOnly && !lstatSync(canonical).isDirectory())
    throw new PluginPackageError(
      'invalid_source',
      '更新技能需要完整目录，不能只选择 SKILL.md',
    )
  return {
    source: 'local',
    path: canonical,
    installScope: input.scope,
    ...(input.scope === 'project' && projectId
      ? { installProjectId: projectId }
      : {}),
  }
}
