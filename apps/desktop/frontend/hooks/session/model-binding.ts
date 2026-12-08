import type { ModelPurpose } from '@reflexion-os-studio/runtime-client'

type ModelBinding = {
  providerId: string
  model: string
  purpose?: ModelPurpose
}

export function modelBindingKey(
  providerId: string,
  model: string,
  purpose?: ModelPurpose,
): string {
  return purpose
    ? JSON.stringify([providerId, model, purpose])
    : providerId + '::' + model
}

export function parseModelBinding(
  key: string | null | undefined,
): ModelBinding | undefined {
  if (!key) return
  if (key.startsWith('[')) {
    try {
      const [providerId, model, purpose] = JSON.parse(key) as [
        string,
        string,
        ModelPurpose,
      ]
      if (providerId && model && ['chat', 'image', 'video'].includes(purpose))
        return { providerId, model, purpose }
    } catch {
      return
    }
  }
  const separator = key.indexOf('::')
  if (separator > 0)
    return {
      providerId: key.slice(0, separator),
      model: key.slice(separator + 2),
    }
}
