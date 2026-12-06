import { lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { resolveSkillSourcePath } from './source-path.js'
import type {
  PluginInstallSource,
  SkillLocalInstallInput,
} from '@reflexion-os-studio/contracts'
import type { Store } from '../../store/index.js'
import { hasSensitivePathSegments } from '../../agent/permissions/escalation.js'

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
    throw new Error('项目安装需要当前会话关联工作区')
  const canonical = resolveSkillSourcePath(input.path, workspace)
  if (directoryOnly && !lstatSync(canonical).isDirectory())
    throw new Error('更新技能需要完整目录，不能只选择 SKILL.md')
  // Bound the preflight as well as the existing installer traversal.
  let entries = 0
  let bytes = 0
  const check = (current: string): void => {
    if (++entries > 2000) throw new Error('plugin package exceeds size limits')
    if (hasSensitivePathSegments(current))
      throw new Error('forbidden plugin package entry')
    const stat = lstatSync(current)
    if (stat.isSymbolicLink()) throw new Error('symlinks are not allowed')
    if (stat.isDirectory()) {
      for (const entry of readdirSync(current)) check(join(current, entry))
    } else if (stat.isFile()) {
      if (stat.nlink !== 1) throw new Error('hard links are not allowed')
      bytes += stat.size
      if (bytes > 16 * 1024 * 1024)
        throw new Error('plugin package exceeds size limits')
    } else throw new Error('unsupported plugin entry')
  }
  check(canonical)
  return {
    source: 'local',
    path: canonical,
    installScope: input.scope,
    ...(input.scope === 'project' && projectId
      ? { installProjectId: projectId }
      : {}),
  }
}
