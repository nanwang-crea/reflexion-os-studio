import type {
  ReasoningEffort,
  ProviderModel,
} from '@reflexion-os-studio/runtime-client'
import { Select } from '../../../components/forms/Select'
import type { Draft } from '../provider-form'

type ParametersDraft = Pick<
  Draft,
  | 'temperature'
  | 'maxTokens'
  | 'contextWindow'
  | 'contextBudget'
  | 'reasoningEffort'
>

const FIELDS = [
  {
    key: 'temperature',
    label: '温度',
    integer: false,
    placeholder: '服务端默认',
  },
  {
    key: 'maxTokens',
    label: '最大输出 tokens',
    integer: true,
    placeholder: '服务端默认',
  },
  {
    key: 'contextWindow',
    label: '上下文窗口 tokens',
    integer: true,
    placeholder: '保守默认预算',
  },
  {
    key: 'contextBudget',
    label: '上下文预算上限 tokens',
    integer: true,
    placeholder: '64000',
  },
] as const

export function ProviderParametersFields(props: {
  draft: ParametersDraft
  onChange: (patch: Partial<ParametersDraft>) => void
  apiFormat?: Draft['apiFormat']
  reasoningOptions?: ProviderModel['reasoningOptions']
  inherited?: boolean
  disabled?: boolean
  reasoningDisabled?: boolean
}): React.JSX.Element {
  return (
    <div className="provider-page-stack">
      <div className="sampling-grid">
        {FIELDS.map(({ key, label, integer, placeholder }) => (
          <label className="field" key={key}>
            {label}
            <input
              type="number"
              disabled={props.disabled}
              min={integer ? 1 : 0}
              max={integer ? undefined : 2}
              step={integer ? 1 : 0.1}
              value={props.draft[key]}
              placeholder={props.inherited ? '继承供应商默认值' : placeholder}
              onChange={(event) =>
                props.onChange({ [key]: event.target.value })
              }
            />
          </label>
        ))}
        {(!props.reasoningDisabled || props.draft.reasoningEffort) && (
          <label className="field">
            思考强度
            <Select
              aria-label="思考强度"
              value={props.draft.reasoningEffort}
              disabled={props.disabled || props.reasoningDisabled}
              onValueChange={(value) =>
                props.onChange({
                  reasoningEffort: value as ReasoningEffort | '',
                })
              }
            >
              <option value="">
                {props.inherited ? '继承供应商默认值' : '自动'}
              </option>
              {(
                props.reasoningOptions ?? [
                  { label: '低', value: 'low' },
                  { label: '中', value: 'medium' },
                  { label: '高', value: 'high' },
                ]
              ).map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </label>
        )}
      </div>
      <p className="field-hint">
        {props.inherited ? '留空继承供应商默认值。' : '留空使用默认值。'}
        {props.apiFormat === 'anthropic' && '最大输出留空使用 4096 tokens。'}
      </p>
    </div>
  )
}
