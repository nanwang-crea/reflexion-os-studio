import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { PluginPackageError, packageSourceError } from './package-error.js'
import { assertRegularPackageFile, walkPackageTree } from './package-tree.js'
export { isSupportedPluginRootEntry } from './package-tree.js'
import { join, resolve } from 'node:path'
import {
  PluginPackageManifestSchema,
  PROTOCOL_VERSION,
  compareSemVer,
  skillManifestFromPackage,
  type PluginPackageManifest,
} from '@reflexion-os-studio/contracts'
import type { SkillDefinition } from '../skills/types.js'
import { manifestFromStandardSkill } from './standard-skill.js'

const MAX_SKILL_INSTRUCTION_BYTES = 100 * 1024

export interface LoadedSkillPackage {
  manifest: PluginPackageManifest
  definition: SkillDefinition
}

export function resolvePackageDirectory(path: string): string {
  const absolute = resolve(path)
  try {
    const info = lstatSync(absolute)
    if (info.isSymbolicLink())
      throw new PluginPackageError(
        'symbolic_link',
        'symlinks are not allowed，请选择实际技能目录',
      )
    if (info.isDirectory()) return absolute
    throw new PluginPackageError('invalid_source', '请选择完整技能目录')
  } catch (error) {
    packageSourceError(error)
  }
}

export function inspectPackage(
  directory: string,
  onWarning?: (warning: string) => void,
): PluginPackageManifest {
  const manifestPath = join(directory, 'plugin.json')
  const skillPath = join(directory, 'SKILL.md')
  try {
    walkPackageTree(directory, { onWarning })
    if (!existsSync(skillPath))
      throw new PluginPackageError(
        'missing_entry',
        'SKILL.md is missing，请在技能包根目录添加 SKILL.md',
        'SKILL.md',
      )
    const manifest = existsSync(manifestPath)
      ? parsePackageManifest(manifestPath)
      : manifestFromStandardSkill(directory, onWarning)
    assertCompatible(manifest.compatibility.protocol)
    if (manifest.type !== 'skill')
      throw new PluginPackageError(
        'invalid_manifest',
        '当前仅支持安装 Skill 类型的包',
        'plugin.json',
      )
    assertRegularPackageFile(skillPath, 'SKILL.md')
    parseSkillInstructions(readFileSync(skillPath, 'utf8'), onWarning)
    return manifest
  } catch (error) {
    packageSourceError(error)
  }
}

function parsePackageManifest(path: string): PluginPackageManifest {
  assertRegularPackageFile(path, 'plugin.json')
  const source = readFileSync(path, 'utf8')
  let data: unknown
  try {
    data = JSON.parse(source)
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    throw new PluginPackageError(
      'invalid_manifest',
      '请修复 JSON 格式后重新预览',
      'plugin.json',
    )
  }
  const result = PluginPackageManifestSchema.safeParse(data)
  if (!result.success)
    throw new PluginPackageError(
      'invalid_manifest',
      '请核对 plugin.json 的标识、版本、入口和其他必填字段',
      'plugin.json',
    )
  return result.data
}

export function loadSkillPackage(directory: string): LoadedSkillPackage {
  const manifest = inspectPackage(directory)
  const instructions = parseSkillInstructions(
    readFileSync(join(directory, manifest.entry), 'utf8'),
  )
  return {
    manifest,
    definition: {
      manifest: skillManifestFromPackage(manifest),
      instructions,
    },
  }
}

export function packageManifestForBuiltin(
  definition: SkillDefinition,
): PluginPackageManifest {
  const tools = definition.manifest.tools
  const writesWorkspace = tools.some((tool) =>
    [
      'file.write',
      'file.write_stream',
      'file.edit',
      'file.delete',
      'file.move',
      'file.mkdir',
    ].includes(tool),
  )
  const readsWorkspace = tools.some(
    (tool) => tool.startsWith('file.') || tool.startsWith('workspace.'),
  )
  return PluginPackageManifestSchema.parse({
    manifestVersion: 1,
    id: definition.manifest.id,
    name: definition.manifest.name,
    version: definition.manifest.version,
    description: definition.manifest.description,
    type: 'skill',
    entry: 'SKILL.md',
    compatibility: { protocol: '^1.3' },
    capabilities: ['skill.instructions'],
    permissions: {
      filesystem: writesWorkspace
        ? 'workspace-write'
        : readsWorkspace
          ? 'workspace-read'
          : 'none',
      network: tools.includes('web.fetch'),
      shell: tools.includes('shell.execute'),
    },
    skill: {
      tools,
      argumentHint: definition.manifest.argumentHint,
      whenToUse: definition.manifest.whenToUse,
      license: definition.manifest.license,
      metadata: definition.manifest.metadata,
    },
  })
}

export const compareVersions = compareSemVer

function parseSkillInstructions(
  source: string,
  onWarning?: (warning: string) => void,
): string {
  const frontmatter = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n([\s\S]*)|$)/.exec(
    source,
  )
  const instructions = (frontmatter ? (frontmatter[1] ?? '') : source).trim()
  if (instructions === '')
    throw new PluginPackageError(
      'invalid_instructions',
      'skill instructions must not be empty，请补齐技能正文',
      'SKILL.md',
    )
  if (Buffer.byteLength(instructions, 'utf8') <= MAX_SKILL_INSTRUCTION_BYTES) {
    return instructions
  }
  onWarning?.('SKILL.md instructions exceed 100KB and will be truncated')
  return Buffer.from(instructions, 'utf8')
    .subarray(0, MAX_SKILL_INSTRUCTION_BYTES)
    .toString('utf8')
    .replace(/\uFFFD$/, '')
}

function assertCompatible(range: string): void {
  const current = normalizeProtocol(PROTOCOL_VERSION)
  const checks = range.startsWith('^')
    ? [
        { operator: '>=', version: normalizeProtocol(range.slice(1)) },
        {
          operator: '<',
          version: [normalizeProtocol(range.slice(1))[0] + 1, 0, 0],
        },
      ]
    : range.split(/\s+/).map((part) => {
        const match = /^(>=|>|<=|<|=)?(.+)$/.exec(part)
        if (!match) throw new Error(`invalid protocol range: ${range}`)
        return {
          operator: match[1] ?? '=',
          version: normalizeProtocol(match[2]),
        }
      })
  const compatible = checks.every(({ operator, version }) => {
    const difference = compareParts(current, version)
    if (operator === '>=') return difference >= 0
    if (operator === '>') return difference > 0
    if (operator === '<=') return difference <= 0
    if (operator === '<') return difference < 0
    return difference === 0
  })
  if (!compatible) {
    throw new PluginPackageError(
      'incompatible_protocol',
      `requires protocol ${range}; runtime is ${PROTOCOL_VERSION}`,
    )
  }
}

function normalizeProtocol(value: string): number[] {
  const parts = value.split('.').map(Number)
  return [parts[0], parts[1], parts[2] ?? 0]
}

function compareParts(left: number[], right: number[]): number {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index]
  }
  return 0
}
