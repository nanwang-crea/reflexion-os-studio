import type {
  ApiFormat,
  ProviderProfile,
} from '@reflexion-os-studio/runtime-client'
import { EyeIcon, PlusIcon } from '../../../ui/icons'
import { Select } from '../../../components/forms/Select'
import type { Draft } from '../provider-form'

/** 供应商“基本配置”：名称之外最常改的 Base URL、Key 与模型列表。 */
export function ProviderBasicFields(props: {
  draft: Draft
  profile: ProviderProfile | null
  showSecret: boolean
  onToggleSecret: () => void
  onChange: (patch: Partial<Draft>) => void
}): React.JSX.Element {
  const { draft, profile, showSecret, onChange } = props
  const updateDraft = onChange
  const exact = draft.endpointMode === 'exact'
  const versionBase = exact && looksLikeVersionBase(draft.baseUrl)
  return (
    <section className="provider-section">
      <div className="provider-connection-grid">
        <label className="field">
          地址模式
          <Select
            value={draft.endpointMode}
            onValueChange={(value) =>
              updateDraft({
                endpointMode: value === 'exact' ? 'exact' : 'base',
              })
            }
          >
            <option value="base">基础地址</option>
            <option value="exact">完整端点</option>
          </Select>
        </label>

        <label className="field">
          请求协议
          <Select
            value={draft.apiFormat}
            onValueChange={(value) =>
              updateDraft({ apiFormat: value as ApiFormat })
            }
          >
            <option value="openai-chat">OpenAI Chat Completions</option>
            <option value="openai-responses">OpenAI Responses</option>
            <option value="anthropic">Anthropic Messages</option>
            <option value="openai-images">OpenAI 兼容图片生成</option>
            <option value="openai-videos">OpenAI 兼容视频生成</option>
            <option value="dashscope-happyhorse">阿里云百炼 HappyHorse</option>
          </Select>
        </label>
      </div>
      <label className="field">
        {exact ? '完整请求地址' : 'API 基础地址'}
        <input
          type="url"
          value={draft.baseUrl}
          placeholder={
            exact
              ? 'https://example.com/gateway/inference'
              : draft.apiFormat === 'dashscope-happyhorse'
                ? 'https://dashscope.aliyuncs.com'
                : 'https://api.openai.com/v1'
          }
          onChange={(event) => updateDraft({ baseUrl: event.target.value })}
        />
      </label>
      <p className="field-hint">
        {exact
          ? '按填写的地址发送，可带查询参数。请求协议决定请求和响应的格式。'
          : '按所选协议补全接口路径。'}
      </p>
      {versionBase && (
        <p className="field-hint" role="status">
          此地址以 API
          版本号结尾。若服务商提供的是基础地址，请切换到「基础地址」。
        </p>
      )}

      <label className="field">
        API Key
        <div className="secret-row">
          <input
            type={showSecret ? 'text' : 'password'}
            placeholder={profile ? '已配置（输入可覆盖）' : 'sk-…'}
            value={draft.secret}
            onChange={(event) => updateDraft({ secret: event.target.value })}
          />
          <button
            className="icon-btn"
            title={showSecret ? '隐藏' : '显示'}
            onClick={props.onToggleSecret}
          >
            <EyeIcon />
          </button>
        </div>
      </label>
      <p className="field-hint">
        {profile ? '留空沿用已保存的密钥。' : '密钥保存在本机。'}
      </p>

      <div className="field-label">模型列表</div>
      <div className="model-rows">
        {draft.models.map((model, index) => (
          <div className="model-row" key={index}>
            <input
              aria-label={'模型 ID ' + (index + 1)}
              value={model}
              placeholder={
                draft.apiFormat === 'dashscope-happyhorse'
                  ? '例如 happyhorse-1.1-i2v'
                  : '模型 ID，例如 glm-4.7'
              }
              onChange={(event) => {
                const next = [...draft.models]
                next[index] = event.target.value
                updateDraft({ models: next })
              }}
            />
            {draft.models.length > 1 && (
              <button
                className="icon-btn"
                title="移除模型"
                onClick={() =>
                  updateDraft({
                    models: draft.models.filter((_, inner) => inner !== index),
                  })
                }
              >
                ×
              </button>
            )}
          </div>
        ))}
      </div>
      <button
        className="ghost add-model"
        onClick={() => updateDraft({ models: [...draft.models, ''] })}
      >
        <PlusIcon />
        添加模型
      </button>
    </section>
  )
}

function looksLikeVersionBase(address: string): boolean {
  try {
    return /\/v\d+\/?$/i.test(new URL(address.trim()).pathname)
  } catch {
    return false
  }
}
