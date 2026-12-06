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
    throw new Error('请选择本机 Skill 路径')
  if (!isAbsolute(path)) {
    if (win32.isAbsolute(path) || /^[a-z]:/i.test(path) || !workspace)
      throw new Error('请提供当前平台的绝对路径，或当前项目相对路径')
    path = resolve(workspace, path)
  }
  if (touchesSensitive(path)) throw new Error('不能从敏感路径安装 Skill')
  if (lstatSync(path).isSymbolicLink())
    throw new Error('symlinks are not allowed')
  const canonical = realpathSync(path)
  if (touchesSensitive(canonical)) throw new Error('不能从敏感路径安装 Skill')
  return canonical
}
