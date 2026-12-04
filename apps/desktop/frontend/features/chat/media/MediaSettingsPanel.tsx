import {
  happyHorseMode,
  mediaControls,
  mediaKind,
  type ApiFormat,
  type MediaOptionKey,
  type MediaOptions,
} from '@reflexion-os-studio/runtime-client'
import { Select } from '../../../components/forms/Select'
import './media-settings.css'

const LABELS: Record<MediaOptionKey, string> = {
  size: '尺寸',
  quality: '画质',
  outputFormat: '输出格式',
  count: '生成张数',
  seconds: '时长',
  resolution: '分辨率',
  ratio: '画面比例',
}
const QUALITIES: Record<string, string> = {
  low: '低',
  medium: '中',
  high: '高',
  standard: '标准',
  hd: '高清',
}

export function MediaSettingsPanel({
  format,
  model,
  options,
  onChange,
}: {
  format: ApiFormat
  model: string
  options?: MediaOptions
  onChange: (options: MediaOptions) => void
}): React.JSX.Element {
  const controls = mediaControls(format, model)
  const kind = mediaKind(format)
  const mode =
    format === 'dashscope-happyhorse' ? happyHorseMode(model) : undefined
  return (
    <section
      className="media-settings"
      aria-label={kind === 'image' ? '图片参数' : '视频参数'}
    >
      <header className="media-settings-header">
        <div>
          <h2>{kind === 'image' ? '图片参数' : '视频参数'}</h2>
          <p title={model}>{model}</p>
        </div>
        {controls.length > 0 && (
          <button
            type="button"
            className="ghost"
            disabled={!controls.some(({ key }) => options?.[key])}
            onClick={() => onChange({})}
          >
            恢复默认
          </button>
        )}
      </header>
      {controls.length === 0 && <p>此适配器没有为所选模型提供可调参数。</p>}
      {mode === 'i2v' && <p>请在消息中附一张首帧图片，视频会沿用首帧比例。</p>}
      <div className="media-settings-fields">
        {controls.map(({ key, choices }) => {
          const selected = options?.[key] ?? ''
          return (
            <label key={key} className="media-settings-field">
              {LABELS[key]}
              <Select
                aria-label={LABELS[key]}
                value={
                  choices.includes(selected) ? selected : 'provider-default'
                }
                onValueChange={(value) => {
                  const next = { ...options }
                  if (value === 'provider-default') delete next[key]
                  else next[key] = value
                  onChange(next)
                }}
              >
                <option value="provider-default">模型默认</option>
                {choices.map((value) => (
                  <option key={value} value={value}>
                    {key === 'seconds'
                      ? value + ' 秒'
                      : key === 'quality'
                        ? (QUALITIES[value] ?? value)
                        : value}
                  </option>
                ))}
              </Select>
            </label>
          )
        })}
      </div>
    </section>
  )
}
