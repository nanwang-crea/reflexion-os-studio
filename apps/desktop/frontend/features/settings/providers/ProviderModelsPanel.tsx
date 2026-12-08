import { ModelRoutingFields } from './ModelRoutingFields'
import { ModelCapabilitiesFields } from './ModelCapabilitiesFields'
import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  ProviderModel,
  ProviderProfile,
  ModelPurpose,
  ModelRouting,
} from '@reflexion-os-studio/runtime-client'
import {
  formatFieldFeedbacks,
  modelPurposes,
  ModelRoutingSchema,
  validateCommandParams,
} from '@reflexion-os-studio/runtime-client'
import {
  configureProviderModel,
  deleteProviderModel,
  listProviderModels,
} from '../../../api/providers'
import { Select } from '../../../components/forms/Select'
import { ProviderParametersFields } from './ProviderParametersFields'
import { parseNumber, type Draft } from '../provider-form'

export type ModelDraft = Pick<
  Draft,
  | 'temperature'
  | 'maxTokens'
  | 'contextWindow'
  | 'contextBudget'
  | 'reasoningEffort'
> & {
  routingText: string
  reasoningMode: NonNullable<ProviderModel['reasoningMode']>
  thinkingSupported: boolean | null
  reasoningOptionsText: string
  reasoningEffortSupported: boolean
}

function draftFor(config?: ProviderModel): ModelDraft {
  return {
    routingText: config?.routing ? JSON.stringify(config.routing, null, 2) : '',
    reasoningMode: config?.reasoningMode ?? 'auto',
    thinkingSupported: config?.thinkingSupported ?? null,
    temperature: config?.temperature == null ? '' : String(config.temperature),
    maxTokens: config?.maxTokens == null ? '' : String(config.maxTokens),
    contextWindow:
      config?.contextWindow == null ? '' : String(config.contextWindow),
    contextBudget:
      config?.contextBudget == null ? '' : String(config.contextBudget),
    reasoningEffort: config?.reasoningEffort ?? '',
    reasoningOptionsText: (
      config?.reasoningOptions ?? [
        { label: '低', value: 'low' },
        { label: '中', value: 'medium' },
        { label: '高', value: 'high' },
      ]
    )
      .map((option) => `${option.label}=${option.value}`)
      .join('\n'),
    reasoningEffortSupported: config?.reasoningEffortSupported ?? false,
  }
}

