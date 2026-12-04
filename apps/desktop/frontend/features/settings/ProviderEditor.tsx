import { EmptyState } from '../../components/feedback/EmptyState'
import { useState } from 'react'
import {
  mediaKind,
  type ProviderProfile,
} from '@reflexion-os-studio/runtime-client'
import { configureProvider, deleteProvider } from '../../api/providers'
import type { ConfirmDialogState } from '../../components/ConfirmDialog'
import { ProviderConnectionFields } from './providers/ProviderConnectionFields'
import { ProviderModelsPanel } from './providers/ProviderModelsPanel'
import { ProviderParametersFields } from './providers/ProviderParametersFields'
import {
  draftFromProfile,
  EMPTY_DRAFT,
  preflightProviderSave,
  preflightProviderToggle,
  type Draft,
} from './provider-form'

interface ProviderEditorProps {
  /** 当前选中供应商；isNew 时必为 null。 */
  profile: ProviderProfile | null
  isNew: boolean
  onSaved: () => Promise<void>
  onCreated: (id: string) => void
  onDeleted: () => void
  confirm: (state: ConfirmDialogState) => Promise<boolean>
}

/**
 * 供应商表单与操作（保存/切换启用/删除/连接测试）。
 * 选择变化时重置表单；dirty 基于选中 profile 与草稿对比。
 * 校验规则与预检逻辑在 `provider-form.ts`，此处只负责视图与状态编排。
 */
export function ProviderEditor(props: ProviderEditorProps): React.JSX.Element {
  const [draft, setDraft] = useState<Draft>(() =>
    props.profile ? draftFromProfile(props.profile) : EMPTY_DRAFT,
  )
  const [section, setSection] = useState<'connection' | 'defaults' | 'model'>(
    'connection',
  )
  const [modelVisited, setModelVisited] = useState(false)
  const [showSecret, setShowSecret] = useState(false)
  const [busy, setBusy] = useState(false)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const { profile, isNew } = props
  const chatParameters = !mediaKind(draft.apiFormat)
  const hasModelOverrides =
    chatParameters && profile !== null && !mediaKind(profile.apiFormat)
  const visibleSection =
    (section === 'model' && !hasModelOverrides) ||
    (section === 'defaults' && !chatParameters)
      ? 'connection'
      : section
  const dirty =
    JSON.stringify(draft) !==
    JSON.stringify(profile ? draftFromProfile(profile) : EMPTY_DRAFT)

  const updateDraft = (patch: Partial<Draft>): void => {
    setSavedAt(null)
    setError(null)
    setDraft((current) => ({ ...current, ...patch }))
  }

  const saveDraft = async (): Promise<void> => {
    if (busy) return
    const preflight = preflightProviderSave(draft)
    if (!preflight.ok) {
      setError(preflight.error)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await configureProvider(preflight.payload)
      setDraft(draftFromProfile(result.profile))
      setSavedAt(new Date().toLocaleTimeString())
      setShowSecret(false)
      await props.onSaved()
      if (!draft.id) props.onCreated(result.profile.id)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  const toggleEnabled = async (): Promise<void> => {
    if (!profile || busy) return
    const preflight = preflightProviderToggle(profile, !profile.enabled)
    if (!preflight.ok) {
      setError(preflight.error)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await configureProvider(preflight.payload)
      setDraft((current) => ({ ...current, enabled: result.profile.enabled }))
      await props.onSaved()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  const removeProvider = async (): Promise<void> => {
    if (!profile || busy) return
    const confirmed = await props.confirm({
      title: '删除供应商？',
      message: `将删除“${profile.name}”及其本地配置。此操作无法撤销。`,
      confirmLabel: '删除供应商',
      danger: true,
    })
    if (!confirmed) return
    setBusy(true)
    setError(null)
    try {
      await deleteProvider(profile.id)
      props.onDeleted()
      setSavedAt(null)
      await props.onSaved()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  if (!profile && !isNew) {
    return (
      <div className="provider-empty">
        <EmptyState
          title="配置你的模型供应商"
          description="点击左侧“添加”配置服务地址、API Key 和模型；已有配置可从列表中选择。"
        />
      </div>
    )
  }

  return (
    <div className="detail-form">
      <div className="detail-head">
        {visibleSection === 'connection' ? (
          <input
            className="detail-name"
            aria-label="供应商名称"
            disabled={busy}
            value={draft.name}
            placeholder="供应商名称"
            onChange={(event) => updateDraft({ name: event.target.value })}
          />
        ) : (
          <h4 className="provider-current-name">
            {profile?.name ?? (draft.name || '新供应商')}
          </h4>
        )}
        <span className={`badge-state${draft.enabled ? ' on' : ''}`}>
          {draft.enabled ? '已启用' : '已禁用'}
        </span>
        {profile && visibleSection === 'connection' && (
          <>
            <button
              className="ghost"
              disabled={busy}
              onClick={() => void toggleEnabled()}
            >
              {profile.enabled ? '禁用' : '启用'}
            </button>
            <button
              className="danger-text provider-delete"
              disabled={busy}
              onClick={() => void removeProvider()}
            >
              删除
            </button>
          </>
        )}
      </div>

      {chatParameters && (
        <div
          className="provider-pages"
          role="group"
          aria-label="供应商配置范围"
        >
          <button
            type="button"
            aria-pressed={visibleSection === 'connection'}
            onClick={() => setSection('connection')}
          >
            连接与模型
          </button>
          <button
            type="button"
            aria-pressed={visibleSection === 'defaults'}
            onClick={() => setSection('defaults')}
          >
            供应商默认值
          </button>
          {hasModelOverrides && (
            <button
              type="button"
              aria-pressed={visibleSection === 'model'}
              onClick={() => {
                setModelVisited(true)
                setSection('model')
              }}
            >
              单模型覆盖
            </button>
          )}
        </div>
      )}

      <fieldset
        className="provider-fields"
        disabled={busy}
        hidden={visibleSection !== 'connection'}
      >
        <ProviderConnectionFields
          draft={draft}
          profile={profile}
          busy={busy}
          showSecret={showSecret}
          onToggleSecret={() => setShowSecret((current) => !current)}
          onChange={updateDraft}
        />
      </fieldset>

      {chatParameters && (
        <section
          className="provider-section"
          hidden={visibleSection !== 'defaults'}
        >
          <p className="field-hint">应用于该供应商下沿用默认值的模型。</p>
          <ProviderParametersFields
            draft={draft}
            apiFormat={draft.apiFormat}
            onChange={updateDraft}
            disabled={busy}
            reasoningDisabled={draft.apiFormat === 'anthropic'}
          />
        </section>
      )}

      {profile && !mediaKind(profile.apiFormat) && modelVisited && (
        <div hidden={visibleSection !== 'model'}>
          <ProviderModelsPanel profile={profile} onSaved={props.onSaved} />
        </div>
      )}

      <div
        className="form-actions provider-save"
        hidden={visibleSection === 'model'}
      >
        <button
          className="primary"
          disabled={busy || !dirty}
          onClick={() => void saveDraft()}
        >
          {busy ? '保存中…' : profile ? '保存供应商' : '创建供应商'}
        </button>
        {savedAt && (
          <span className="saved" role="status">
            已保存 {savedAt}
          </span>
        )}
        {error && (
          <span className="error" role="alert">
            {error}
          </span>
        )}
      </div>
    </div>
  )
}
