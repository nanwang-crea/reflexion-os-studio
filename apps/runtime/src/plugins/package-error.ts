import { displayCommand } from '../agent/permissions/summaries.js'

type PackageIssue =
  | 'invalid_source'
  | 'forbidden_entry'
  | 'symbolic_link'
  | 'hard_link'
  | 'unsupported_entry'
  | 'package_limit'
  | 'missing_entry'
  | 'invalid_manifest'
  | 'invalid_instructions'
  | 'incompatible_protocol'
  | 'id_conflict'
  | 'invalid_update_target'
  | 'invalid_skill_configuration'
  | 'resource_path_conflict'
  | 'stale_skill_version'

/** Expected input failures. Keep diagnostics free of file contents and host paths. */
export class PluginPackageError extends Error {
  readonly entry?: string

  constructor(
    readonly reason: PackageIssue,
    message: string,
    entry?: string,
  ) {
    const safeEntry = entry === undefined ? undefined : displayCommand(entry)
    super(safeEntry ? `${message}：${safeEntry}` : message)
    this.entry = safeEntry
  }
}

export function packageSourceError(error: unknown): never {
  if (error instanceof Error && 'code' in error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR')
      throw new PluginPackageError(
        'invalid_source',
        '技能来源路径不存在，请重新选择技能目录或 SKILL.md',
      )
    if (error.code === 'EACCES' || error.code === 'EPERM')
      throw new PluginPackageError(
        'invalid_source',
        '无法读取技能来源，请检查目录或文件的读取权限',
      )
  }
  throw error
}