export function ProviderModelsPanel({
  profile,
  onSaved,
}: {
  profile: ProviderProfile
  onSaved: () => Promise<void>
}): React.JSX.Element {
  const [configs, setConfigs] = useState<ProviderModel[]>([])
  const [filter, setFilter] = useState<ModelPurpose | 'all'>('all')
  const [model, setModel] = useState(profile.models[0] ?? '')
  const [drafts, setDrafts] = useState(() => new Map<string, ModelDraft>())
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const [savedModel, setSavedModel] = useState<string | null>(null)
  const onSavedRef = useRef(onSaved)
  onSavedRef.current = onSaved
  const providerId = profile.id
  const models = useMemo(
    () => [
      ...new Set([...profile.models, ...configs.map((config) => config.model)]),
    ],
    [profile.models, configs],
  )

  useEffect(() => {
    let active = true
    setLoaded(false)
    void listProviderModels(providerId)
      .then(({ models }) => {
        if (!active) return
        setConfigs(models)
        setLoaded(true)
      })
      .catch((caught) => {
        if (active)
          setError(caught instanceof Error ? caught.message : String(caught))
      })
    return () => {
      active = false
    }
  }, [providerId])

  const shownModels = models.filter(
    (item) =>
      filter === 'all' ||
      modelPurposes(
        profile,
        configs.find((config) => config.model === item)?.routing,
      ).includes(filter),
  )
  const setModelFilter = (value: string) => {
    const next = value as ModelPurpose | 'all'
    const available = models.filter(
      (item) =>
        next === 'all' ||
        modelPurposes(
          profile,
          configs.find((config) => config.model === item)?.routing,
        ).includes(next),
    )
    setFilter(next)
    if (!available.includes(model)) setModel(available[0] ?? '')
  }
  useEffect(() => {
    if (filter === 'all' && !models.includes(model)) setModel(models[0] ?? '')
  }, [models, model, filter])

  const config = configs.find((item) => item.model === model)
  const baseline = draftFor(config)
  const draft = drafts.get(model) ?? baseline
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline)
  const canChat = !draft.routingText.trim()
    ? modelPurposes(profile).includes('chat')
    : (() => {
        try {
          return (
            ModelRoutingSchema.safeParse(JSON.parse(draft.routingText)).data
              ?.chat !== undefined
          )
        } catch {
          return false
        }
      })()
  const disabled =
    busy ||
    !loaded ||
    !shownModels.includes(model) ||
    !profile.models.includes(model)
  const updateDraft = (patch: Partial<ModelDraft>) => {
    setDrafts((current) =>
      new Map(current).set(model, {
        ...(current.get(model) ?? baseline),
        ...patch,
      }),
    )
    setSavedModel(null)
    setError(null)
  }

  const reasoningOptions = draft.reasoningOptionsText
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const separator = line.indexOf('=')
      return separator < 0
        ? { label: line.trim(), value: line.trim() }
        : {
            label: line.slice(0, separator).trim(),
            value: line.slice(separator + 1).trim(),
          }
    })

  const persist = async (reset: boolean): Promise<void> => {
    if (busy || !loaded || !model) return
    let routing: ModelRouting | null = null
    if (!reset && draft.routingText.trim()) {
      try {
        routing = ModelRoutingSchema.parse(JSON.parse(draft.routingText))
      } catch (caught) {
        setError(
          caught instanceof SyntaxError
            ? '模型协议 JSON 格式无效'
            : '模型协议校验失败：' +
                (caught instanceof Error ? caught.message : String(caught)),
        )
        return
      }
    }
    const payload = {
      routing,
      providerId,
      model,
      reasoningMode: draft.reasoningMode,
      thinkingSupported: draft.thinkingSupported,
      temperature: parseNumber(draft.temperature, false),
      maxTokens: parseNumber(draft.maxTokens, true),
      contextWindow: parseNumber(draft.contextWindow, true),
      contextBudget: parseNumber(draft.contextBudget, true),
      reasoningEffort: draft.reasoningEffort || null,
      reasoningOptions,
      reasoningEffortSupported:
        canChat &&
        (routing?.chat ?? profile.apiFormat) !== 'anthropic' &&
        draft.reasoningEffortSupported,
    }
    const feedback = validateCommandParams('provider.model.configure', {
      requestId: 'preflight',
      ...payload,
    })
    if (!reset && feedback) {
      setError(formatFieldFeedbacks(feedback))
      return
    }
    setBusy(true)
    setError(null)
    setSavedModel(null)
    try {
      if (reset) await deleteProviderModel(providerId, model)
      else await configureProviderModel(payload)
      const result = await listProviderModels(providerId)
      setConfigs(result.models)
      setFilter('all')
      setDrafts((current) => {
        const next = new Map(current)
        next.delete(model)
        return next
      })
      await onSavedRef.current()
      setSavedModel(model)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  const refresh = async () => {
    setBusy(true)
    setError(null)
    try {
      const result = await listProviderModels(providerId, true)
      setConfigs(result.models)
      setWarning(result.warning ?? null)
      setLoaded(true)
      await onSavedRef.current()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="provider-page-stack">
      <div className="provider-section">
        <label className="field">
          按用途筛选
          <Select
            aria-label="按用途筛选模型"
            value={filter}
            disabled={!loaded || busy}
            onValueChange={setModelFilter}
          >
            <option value="all">全部</option>
            <option value="chat">对话</option>
            <option value="image">图片生成</option>
            <option value="video">视频生成</option>
          </Select>
        </label>
        <label className="field">
          模型
          <Select
            aria-label="配置模型"
            value={model}
            disabled={busy || !loaded}
            onValueChange={(value) => {
              setModel(value)
              setError(null)
            }}
          >
            {shownModels.length === 0 && <option value="">无匹配模型</option>}
            {shownModels.map((item) => (
              <option key={item} value={item}>
                {item}
                {' · ' +
                  modelPurposes(
                    profile,
                    configs.find((config) => config.model === item)?.routing,
                  )
                    .map(
                      (purpose) =>
                        ({ chat: '对话', image: '图片', video: '视频' })[
                          purpose
                        ],
                    )
                    .join(' / ')}
                {profile.models.includes(item) ? '' : '（已移出模型列表）'}
              </option>
            ))}
          </Select>
        </label>
        <p className="field-hint">修改仅应用于所选模型。</p>
      </div>
      <ModelRoutingFields
        key={model}
        value={draft.routingText}
        disabled={disabled}
        onChange={(routingText) => updateDraft({ routingText })}
      />
      {canChat && (
        <details className="provider-disclosure">
          <summary>思考能力</summary>
          <ModelCapabilitiesFields
            profile={profile}
            config={config}
            draft={draft}
            disabled={busy || !loaded}
            warning={warning}
            refreshDisabled={busy || (!loaded && error === null)}
            onRefresh={() => void refresh()}
            onChange={updateDraft}
          />
        </details>
      )}
      {canChat && (
        <details className="provider-disclosure">
          <summary>参数覆盖</summary>
          <ProviderParametersFields
            reasoningOptions={reasoningOptions}
            draft={draft}
            inherited
            disabled={busy || !loaded}
            reasoningDisabled={
              !draft.reasoningEffortSupported ||
              profile.apiFormat === 'anthropic'
            }
            onChange={updateDraft}
          />
        </details>
      )}
      <div className="form-actions provider-save">
        <button
          className="primary"
          disabled={disabled || !dirty}
          onClick={() => void persist(false)}
        >
          保存此模型
        </button>
        <button
          className="ghost"
          disabled={busy || !loaded || !model}
          onClick={() => void persist(true)}
        >
          清除模型覆盖
        </button>
        {savedModel === model && (
          <span className="saved" role="status">
            模型设置已更新
          </span>
        )}
        {error && (
          <span className="error" role="alert">
            {error}
          </span>
        )}
      </div>
    </section>
  )
}
