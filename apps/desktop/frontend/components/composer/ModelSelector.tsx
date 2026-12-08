import {
  loadPurposeModelKey,
  savePurposeModelKey,
} from '../../hooks/session/model-selection-storage'
import type {
  ReasoningEffort,
  ProviderModel,
  ModelPurpose,
  MediaRoute,
  MediaImageInput,
  ApiFormat,
} from '@reflexion-os-studio/runtime-client'
import { Select } from '../forms/Select'
import { GroupedSelect } from '../forms/GroupedSelect'

export interface ComposerModelOption {
  key: string
  label: string
  group: string
  purpose?: ModelPurpose
  format?: ApiFormat
  route?: MediaRoute
  mediaInput?: MediaImageInput
  reasoningUnavailableReason?: string
  reasoningEffortSupported?: boolean
  reasoningOptions?: ProviderModel['reasoningOptions']
  defaultReasoningEffort?: ReasoningEffort | null
}

export interface ReasoningSelection {
  value: ReasoningEffort | null
  options: ProviderModel['reasoningOptions']
  unavailableReason?: string
  supported: boolean
  loading: boolean
  error: string | null
  onChange: (value: ReasoningEffort | null) => void
}

const PURPOSES: Record<ModelPurpose, string> = {
  chat: '对话',
  image: '图片生成',
  video: '视频生成',
}

export function ModelSelector(props: {
  options: ComposerModelOption[]
  selectedKey: string | null
  onModelChange: (key: string) => void
  reasoning?: ReasoningSelection
}): React.JSX.Element {
  const purposes = [
    ...new Set(props.options.map((option) => option.purpose ?? 'chat')),
  ]
  const active = props.options.find(({ key }) => key === props.selectedKey)
  const purpose = active?.purpose ?? 'chat'
  const groups = new Map<string, ComposerModelOption[]>()
  const select = (key: string) => {
    const target = props.options.find((option) => option.key === key)
    if (target) savePurposeModelKey(target.purpose ?? 'chat', key)
    props.onModelChange(key)
  }
  for (const option of props.options) {
    if (active && (option.purpose ?? 'chat') !== purpose) continue
    const options = groups.get(option.group) ?? []
    options.push(option)
    groups.set(option.group, options)
  }
  return (
    <span className="composer-model-cluster">
      {purposes.length > 1 && (
        <span className="composer-select model" title="模型用途">
          <Select
            aria-label="模型用途"
            value={purpose}
            onValueChange={(kind) => {
              const target = kind as ModelPurpose
              const options = props.options.filter(
                (option) => (option.purpose ?? 'chat') === target,
              )
              if (props.selectedKey)
                savePurposeModelKey(purpose, props.selectedKey)
              const remembered = loadPurposeModelKey(target)
              const chosen =
                options.find(({ key }) => key === remembered) ?? options[0]
              if (chosen) select(chosen.key)
            }}
          >
            {purposes.map((kind) => (
              <option key={kind} value={kind}>
                {PURPOSES[kind]}
              </option>
            ))}
          </Select>
        </span>
      )}
      <span className="composer-select model" title="当前使用的模型">
        <GroupedSelect
          aria-label={
            purpose === 'chat' ? '对话模型' : PURPOSES[purpose] + '模型'
          }
          groups={groups}
          value={props.selectedKey}
          onValueChange={select}
        />
      </span>
      {purpose === 'chat' && props.reasoning && (
        <span
          className="composer-select reasoning"
          title={
            props.reasoning.error ??
            (props.reasoning.supported
              ? '当前对话的思考强度'
              : (props.reasoning.unavailableReason ??
                '当前模型不支持调整思考强度'))
          }
        >
          <Select
            aria-label="对话思考强度"
            value={props.reasoning.value ?? ''}
            disabled={props.reasoning.loading || !props.reasoning.supported}
            onValueChange={(value) =>
              props.reasoning?.onChange(
                value === '' ? null : (value as ReasoningEffort),
              )
            }
          >
            <option value="">
              {props.reasoning.loading
                ? '加载中'
                : props.reasoning.error
                  ? '加载失败'
                  : !props.reasoning.supported
                    ? '自动'
                    : '默认'}
            </option>
            {props.reasoning.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </span>
      )}
    </span>
  )
}
