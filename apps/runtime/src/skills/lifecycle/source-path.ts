import {
  PluginPackageError,
  packageSourceError,
} from '../../plugins/package-error.js'
import { lstatSync, realpathSync } from 'node:fs'
import { isAbsolute, join, resolve, win32 } from 'node:path'
import { homedir } from 'node:os'
import { touchesSensitive } from '../../agent/permissions/escalation.js'

export function resolveSkillSourcePath(
  inputPath: string,
  workspace: string | null | undefined,
): string {
  let path = inputPath
  if (path === '~' || path.startsWith('~/') || path.startsWith('~\\'))
    path = join(homedir(), path.slice(2))
  if (/[\x00-\x1f\x7f]/.test(path) || /^[a-z]+:\/\//i.test(path))
    throw new PluginPackageError('invalid_source', '请选择本机 Skill 路径')
  if (!isAbsolute(path)) {
    if (win32.isAbsolute(path) || /^[a-z]:/i.test(path) || !workspace)
      throw new PluginPackageError(
        'invalid_source',
        '请提供当前平台的绝对路径，或当前项目相对路径',
      )
    path = resolve(workspace, path)
  }
  if (touchesSensitive(path))
    throw new PluginPackageError('invalid_source', '不能从敏感路径安装 Skill')
  try {
    if (lstatSync(path).isSymbolicLink())
      throw new PluginPackageError(
        'symbolic_link',
        'symlinks are not allowed，请选择实际技能来源',
      )
    const canonical = realpathSync(path)
    if (touchesSensitive(canonical))
      throw new PluginPackageError('invalid_source', '不能从敏感路径安装 Skill')
    return canonical
  } catch (error) {
    packageSourceError(error)
  }
}
