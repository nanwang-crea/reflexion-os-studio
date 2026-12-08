import { useRef, useState } from 'react'
import {
  MEDIA_PRESETS,
  ModelRoutingSchema,
} from '@reflexion-os-studio/runtime-client'
import { Select } from '../../../components/forms/Select'

const PRESETS = {
  seedream: '火山方舟 Seedream 生图',
  seedance: '火山方舟 Seedance 生视频',
  klingImage: '可灵图片生成',
  klingVideo: '可灵文生视频 / 首尾帧视频',
} as const

export function ModelRoutingFields({
  value,
  disabled,
  onChange,
}: {
  value: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [preset, setPreset] = useState('')
  return (
    <details className="provider-disclosure">
      <summary>用途与生成协议</summary>
      <div className="provider-page-stack">
        <label className="field">
          官方预设
          <Select
            aria-label="官方预设"
            value={preset}
            disabled={disabled}
            onValueChange={(next) => {
              setPreset(next)
              setError(null)
              if (Object.hasOwn(PRESETS, next))
                onChange(
                  JSON.stringify(
                    MEDIA_PRESETS[next as keyof typeof PRESETS],
                    null,
                    2,
                  ),
                )
            }}
          >
            <option value="">选用预设</option>
            {Object.entries(PRESETS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </Select>
        </label>
        <p className="field-hint">
          方舟的供应商地址填到 /api/v3，可灵填写 API
          域名。选择预设后可按该模型的文档修改参数和路径。
        </p>
        <div className="form-actions">
          <button
            type="button"
            className="ghost"
            disabled={disabled}
            onClick={() => fileInput.current?.click()}
          >
            导入 JSON
          </button>
          {value && (
            <button
              type="button"
              className="ghost"
              disabled={disabled}
              onClick={() => {
                setPreset('')
                setError(null)
                onChange('')
              }}
            >
              继承供应商协议
            </button>
          )}
        </div>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(event) => {
            const input = event.currentTarget
            const file = input.files?.[0]
            input.value = ''
            if (!file) return
            setError(null)
            if (file.size > 32768) {
              setError('JSON 配置文件最多 32 KiB')
              return
            }
            void file
              .text()
              .then((text) => {
                const config = ModelRoutingSchema.parse(JSON.parse(text))
                setPreset('')
                onChange(JSON.stringify(config, null, 2))
              })
              .catch(() =>
                setError('无法导入模型协议，请检查 JSON 格式、版本和字段'),
              )
          }}
        />
        <label className="field">
          模型协议 JSON
          <textarea
            rows={9}
            value={value}
            disabled={disabled}
            spellCheck={false}
            onChange={(event) => {
              setPreset('')
              onChange(event.currentTarget.value)
            }}
            maxLength={32768}
            placeholder="留空时继承供应商的默认协议"
          />
        </label>
        <p className="field-hint">
          配置保存到当前模型。鉴权仍使用供应商 API Key，请勿把密钥写进 JSON。
        </p>
        {error && (
          <span className="error" role="alert">
            {error}
          </span>
        )}
      </div>
    </details>
  )
}
