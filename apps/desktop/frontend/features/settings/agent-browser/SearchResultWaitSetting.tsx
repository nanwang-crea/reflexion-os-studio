import { useEffect, useId, useState } from 'react'
import { AgentBrowserSearchResultWaitMsSchema } from '@reflexion-os-studio/contracts'

export function SearchResultWaitSetting({
  value,
  onSave,
}: {
  value: number
  onSave: (milliseconds: number) => void
}) {
  const id = useId()
  const [draft, setDraft] = useState(String(value / 1000))
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setDraft(String(value / 1000))
    setError(null)
  }, [value])
  function commit() {
    const seconds = Number(draft)
    const result = AgentBrowserSearchResultWaitMsSchema.safeParse(
      draft.trim() !== '' && seconds >= 0 && seconds <= 15
        ? Math.round(seconds * 1000)
        : NaN,
    )
    if (!result.success) {
      setError('请输入 0–15 秒，精确到毫秒。')
      return
    }
    setError(null)
    if (result.data !== value) onSave(result.data)
  }
  return (
    <div>
      <label className="browser-settings-field" htmlFor={id}>
        <span>搜索结果等待时间（秒）</span>
        <input
          id={id}
          type="number"
          min={0}
          max={15}
          step={0.001}
          value={draft}
          aria-invalid={error !== null}
          aria-describedby={`${id}-hint`}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              event.currentTarget.blur()
            }
          }}
        />
      </label>
      <p
        className={error ? 'settings-error' : 'hint'}
        id={`${id}-hint`}
        role={error ? 'alert' : undefined}
      >
        {error ??
          '默认 3.5 秒，可设为 0–15 秒。结果出现即继续；0 表示关闭额外结果等待。回车或移开焦点保存，从下一次页面读取生效，无需关闭当前标签。此时间是单次读取的搜索等待总预算，不含页面导航与快照耗时。'}
      </p>
    </div>
  )
}
