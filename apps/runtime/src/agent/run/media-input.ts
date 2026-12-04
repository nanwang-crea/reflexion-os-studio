import {
  IMAGE_GENERATION_COMMAND,
  VIDEO_GENERATION_COMMAND,
  mediaKind,
  type Run,
} from '@reflexion-os-studio/contracts'
import type { ModelMessage } from '@reflexion-os-studio/agent-core'
import type { Store } from '../../store/index.js'
import type { ProviderRuntimeConfig } from '../context/budget.js'
import { CommandError } from '../errors.js'

export function mediaGenerationInput(
  store: Store,
  run: Run,
  provider: ProviderRuntimeConfig,
): ModelMessage[] | undefined {
  if (run.parentRunId !== null) return
  let original = run
  const seen = new Set([run.id])
  while (original.retryOfRunId !== null) {
    const previous = store.runs.get(original.retryOfRunId)
    if (
      !previous ||
      previous.sessionId !== run.sessionId ||
      seen.has(previous.id)
    )
      return
    seen.add(previous.id)
    original = previous
  }
  const user = store.messages.findUserByRun(run.sessionId, original.id)
  if (!user) return
  const text = user.content.trimStart()
  const [command] = text.split(/\s+/, 1)
  const imageCommand = command === IMAGE_GENERATION_COMMAND
  const videoCommand = command === VIDEO_GENERATION_COMMAND
  const kind = mediaKind(provider.apiFormat)
  const imageModel = kind === 'image'
  const videoModel = kind === 'video'
  if (!imageCommand && !videoCommand && !imageModel && !videoModel) return
  if (imageCommand && !imageModel && provider.apiFormat !== 'openai-responses')
    throw new CommandError(
      'invalid_request',
      '请选择图片生成模型或支持生图的 OpenAI Responses 模型',
    )
  if (videoCommand && !videoModel)
    throw new CommandError('invalid_request', '请选择视频生成模型')
  const prompt = (
    imageCommand || videoCommand ? text.slice(command.length) : text
  ).trim()
  if (!prompt) throw new CommandError('invalid_request', '请输入媒体生成描述')
  if (user.parts.some((part) => part.type === 'file'))
    throw new CommandError('invalid_request', '媒体生成只支持图片作为附件')
  const images = user.parts.filter((part) => part.type === 'image')
  return [
    { role: 'user', content: prompt, ...(images.length ? { images } : {}) },
  ]
}
