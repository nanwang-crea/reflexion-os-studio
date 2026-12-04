import { describeTransportFailure } from './transport-error.js'
import { reportToolProgress, reportToolReady } from './tool-progress.js'
import { ProviderRequestTimeout } from './request-timeout.js'
import { streamReaderCleanup } from './stream-reader.js'
import { buildContinuationToolMapping } from './continuation.js'
import { ResponsesToolCalls } from './openai-responses/tool-calls.js'
import { responsesStopReason } from './stop-reasons.js'
import { toResponsesInput } from './openai-responses/projection.js'
import { ResponsesContinuation } from './openai-responses/continuation.js'
import { responsesOutputText } from './openai-responses/output-text.js'
import { providerEndpoint } from './endpoint.js'
import {
  generatedResponsesImages,
  MAX_IMAGE_RESPONSE_LINE,
} from './openai-responses/generated-images.js'
import {
  DEFAULT_MAX_RETRIES,
  StreamCallbackError,
  isAbort,
  mapHttpStatus,
  parseRetryAfterMs,
  retryWaitMs,
  shouldRetryStatus,
  sleep,
} from './shared.js'
import {
  ProviderError,
  redactProviderError,
  providerStreamError,
} from './provider-error.js'
import type {
  StreamChatOptions,
  StreamChatResult,
  StreamedToolCall,
} from './types.js'

