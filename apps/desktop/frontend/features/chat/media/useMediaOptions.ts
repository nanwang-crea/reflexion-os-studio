import { useCallback, useMemo, useState } from 'react'
import { mediaControls, mediaKind } from '@reflexion-os-studio/runtime-client'
import type {
  MediaOptions,
  ProviderProfile,
} from '@reflexion-os-studio/runtime-client'
import type { SessionData } from '../../../api/sessions'

export function useMediaOptions(
  profiles: ProviderProfile[],
  modelKey: string | null,
  sessionId: string | null,
  session: SessionData | null,
) {
  const [drafts, setDrafts] = useState<Record<string, MediaOptions>>({})
  const separator = modelKey?.indexOf('::') ?? -1
  const provider =
    separator > 0
      ? profiles.find(
          (profile) =>
            profile.id === modelKey?.slice(0, separator) && profile.enabled,
        )
      : undefined
  const format = provider?.apiFormat
  const model = modelKey?.slice(separator + 2) ?? ''
  const selected = provider?.models.includes(model) && mediaKind(format)
  const key = selected ? JSON.stringify([sessionId, modelKey]) : null
  const providerId = provider?.id
  const runs = session?.session?.id === sessionId ? session?.runs : undefined
  const saved = useMemo(() => {
    if (!runs || !providerId) return undefined
    for (let index = runs.length - 1; index >= 0; index--) {
      const run = runs[index]
      if (run.providerId === providerId && run.model === model)
        return run.mediaOptions
    }
    return undefined
  }, [runs, providerId, model])
  const onChange = useCallback(
    (options: MediaOptions) => {
      if (key) setDrafts((current) => ({ ...current, [key]: options }))
    },
    [key],
  )
  if (!key || !format || !modelKey) return undefined
  const requested = drafts[key] ?? saved
  const options = requested
    ? Object.fromEntries(
        mediaControls(format, model).flatMap(({ key, choices }) => {
          const value = requested[key]
          return value !== undefined && choices.includes(value)
            ? [[key, value]]
            : []
        }),
      )
    : undefined
  return {
    modelKey,
    model,
    format,
    options,
    onChange,
    isDraft: drafts[key] !== undefined,
  }
}
