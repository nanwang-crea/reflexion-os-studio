import { displayCommand } from '../agent/permissions/summaries.js'
import { lstatSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hasSensitivePathSegments } from '../agent/permissions/escalation.js'
import { PluginPackageError } from './package-error.js'

const MAX_ENTRIES = 2_000
const MAX_FILES = 1_000
const MAX_BYTES = 16 * 1024 * 1024
const ROOT_FILES = new Set(['plugin.json', 'SKILL.md'])
const ROOT_DIRECTORIES = new Set(['assets', 'references', 'scripts'])
const ROOT_METADATA = new Set(['.gitattributes', '.gitignore'])

export function isSupportedPluginRootEntry(name: string): boolean {
  return ROOT_FILES.has(name) || ROOT_DIRECTORIES.has(name)
}

export function assertRegularPackageFile(path: string, entry: string): number {
  const stat = lstatSync(path)
  if (stat.isSymbolicLink())
    throw new PluginPackageError(
      'symbolic_link',
      'symlinks are not allowed，技能包需要普通文件',
      entry,
    )
  if (!stat.isFile())
    throw new PluginPackageError(
      'unsupported_entry',
      '技能包需要普通文件',
      entry,
    )
  if (stat.nlink !== 1)
    throw new PluginPackageError(
      'hard_link',
      'hard links are not allowed，请在技能包内使用独立文件',
      entry,
    )
  if (stat.size > MAX_BYTES)
    throw new PluginPackageError(
      'package_limit',
      'plugin package exceeds size limits，单个文件不得超过 16 MiB',
      entry,
    )
  return stat.size
}

interface PackageTreeOptions {
  onWarning?: (warning: string) => void
  onEntry?: (source: string, parts: string[], directory: boolean) => void
}

/** Inspection and staging share the same entry policy and bounded tree walk. */
export function walkPackageTree(
  directory: string,
  options: PackageTreeOptions = {},
): void {
  const root = resolve(directory)
  const stat = lstatSync(root)
  if (stat.isSymbolicLink())
    throw new PluginPackageError(
      'symbolic_link',
      'symlinks are not allowed，请选择实际技能目录',
    )
  if (!stat.isDirectory())
    throw new PluginPackageError('invalid_source', '请选择完整技能目录')

  let entries = 0
  let files = 0
  let bytes = 0
  const walk = (current: string, parent: string[]): void => {
    for (const child of readdirSync(current, { withFileTypes: true })) {
      const parts = [...parent, child.name]
      const entry = parts.join('/')
      const atRoot = parent.length === 0
      if (++entries > MAX_ENTRIES)
        throw new PluginPackageError(
          'package_limit',
          'plugin package exceeds size limits，扫描条目不得超过 2000',
        )
      if (child.isSymbolicLink())
        throw new PluginPackageError(
          'symbolic_link',
          'symlinks are not allowed，技能包需要普通文件或目录',
          entry,
        )
      if (atRoot && child.isFile() && ROOT_METADATA.has(child.name)) {
        options.onWarning?.(`Skipped repository metadata: ${child.name}`)
        continue
      }
      if (child.name.startsWith('.') || hasSensitivePathSegments(child.name))
        throw new PluginPackageError(
          'forbidden_entry',
          'forbidden plugin package entry，请将隐藏或受限条目移出待安装的技能包',
          entry,
        )
      if (atRoot && !isSupportedPluginRootEntry(child.name)) {
        options.onWarning?.(
          `Skipped unsupported plugin root entry: ${displayCommand(child.name)}`,
        )
        continue
      }
      const path = join(current, child.name)
      if (child.isDirectory() && !(atRoot && ROOT_FILES.has(child.name))) {
        options.onEntry?.(path, parts, true)
        walk(path, parts)
        continue
      }
      if (!child.isFile() || (atRoot && ROOT_DIRECTORIES.has(child.name)))
        throw new PluginPackageError(
          'unsupported_entry',
          '技能包条目的类型不符合要求',
          entry,
        )
      bytes += assertRegularPackageFile(path, entry)
      if (++files > MAX_FILES || bytes > MAX_BYTES)
        throw new PluginPackageError(
          'package_limit',
          'plugin package exceeds size limits，文件不得超过 1000 个，合计不得超过 16 MiB',
        )
      options.onEntry?.(path, parts, false)
    }
  }
  walk(root, [])
}
