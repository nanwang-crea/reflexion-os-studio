import { realpathSync } from 'node:fs'
import { isAbsolute, relative, sep } from 'node:path'
import { resolveSkillSourcePath } from '../../skills/lifecycle/source-path.js'

const APPLICATION_TOOLS = {
  'history.query': { kind: 'history', planAllowed: true },
  'skill.preview_install': { kind: 'package', planAllowed: true },
  'skill.install': { kind: 'package' },
  'skill.update': { kind: 'package' },
  'skill.save': { kind: 'configuration' },
  'agent_team.create': { kind: 'configuration' },
  'agent_team.update': { kind: 'configuration' },
  'agent_team.delete': { kind: 'configuration' },
} as const

type ApplicationToolName = keyof typeof APPLICATION_TOOLS

export function isApplicationTool(name: string): name is ApplicationToolName {
  return Object.hasOwn(APPLICATION_TOOLS, name)
}

export function applicationToolAllowedInPlan(
  name: ApplicationToolName,
): boolean {
  const policy = APPLICATION_TOOLS[name]
  return 'planAllowed' in policy && policy.planAllowed
}

/** Application resources follow the same preset tiers as workspace operations. */
export interface ApplicationAccess {
  policy: 'read' | 'write' | 'delete' | 'ask'
  rule?: { key: string; label: string }
  source?: string
}

export function applicationAccess(
  name: string,
  args: Record<string, unknown>,
  workspace: string | null,
  projectId: string | null = null,
): ApplicationAccess | undefined {
  if (!isApplicationTool(name)) return undefined
  const { kind } = APPLICATION_TOOLS[name]
  const scope = args.scope
  if (kind === 'history') {
    if (scope !== 'project') return { policy: 'read' }
    return {
      policy: 'ask',
      ...(projectId === null
        ? {}
        : {
            rule: {
              key: JSON.stringify([name, projectId]),
              label: '读取当前项目的对话历史',
            },
          }),
    }
  }

  const project = scope === 'project' && Boolean(workspace)
  if (kind === 'configuration') {
    const destructive =
      name === 'agent_team.delete' ||
      (name === 'agent_team.update' &&
        Array.isArray(args.removeRoleIds) &&
        args.removeRoleIds.length > 0)
    return {
      policy: project ? (destructive ? 'delete' : 'write') : 'ask',
    }
  }

  if (typeof args.path !== 'string') return { policy: 'ask' }
  try {
    const source = resolveSkillSourcePath(args.path, workspace)
    const diff = workspace ? relative(realpathSync(workspace), source) : null
    const inside =
      diff !== null &&
      diff !== '..' &&
      !diff.startsWith('..' + sep) &&
      !isAbsolute(diff)
    return {
      source,
      policy:
        project && inside
          ? name === 'skill.preview_install'
            ? 'read'
            : 'write'
          : 'ask',
      rule: {
        key: JSON.stringify([name, scope, projectId, source, args.id]),
        label: `${scope === 'project' ? '当前项目' : '全局'} · ${source}${args.id ? ' · ' + args.id : ''}`,
      },
    }
  } catch {
    return { policy: 'ask' }
  }
}
