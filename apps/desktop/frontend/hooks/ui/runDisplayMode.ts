import { useEffect, useState } from 'react'

/**
 * 工作步骤显示档位（全局、持久化），完全对齐 DeepSeek Harness 的
 * TranscriptViewMode 四档与 presentation policy 能力组合：
 *
 * | 档位     | stepGrouping | liveProcessDetail | settledReasoningPreview | foldCompletedTurns |
 * | -------- | ------------ | ----------------- | ----------------------- | ------------------ |
 * | compact  | collapsed    | false             | false                   | true               |
 * | standard | collapsed    | true              | true                    | true               |
 * | detailed | history      | true              | true                    | true               |
 * | verbose  | none         | false             | true                    | false              |
 */
export type RunDisplayMode = 'compact' | 'standard' | 'detailed' | 'verbose'

/** 一组过程行如何呈现：全部折叠成组标题 / 仅历史轮次折叠 / 不平铺分组。 */
export type StepGrouping = 'collapsed' | 'history' | 'none'

export interface RunDisplayPolicy {
  mode: RunDisplayMode
  /** 已完成的轮次是否把过程折叠到整轮标题之后。 */
  foldCompletedTurns: boolean
  /** 组标题的折叠范围。 */
  stepGrouping: StepGrouping
  /** 组标题里是否显示正在运行的命令/路径/查询/思考摘要。 */
  liveProcessDetail: boolean
  /** 已结束的思考行是否在「思考」标题旁预览首行。 */
  settledReasoningPreview: boolean
}

const POLICIES: Record<RunDisplayMode, RunDisplayPolicy> = {
  compact: {
    mode: 'compact',
    foldCompletedTurns: true,
    stepGrouping: 'collapsed',
    liveProcessDetail: false,
    settledReasoningPreview: false,
  },
  standard: {
    mode: 'standard',
    foldCompletedTurns: true,
    stepGrouping: 'collapsed',
    liveProcessDetail: true,
    settledReasoningPreview: true,
  },
  detailed: {
    mode: 'detailed',
    foldCompletedTurns: true,
    stepGrouping: 'history',
    liveProcessDetail: true,
    settledReasoningPreview: true,
  },
  verbose: {
    mode: 'verbose',
    foldCompletedTurns: false,
    stepGrouping: 'none',
    liveProcessDetail: false,
    settledReasoningPreview: true,
  },
}

/** 档位的中文名与一句话说明（设置页与切换按钮共用）。 */
export const RUN_DISPLAY_MODES: {
  value: RunDisplayMode
  label: string
  description: string
}[] = [
  {
    value: 'compact',
    label: '极简',
    description: '过程全部折叠为一行标题，只留回答。',
  },
  {
    value: 'standard',
    label: '标准',
    description: '运行时显示当前动作，完成后展开可查看步骤摘要。',
  },
  {
    value: 'detailed',
    label: '详细',
    description: '运行中展开过程，完成后收起；展开可查看详细过程。',
  },
  {
    value: 'verbose',
    label: '完整',
    description: '全部轮次展开过程正文，不折叠。',
  },
]

const ORDER: RunDisplayMode[] = ['compact', 'standard', 'detailed', 'verbose']

export function policyFor(mode: RunDisplayMode): RunDisplayPolicy {
  return POLICIES[mode]
}

const STORAGE_KEY = 'chat.runDisplayMode'
let cached: RunDisplayMode | null = null
const listeners = new Set<() => void>()

/** 默认 detailed：运行中展开，完成后统一收起过程。 */
const DEFAULT_MODE: RunDisplayMode = 'detailed'

function normalize(value: string | null): RunDisplayMode {
  return ORDER.includes(value as RunDisplayMode)
    ? (value as RunDisplayMode)
    : DEFAULT_MODE
}

function readMode(): RunDisplayMode {
  if (cached !== null) return cached
  if (typeof window === 'undefined') return (cached = DEFAULT_MODE)
  try {
    cached = normalize(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    cached = DEFAULT_MODE
  }
  return cached
}

export function setRunDisplayMode(mode: RunDisplayMode): void {
  if (cached === mode) return
  cached = mode
  try {
    window.localStorage.setItem(STORAGE_KEY, mode)
  } catch {
    // 隐私模式/存储禁用时只在本次会话内生效。
  }
  for (const listener of listeners) listener()
}

/** 在四档之间循环：极简 → 标准 → 详细 → 完整 → 极简。 */
export function cycleRunDisplayMode(): void {
  const current = ORDER.indexOf(readMode())
  setRunDisplayMode(ORDER[(current + 1) % ORDER.length])
}

export function useRunDisplayMode(): RunDisplayMode {
  const [mode, setMode] = useState(readMode)
  useEffect(() => {
    const listener = (): void => setMode(readMode())
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])
  return mode
}

/** 当前档位对应的能力组合；随档位变化返回稳定对象。 */
export function useRunDisplayPolicy(): RunDisplayPolicy {
  return policyFor(useRunDisplayMode())
}

export function runDisplayModeLabel(mode: RunDisplayMode): string {
  return RUN_DISPLAY_MODES.find((item) => item.value === mode)?.label ?? mode
}
