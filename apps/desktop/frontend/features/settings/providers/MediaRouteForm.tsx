import type { MediaRoute } from '@reflexion-os-studio/runtime-client'
import { Select } from '../../../components/forms/Select'

const MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const

export function MediaRouteForm({
  label,
  route,
  onChange,
}: {
  label: string
  route: MediaRoute
  onChange: (route: MediaRoute) => void
}) {
  const parameters = route.parameters ?? []
  return (
    <fieldset className="provider-section">
      <legend>{label}</legend>
      <label className="field">
        最多参考图
        <Select
          aria-label={label + '最多参考图'}
          value={String(route.maxImages)}
          onValueChange={(value) =>
            onChange({ ...route, maxImages: Number(value) })
          }
        >
          {Array.from(
            { length: route.imageSlots === 'frames' ? 3 : 5 },
            (_, index) => (
              <option key={index} value={String(index)}>
                {index}
              </option>
            ),
          )}
        </Select>
      </label>
      {route.maxImages > 0 && (
        <div role="group" aria-label={label + '参考图格式'}>
          {MIME_TYPES.map((type) => {
            const allowed = route.imageTypes ?? MIME_TYPES
            return (
              <label key={type}>
                <input
                  type="checkbox"
                  checked={allowed.includes(type)}
                  disabled={allowed.length === 1 && allowed.includes(type)}
                  onChange={(event) =>
                    onChange({
                      ...route,
                      imageTypes: event.target.checked
                        ? [...allowed, type]
                        : allowed.filter((item) => item !== type),
                    })
                  }
                />
                {type.slice(6).toUpperCase()}
              </label>
            )
          })}
        </div>
      )}
      {parameters.map((parameter, index) => (
        <label className="field" key={parameter.key}>
          {parameter.label}默认值
          <Select
            aria-label={label + parameter.label + '默认值'}
            value={parameter.default ?? ''}
            onValueChange={(value) => {
              const nextParameters = parameters.slice()
              nextParameters[index] = {
                ...parameter,
                default: value || undefined,
              }
              onChange({ ...route, parameters: nextParameters })
            }}
          >
            <option value="">由供应商决定</option>
            {parameter.choices.map((choice) => (
              <option key={choice} value={choice}>
                {choice}
              </option>
            ))}
          </Select>
        </label>
      ))}
    </fieldset>
  )
}
