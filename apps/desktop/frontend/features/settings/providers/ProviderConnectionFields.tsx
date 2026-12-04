import { mediaKind } from '@reflexion-os-studio/runtime-client'
import { ProviderBasicFields } from './ProviderBasicFields'
import { ProviderHeadersEditor } from '../ProviderHeadersEditor'
import { ProviderConnectionTest } from '../ProviderConnectionTest'
import type { ComponentProps } from 'react'

export function ProviderConnectionFields({
  busy,
  ...props
}: ComponentProps<typeof ProviderBasicFields> & {
  busy: boolean
}): React.JSX.Element {
  const { draft, onChange } = props
  const kind = mediaKind(draft.apiFormat)
  const canTest =
    draft.apiFormat !== 'dashscope-happyhorse' &&
    (!kind || draft.endpointMode !== 'exact')
  return (
    <div className="provider-page-stack">
      <ProviderBasicFields {...props} />
      <details className="provider-disclosure">
        <summary>
          附加请求头
          {draft.headers.length > 0 && <span>{draft.headers.length} 项</span>}
        </summary>
        <ProviderHeadersEditor
          headers={draft.headers}
          onChange={(headers) => onChange({ headers })}
        />
      </details>
      {!canTest && (
        <p className="field-hint">保存后可在会话中验证该模型的生成请求。</p>
      )}
      {canTest && (
        <details className="provider-disclosure">
          <summary>连接诊断</summary>
          <ProviderConnectionTest draft={draft} busy={busy} />
        </details>
      )}
    </div>
  )
}
