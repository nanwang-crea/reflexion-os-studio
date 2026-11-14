import { OpenAIResponsesOutputMessageSchema } from '@reflexion-os-studio/contracts'

export function responsesOutputText(items: unknown[]): string {
  return items
    .flatMap((item) => {
      const parsed = OpenAIResponsesOutputMessageSchema.safeParse(item)
      if (!parsed.success) return []
      return parsed.data.content.flatMap((part) =>
        part.type === 'output_text' ? [part.text] : [],
      )
    })
    .join('')
}
