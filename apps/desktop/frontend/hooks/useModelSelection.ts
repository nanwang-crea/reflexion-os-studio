import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  ProviderProfile,
  ProviderModel,
  ReasoningEffort,
} from '@reflexion-os-studio/runtime-client'
import type { ComposerModelOption } from '../components/Composer'
import { listProviderModels } from '../api/providers'
import type { ReasoningSelection } from '../components/composer/ModelSelector'
import {
  modelOptionsFor,
  selectedEffort,
  type ReasoningChoice,
} from './session/model-selection'
import {
  loadReasoningChoice,
  loadSelectedModelKey,
  saveReasoningChoice,
  saveSelectedModelKey,
} from './session/model-selection-storage'
import { modelBindingKey } from './session/model-binding'
import type { SessionData } from '../api/sessions'

/**
 * 模型选择：从启用供应商派生可选模型（按供应商分组），并保证选中项始终
 * 有效（配置变更后自动回退到第一项）。打开会话时选择器同步为该会话最近
 * 一次 Run 实际使用的模型（每次发送都会在 Run 上记录 provider/model）；
 * 无 Run 或对应配置已失效时保留全局选择。
 */
export function useModelSelection(
  profiles: ProviderProfile[],
  sessionData: SessionData | null,
  activeSessionId: string | null,
): {
  modelOptions: ComposerModelOption[]
  reasoningSelection: ReasoningSelection
  requestedReasoningEffort?: ReasoningEffort | null
  selectedModelKey: string | null
  setSelectedModelKey: (key: string) => void
} {
  const [configs, setConfigs] = useState<ProviderModel[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedModelKey, setModelKey] = useState(loadSelectedModelKey)
  const [choice, setChoice] = useState<ReasoningChoice | null>(() =>
    selectedModelKey ? loadReasoningChoice(selectedModelKey) : null,
  )
  useEffect(() => {
    let active = true
    setLoading(true)
    setError(null)
    void Promise.all(
      profiles
        .filter((profile) => profile.enabled)
        .map((profile) => listProviderModels(profile.id)),
    )
      .then((results) => {
        if (active) setConfigs(results.flatMap((result) => result.models))
      })
      .catch((caught) => {
        if (active) {
          setConfigs([])
          setError(caught instanceof Error ? caught.message : String(caught))
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [profiles])
  const modelOptions = useMemo(
    () => modelOptionsFor(profiles, configs),
    [profiles, configs],
  )
  const setSelectedModelKey = useCallback((key: string) => {
    setModelKey(key)
    setChoice(loadReasoningChoice(key))
    saveSelectedModelKey(key)
  }, [])
  const selected = modelOptions.find(
    (option) => option.key === selectedModelKey,
  )
  const defaultValue = selectedEffort(selected, null)
  const value = selectedEffort(selected, choice)
  const onReasoningChange = useCallback(
    (value: ReasoningEffort | null) => {
      const next = { key: selectedModelKey, defaultValue, value }
      setChoice(next)
      saveReasoningChoice(next)
    },
    [selectedModelKey, defaultValue],
  )
  const supported =
    selected?.reasoningEffortSupported === true && !loading && error === null
  const reasoningSelection = {
    unavailableReason: selected?.reasoningUnavailableReason,
    value: supported ? value : null,
    options: selected?.reasoningOptions ?? [],
    supported,
    loading,
    error,
    onChange: onReasoningChange,
  }
  const syncedSessionRef = useRef<string | null>(null)

  useEffect(() => {
    // Empty options can be the bootstrap loading state; preserve the saved key
    // until profiles arrive instead of overwriting it before validation.
    if (modelOptions.length === 0 || loading) return
    if (
      selectedModelKey === null ||
      !modelOptions.some((option) => option.key === selectedModelKey)
    ) {
      setSelectedModelKey(modelOptions[0].key)
    }
  }, [loading, modelOptions, selectedModelKey, setSelectedModelKey])

  // 会话数据落地后做一次性同步；等待供应商列表加载完成（选项非空）才开始，
  // 避免在选项就绪前标记已同步、之后不再生效。会话中途手动换模型不受影响
  // （Run 结束刷新不会重新触发：同一会话只同步一次）。
  useEffect(() => {
    if (activeSessionId === null) {
      syncedSessionRef.current = null
      return
    }
    const session = sessionData?.session
    if (!session || session.id !== activeSessionId) return
    if (syncedSessionRef.current === activeSessionId) return
    if (modelOptions.length === 0 || loading) return
    syncedSessionRef.current = activeSessionId
    const runs = sessionData?.runs ?? []
    const lastRun = runs[runs.length - 1]
    if (!lastRun?.providerId || !lastRun.model) return
    const keys = [
      modelBindingKey(
        lastRun.providerId,
        lastRun.model,
        lastRun.mediaOptions?.purpose,
      ),
      modelBindingKey(lastRun.providerId, lastRun.model),
      modelBindingKey(lastRun.providerId, lastRun.model, 'chat'),
      modelBindingKey(lastRun.providerId, lastRun.model, 'image'),
      modelBindingKey(lastRun.providerId, lastRun.model, 'video'),
    ]
    const key = keys.find((candidate) =>
      modelOptions.some((option) => option.key === candidate),
    )
    if (
      key &&
      key !== selectedModelKey &&
      modelOptions.some((option) => option.key === key)
    ) {
      setSelectedModelKey(key)
    }
  }, [
    sessionData,
    loading,
    activeSessionId,
    modelOptions,
    selectedModelKey,
    setSelectedModelKey,
  ])

  return {
    modelOptions,
    selectedModelKey,
    setSelectedModelKey,
    reasoningSelection,
    requestedReasoningEffort: supported ? value : undefined,
  }
}