export async function streamOpenAIResponses(
  options: StreamChatOptions,
  onDelta: (delta: string) => void,
  onReasoningDelta?: (delta: string) => void,
): Promise<StreamChatResult> {
  const maxRetries = options.generateImage
    ? 0
    : (options.maxRetries ?? DEFAULT_MAX_RETRIES)

  const backoffAfterRetry = async (input: {
    attempt: number
    maxRetries: number
    reason: string
    /** 服务端 Retry-After 指示的等待毫秒数；缺省时用指数退避。 */
    retryAfterMs?: number | null
  }): Promise<void> => {
    const waitMs = retryWaitMs(
      input.attempt,
      input.retryAfterMs ?? null,
      options,
    )
    options.onRetry?.({
      attempt: input.attempt,
      maxRetries: input.maxRetries,
      reason: input.reason,
      waitMs,
    })
    await sleep(waitMs, options.signal)
  }

  const { canonicalToProvider, providerToCanonical } =
    buildContinuationToolMapping(options, 'openai-responses')

  const { instructions, input } = toResponsesInput(options, canonicalToProvider)

  let attempt = 0
  let requestTimeout!: ProviderRequestTimeout
  const describeFailure = (
    error: unknown,
    phase: 'request' | 'stream',
    receivedData = false,
  ) =>
    describeTransportFailure(error, {
      phase,
      receivedData,
      retries: attempt,
      maxRetries,
      timeoutMs: options.timeoutMs,
      signal: requestTimeout.signal,
      apiKey: options.apiKey,
    })
  attempts: for (;;) {
    let response: Response
    for (;;) {
      requestTimeout = new ProviderRequestTimeout(
        options.signal,
        options.timeoutMs,
      )
      try {
        const tools =
          options.tools && options.tools.length > 0
            ? options.tools.map((tool) => ({
                type: 'function' as const,
                name: canonicalToProvider.get(tool.name) ?? tool.name,
                description: tool.description,
                parameters: tool.parameters,
                // Preserve optional fields. Responses may otherwise normalize
                // the schema into strict mode and require every property.
                strict: false,
              }))
            : undefined
        response = await (options.attemptTracker?.fetch ?? fetch)(
          providerEndpoint(options.baseUrl, 'responses', {
            mode: options.endpointMode,
            version: 'always',
          }),
          {
            method: 'POST',
            ...(options.generateImage || options.endpointMode === 'exact'
              ? { redirect: 'error' }
              : {}),
            headers: {
              ...Object.fromEntries(
                (options.headers ?? []).map(({ name, value }) => [name, value]),
              ),
              'content-type': 'application/json',
              authorization: `Bearer ${options.apiKey}`,
            },
            body: JSON.stringify({
              model: options.model,
              input,
              stream: true,
              ...(!options.generateImage
                ? { include: ['reasoning.encrypted_content'] }
                : {}),
              ...(options.reasoningEffort !== undefined
                ? { reasoning: { effort: options.reasoningEffort } }
                : {}),
              ...(instructions !== undefined ? { instructions } : {}),
              ...(options.maxTokens !== undefined
                ? { max_output_tokens: options.maxTokens }
                : {}),
              ...(options.temperature !== undefined
                ? { temperature: options.temperature }
                : {}),
              ...(options.generateImage
                ? {
                    tools: [
                      { type: 'image_generation', output_format: 'webp' },
                    ],
                    tool_choice: { type: 'image_generation' },
                  }
                : tools !== undefined
                  ? { tools }
                  : {}),
            }),
            signal: requestTimeout.signal,
          },
        )
      } catch (error) {
        requestTimeout.dispose()
        if (error instanceof StreamCallbackError) throw error
        if (options.signal.aborted) throw error
        const failure = describeFailure(error, 'request')
        options.attemptTracker?.finish(
          'failed',
          new ProviderError(failure.code, failure.message),
        )
        if (isAbort(error) && failure.code !== 'timeout') throw error
        if (failure.retryable && attempt < maxRetries) {
          attempt += 1
          await backoffAfterRetry({
            attempt,
            maxRetries,
            reason: failure.reason,
          })
          continue
        }
        throw new ProviderError(failure.code, failure.message)
      }

      if (response.ok) {
        requestTimeout.refresh()
        break
      }
      const detail = await response.text().catch(() => '')
      requestTimeout.dispose()
      options.attemptTracker?.finish(
        'failed',
        new ProviderError(
          mapHttpStatus(response.status),
          `provider responded ${response.status}${detail ? `: ${redactProviderError(detail, options.apiKey, options.headers).slice(0, 200)}` : ''}`,
        ),
      )
      if (shouldRetryStatus(response.status, detail) && attempt < maxRetries) {
        attempt += 1
        await backoffAfterRetry({
          attempt,
          maxRetries,
          reason: `HTTP ${response.status}`,
          retryAfterMs: parseRetryAfterMs(response.headers.get('retry-after')),
        })
        continue
      }
      throw new ProviderError(
        mapHttpStatus(response.status),
        `provider responded ${response.status}${detail ? `: ${redactProviderError(detail, options.apiKey, options.headers).slice(0, 200)}` : ''}`,
      )
    }
    if (!response.body) {
      requestTimeout.dispose()
      const error = new Error('provider response has no body')
      const failure = describeFailure(error, 'stream')
      options.attemptTracker?.finish(
        'failed',
        new ProviderError(failure.code, failure.message),
      )
      if (attempt < maxRetries) {
        attempt += 1
        await backoffAfterRetry({
          attempt,
          maxRetries,
          reason: failure.reason,
        })
        continue
      }
      throw new ProviderError(failure.code, failure.message)
    }

    const continuation = new ResponsesContinuation()
    let content = ''
    let reasoning = ''
    let finishReason: StreamChatResult['finishReason'] | null = null
    let rawStopReason: string | undefined
    let generatedImages: string[] | undefined
    let inputTokens: number | undefined
    let outputTokens: number | undefined
    let cachedTokens: number | undefined
    const toolCalls: StreamedToolCall[] = []
    const streamedCalls = new ResponsesToolCalls()
    let receivedData = false
    let receivedBytes = 0
    const reader = response.body.getReader()
    const cleanupReader = streamReaderCleanup(reader)
    const decoder = new TextDecoder()
    let buffer = ''

    const appendText = (delta: string): void => {
      content += delta
      try {
        onDelta(delta)
      } catch (error) {
        throw new StreamCallbackError(error)
      }
    }

    const handleLine = (line: string): void => {
      if (options.generateImage && line.length > MAX_IMAGE_RESPONSE_LINE)
        throw new ProviderError('provider_protocol', '图片生成响应超过大小上限')
      const trimmed = line.trim()
      if (!trimmed.startsWith('data:')) return
      const payload = trimmed.slice(5).trim()
      if (payload === '') return
      let parsed: Record<string, unknown>
      try {
        parsed = JSON.parse(payload)
      } catch {
        throw new Error('malformed SSE data payload')
      }
      const eventType = parsed.type as string | undefined
      continuation.handle(parsed)

      if (eventType === 'response.output_text.delta') {
        appendText(String(parsed.delta ?? ''))
        return
      }

      if (eventType === 'response.reasoning_summary_text.delta') {
        const delta = String(parsed.delta ?? '')
        reasoning += delta
        try {
          onReasoningDelta?.(delta)
        } catch (error) {
          throw new StreamCallbackError(error)
        }
        return
      }

      if (streamedCalls.handle(parsed)) {
        for (const call of streamedCalls.values()) {
          if (call.name)
            reportToolProgress(options, {
              ...call,
              name: providerToCanonical.get(call.name) ?? call.name,
            })
        }
        if (eventType === 'response.output_item.done') {
          const item = parsed.item as Record<string, unknown> | undefined
          const call = streamedCalls
            .values()
            .find((entry) => entry.id === item?.call_id)
          const name = call && providerToCanonical.get(call.name)
          if (call && name) reportToolReady(options, { ...call, name })
        }
        return
      }

      if (eventType === 'response.failed') {
        // 终态失败事件：把服务端给出的错误码与原因透出，避免只剩
        // "stream ended without a completion status" 这类无诊断价值的报错。
        const item = (parsed.response ?? parsed.item) as
          Record<string, unknown> | undefined
        const error = item?.error as Record<string, unknown> | undefined
        throw providerStreamError(error, options)
      }

      if (
        eventType === 'response.completed' ||
        eventType === 'response.incomplete'
      ) {
        const item = (parsed.response ?? parsed.item) as
          Record<string, unknown> | undefined
        if (item) {
          if (Array.isArray(item.output)) {
            for (const output of item.output) {
              streamedCalls.handle({
                type: 'response.output_item.done',
                item: output,
              })
            }
          }
          const terminal = responsesStopReason(item)
          finishReason = terminal.finishReason
          rawStopReason = terminal.rawStopReason
          const usage = item.usage as Record<string, unknown> | undefined
          if (typeof usage?.input_tokens === 'number')
            inputTokens = usage.input_tokens
          if (typeof usage?.output_tokens === 'number')
            outputTokens = usage.output_tokens
          if (
            typeof usage?.input_tokens_details === 'object' &&
            usage.input_tokens_details !== null
          ) {
            const details = usage.input_tokens_details as Record<
              string,
              unknown
            >
            if (typeof details.cached_tokens === 'number')
              cachedTokens = details.cached_tokens
          }
        }
        return
      }

      if (eventType === 'error') {
        throw providerStreamError(parsed.error, options)
      }
    }

    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        receivedData ||= value.byteLength > 0
        receivedBytes += value.byteLength
        if (
          options.generateImage &&
          receivedBytes > MAX_IMAGE_RESPONSE_LINE * 3
        )
          throw new ProviderError(
            'provider_protocol',
            '图片生成响应超过大小上限',
          )
        options.attemptTracker?.received(value.byteLength)
        requestTimeout.refresh()
        buffer += decoder.decode(value, { stream: true })
        let newlineIndex = buffer.indexOf('\n')
        while (newlineIndex !== -1) {
          handleLine(buffer.slice(0, newlineIndex))
          buffer = buffer.slice(newlineIndex + 1)
          newlineIndex = buffer.indexOf('\n')
        }
        if (finishReason !== null) break
        if (options.generateImage && buffer.length > MAX_IMAGE_RESPONSE_LINE)
          throw new ProviderError(
            'provider_protocol',
            '图片生成响应超过大小上限',
          )
      }
      handleLine(buffer)
      if (finishReason === null) {
        // 流结束但从未收到完成状态（response.completed/incomplete；未知终态
        // 在 responsesStopReason 解析处已即时失败）：多见于网关提前收尾的
        // 瞬时截断，按可重试的流失败处理，复用传输层重试预算。附带诊断。
        throw new ProviderError(
          'provider_protocol',
          `stream ended without a completion status (receivedData: ${receivedData}, contentChars: ${content.length}, reasoningChars: ${reasoning.length})`,
          true,
        )
      }
      const finalText = responsesOutputText(continuation.outputItems())
      // Fill in omitted deltas without replaying any text already emitted.
      if (finalText.length > content.length && finalText.startsWith(content))
        appendText(finalText.slice(content.length))
      if (options.generateImage && finishReason === 'stop')
        generatedImages = generatedResponsesImages(continuation.outputItems())
      if (options.generateImage && finishReason === 'length')
        throw new ProviderError('provider', '图片生成未完成，请手动重试')
    } catch (error) {
      requestTimeout.dispose()
      cleanupReader()
      if (options.signal.aborted) throw error
      if (error instanceof StreamCallbackError) throw error.cause
      const failure =
        error instanceof ProviderError
          ? {
              code: error.code,
              message: error.message,
              reason: error.message,
              retryable: error.retryable,
            }
          : describeFailure(error, 'stream', receivedData)
      options.attemptTracker?.finish(
        'failed',
        new ProviderError(failure.code, failure.message),
      )
      if (isAbort(error) && failure.code !== 'timeout') throw error
      if (failure.retryable && attempt < maxRetries) {
        attempt += 1
        await backoffAfterRetry({
          attempt,
          maxRetries,
          reason: failure.reason,
        })
        continue attempts
      }
      throw new ProviderError(failure.code, failure.message)
    } finally {
      requestTimeout.dispose()
      cleanupReader()
    }

    // 按原生 output 顺序回填调用，保证重启后仍可按位置配对原始 id。
    const providerContinuation = options.generateImage
      ? undefined
      : continuation.result(options)
    const calls =
      providerContinuation?.apiFormat === 'openai-responses'
        ? providerContinuation.items
            .filter((item) => item.type === 'function_call')
            .map((item) => ({
              id: item.call_id,
              name: item.name,
              arguments: item.arguments,
            }))
        : streamedCalls.values()
    if (options.generateImage && calls.length)
      throw new ProviderError(
        'provider_protocol',
        '图片生成响应中包含未请求的工具调用',
      )
    for (const toolCall of calls) {
      toolCalls.push({
        ...toolCall,
        name: providerToCanonical.get(toolCall.name) ?? toolCall.name,
      })
    }

    if (finishReason === 'stop' && toolCalls.length > 0)
      finishReason = 'tool_calls'

    return {
      content,
      reasoning,
      providerContinuation,
      finishReason,
      rawStopReason,
      usage:
        inputTokens === undefined || outputTokens === undefined
          ? undefined
          : {
              promptTokens: inputTokens,
              completionTokens: outputTokens,
              ...(typeof cachedTokens === 'number'
                ? { cachedPromptTokens: cachedTokens }
                : {}),
            },
      toolCalls,
      ...(generatedImages ? { generatedImages } : {}),
    }
  }
}
