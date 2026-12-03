import type { Page } from 'playwright'
import { BrowserEvaluateResultSchema } from '@reflexion-os-studio/contracts'

/** Execute in Chromium's page realm, never eval model code in the Runtime process. */
export async function evaluateBrowserScript(
  page: Page,
  script: string,
  timeoutMs: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const session = await page.context().newCDPSession(page)
  let timer: ReturnType<typeof setTimeout> | undefined
  let stop: (() => void) | undefined
  let dispatched = false
  try {
    signal.throwIfAborted()
    const stopped = new Promise<never>((_resolve, reject) => {
      const interrupt = (error: Error) => {
        if (dispatched)
          void session.send('Runtime.terminateExecution').catch(() => {})
        reject(error)
      }
      stop = () => interrupt(new DOMException('Aborted', 'AbortError'))
      signal.addEventListener('abort', stop, { once: true })
      timer = setTimeout(
        () => interrupt(new Error('browser_script_timeout')),
        timeoutMs,
      )
    })
    dispatched = true
    const response = await Promise.race([
      session.send('Runtime.evaluate', {
        expression: `(async () => { const value = await (async () => {\n${script}\n})(); const text = JSON.stringify(value, (_key, item) => typeof item === 'bigint' ? String(item) : item) ?? String(value); return { value: text.slice(0, 32000), truncated: text.length > 32000 }; })()`,
        awaitPromise: true,
        returnByValue: true,
        timeout: timeoutMs,
      }),
      stopped,
    ])
    if (response.exceptionDetails) throw new Error('browser_script_failed')
    return BrowserEvaluateResultSchema.parse(response.result.value)
  } catch (error) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    if (error instanceof Error && /^browser_[a-z_]+$/.test(error.message))
      throw error
    if (error instanceof Error && /timed out|terminated/i.test(error.message))
      throw new Error('browser_script_timeout')
    throw new Error('browser_script_failed')
  } finally {
    clearTimeout(timer)
    if (stop) signal.removeEventListener('abort', stop)
    await session.detach().catch(() => {})
  }
}
