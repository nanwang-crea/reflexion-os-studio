import {
  happyHorseMode,
  mediaControls,
  mediaKind,
  type ApiFormat,
  type MediaOptionKey,
  type MediaOptions,
  type MediaRoute,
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
  route,
  onChange,
}: {
  format: ApiFormat
  model: string
  options?: MediaOptions
  route?: MediaRoute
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
        {controls.length > 0 || route?.parameters?.length ? (
          <button
            type="button"
            className="ghost"
            disabled={
              !controls.some(({ key }) => options?.[key]) &&
              !Object.keys(options?.parameters ?? {}).length
            }
            onClick={() => onChange({})}
          >
            恢复默认
          </button>
        ) : null}
      </header>
      {controls.length === 0 && !route?.parameters?.length && (
        <p>此适配器没有为所选模型提供可调参数。</p>
      )}
      {mode === 'i2v' && <p>请在消息中附一张首帧图片，视频会沿用首帧比例。</p>}
      {route?.imageSlots === 'frames' && (
        <p>将首帧、尾帧按顺序添加到消息附件。只添加一张时用作首帧。</p>
      )}
      <div className="media-settings-fields">
        {route?.parameters?.map(({ key, label, choices }) => (
          <label key={key} className="media-settings-field">
            {label}
            <Select
              aria-label={label}
              value={options?.parameters?.[key] ?? ''}
              onValueChange={(value) => {
                const parameters = { ...options?.parameters }
                if (value) parameters[key] = value
                else delete parameters[key]
                onChange({ ...options, parameters })
              }}
            >
              <option value="">模型默认</option>
              {choices.map((choice) => (
                <option key={choice} value={choice}>
                  {choice}
                </option>
              ))}
            </Select>
          </label>
        ))}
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
