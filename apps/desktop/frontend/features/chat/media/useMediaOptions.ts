import { useCallback, useMemo, useState } from 'react'
import {
  mediaControls,
  mediaKind,
  type MediaOptions,
} from '@reflexion-os-studio/runtime-client'
import type { SessionData } from '../../../api/sessions'
import type { ComposerModelOption } from '../../../components/composer/ModelSelector'
import { parseModelBinding } from '../../../hooks/session/model-binding'

export function useMediaOptions(
  selection: ComposerModelOption | undefined,
  sessionId: string | null,
  session: SessionData | null,
) {
  const [drafts, setDrafts] = useState<Record<string, MediaOptions>>({})
  const modelKey = selection?.key
  const format = selection?.format
  const route = selection?.route
  const binding = parseModelBinding(modelKey)
  const providerId = binding?.providerId
  const model = binding?.model
  const purpose = binding?.purpose
  const key = mediaKind(format) ? JSON.stringify([sessionId, modelKey]) : null
  const runs = session?.session?.id === sessionId ? session?.runs : undefined
  const saved = useMemo(() => {
    if (!runs || !providerId) return undefined
    for (let index = runs.length - 1; index >= 0; index--) {
      const run = runs[index]
      if (
        run.providerId === providerId &&
        run.model === model &&
        (!purpose || run.mediaOptions?.purpose === purpose)
      )
        return run.mediaOptions
    }
    return undefined
  }, [runs, providerId, model, purpose])
  const onChange = useCallback(
    (options: MediaOptions) => {
      if (key) setDrafts((current) => ({ ...current, [key]: options }))
    },
    [key],
  )
  if (!key || !format || !modelKey || !model) return undefined
  const requested = drafts[key] ?? saved
  const options: MediaOptions = Object.fromEntries(
    mediaControls(format, model).flatMap(({ key, choices }) => {
      const value = requested?.[key]
      return value !== undefined && choices.includes(value)
        ? [[key, value]]
        : []
    }),
  )
  if (purpose) options.purpose = purpose
  if (route && requested?.parameters)
    options.parameters = Object.fromEntries(
      (route.parameters ?? []).flatMap(({ key, choices }) => {
        const value = requested.parameters?.[key]
        return value !== undefined && choices.includes(value)
          ? [[key, value]]
          : []
      }),
    )
  return {
    modelKey,
    model,
    format,
    route,
    options: requested || purpose ? options : undefined,
    onChange,
    isDraft: drafts[key] !== undefined,
  }
}
