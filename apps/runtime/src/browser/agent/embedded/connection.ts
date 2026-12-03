import type { Browser, BrowserContext, Page } from 'playwright'
import { randomUUID } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'
import { HostBrowserLeaseSchema } from '@reflexion-os-studio/contracts'
import type { HostBrowserTransport } from './host.js'

/** MCP sees only the leased page, never sibling sessions or user tabs. */
export function scopedContext(
  context: BrowserContext,
  page: Page,
): BrowserContext {
  const scoped = new Proxy(context, {
    get(target, property) {
      if (property === 'pages') return () => (page.isClosed() ? [] : [page])
      if (property === 'newPage')
        return async () => {
          if (page.isClosed()) throw new Error('browser_closed')
          return page
        }
      if (
        [
          'addInitScript',
          'exposeBinding',
          'exposeFunction',
          'setDefaultTimeout',
          'setDefaultNavigationTimeout',
        ].includes(String(property))
      ) {
        const method = Reflect.get(page, property, page)
        return method.bind(page)
      }
      if (
        [
          'addCookies',
          'clearCookies',
          'cookies',
          'storageState',
          'grantPermissions',
          'clearPermissions',
          'request',
        ].includes(String(property))
      )
        return () => {
          throw new Error('browser_operation_failed')
        }
      if (property === 'route') return page.route.bind(page)
      if (property === 'routeWebSocket') return page.routeWebSocket.bind(page)
      if (property === 'close') return async () => {} // MCP teardown must preserve the native tab.
      if (property === 'on' || property === 'once')
        return (event: string, callback: (...args: unknown[]) => void) => {
          if (event === 'page') return scoped
          if (event === 'close') {
            page.once('close', () => callback())
            return scoped
          }
          return scoped
        }
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  return scoped
}
export class EmbeddedConnection {
  private lease: string | null = null
  private browser: Browser | null = null
  private targetId: string | null = null
  private endpoint: string | null = null
  private marker: string | null = null
  private context: BrowserContext | null = null
  private unsubscribe: (() => void) | null = null
  private control = new AbortController()
  get controlSignal(): AbortSignal {
    return this.control.signal
  }
  paused = false
  rebound = false
  get hasPage(): boolean {
    return this.lease !== null
  }
  get current(): { browser: Browser; context: BrowserContext } | null {
    return this.browser && this.context
      ? { browser: this.browser, context: this.context }
      : null
  }
  constructor(
    private readonly host: HostBrowserTransport,
    private readonly sessionId: string,
  ) {}
  async open(
    origin: string,
    tabId?: number,
    existing = false,
  ): Promise<{ browser: Browser; context: BrowserContext }> {
    const lease = randomUUID()
    this.lease = lease
    this.control = new AbortController()
    this.paused = false
    this.rebound = false
    this.unsubscribe = this.host.onControl((id, paused) => {
      if (id !== this.lease) return
      this.paused = paused
      if (paused) {
        this.control.abort()
        const browser = this.browser
        this.browser = null
        this.context = null
        void browser?.close().catch(() => {})
      } else {
        this.control = new AbortController()
      }
    })
    try {
      const result = HostBrowserLeaseSchema.parse(
        await this.host.request(
          existing
            ? {
                kind: 'attach',
                lease,
                sessionId: this.sessionId,
                ...(tabId ? { tabId } : {}),
              }
            : {
                kind: 'open',
                lease,
                sessionId: this.sessionId,
                origin,
              },
        ),
      )
      this.endpoint = result.endpoint
      this.marker = result.marker
      if (this.paused) throw new Error('browser_user_control')
      if (this.lease !== lease) throw new Error('browser_closed')
      const { chromium } = await import('playwright')
      const browser = await chromium.connectOverCDP(result.endpoint, {
        noDefaults: true,
        timeout: 10000,
      })
      if (this.lease !== lease || this.paused) {
        await browser.close()
        throw new Error(this.paused ? 'browser_user_control' : 'browser_closed')
      }
      this.browser = browser
      let page: Page | undefined
      for (let attempt = 0; attempt < 200; attempt++) {
        if (this.paused || this.lease !== lease) break
        for (const candidate of browser
          .contexts()
          .flatMap((context) => context.pages())) {
          const matches = result.existing
            ? await candidate
                .evaluate(
                  (key) =>
                    Object.prototype.hasOwnProperty.call(globalThis, key),
                  `__reflexion_lease_${lease}`,
                )
                .catch(() => false)
            : candidate.url() === result.marker
          if (matches) {
            page = candidate
            break
          }
        }
        if (page) break
        await setTimeout(25)
      }
      if (this.paused) throw new Error('browser_user_control')
      if (this.lease !== lease) throw new Error('browser_closed')
      if (!page) {
        await this.host.request({ kind: 'check', lease })
        throw new Error('browser_tab_connection_failed')
      }
      const session = await page.context().newCDPSession(page)
      this.targetId = (
        await session.send('Target.getTargetInfo')
      ).targetInfo.targetId
      if (/^[a-f0-9]{32}$/i.test(this.targetId))
        process.stderr.write(
          `[cef-cdp] event=bound tab=${result.tabId} target=${this.targetId}\n`,
        )
      await session.detach()
      this.context = scopedContext(page.context(), page)
      await this.host.request({ kind: 'check', lease })
      if (this.lease !== lease || !this.context)
        throw new Error('browser_closed')
      if (this.paused) throw new Error('browser_user_control')
      return { browser, context: this.context }
    } catch (cause) {
      if (this.paused) throw new Error('browser_user_control')
      await this.close()
      if (cause instanceof Error && /^browser_[a-z_]+$/.test(cause.message))
        throw cause
      throw new Error('browser_unavailable', { cause })
    }
  }
  async assertControl(): Promise<void> {
    const lease = this.lease
    if (!lease) throw new Error('browser_closed')
    await this.host.request({ kind: 'check', lease })
    if (this.lease !== lease) throw new Error('browser_closed')
    if (this.paused) throw new Error('browser_user_control')
    if (this.browser?.isConnected()) return
    if (!this.endpoint || (!this.targetId && !this.marker))
      throw new Error('browser_closed')
    const { chromium } = await import('playwright')
    const browser = await chromium.connectOverCDP(this.endpoint, {
      noDefaults: true,
      timeout: 10000,
    })
    try {
      let owned: Page | undefined
      for (const page of browser
        .contexts()
        .flatMap((context) => context.pages())) {
        if (this.lease !== lease || this.paused) break
        const session = await page.context().newCDPSession(page)
        const id = (await session.send('Target.getTargetInfo')).targetInfo
          .targetId
        await session.detach()
        if (
          id === this.targetId ||
          (!this.targetId && page.url() === this.marker)
        ) {
          this.targetId = id
          owned = page
          break
        }
      }
      if (this.lease !== lease) throw new Error('browser_closed')
      if (!owned) {
        await this.host.request({ kind: 'check', lease })
        throw new Error('browser_tab_connection_failed')
      }
      if (this.paused) throw new Error('browser_user_control')
      this.browser = browser
      this.context = scopedContext(owned.context(), owned)
      this.rebound = true
    } catch (error) {
      await browser.close().catch(() => {})
      throw error
    }
  }
  async close(): Promise<void> {
    this.control.abort()
    this.unsubscribe?.()
    this.unsubscribe = null
    this.targetId = null
    this.endpoint = null
    this.marker = null
    this.context = null
    const lease = this.lease
    this.lease = null
    const browser = this.browser
    this.browser = null
    // For connectOverCDP, Browser.close disconnects its transport, not the host engine.
    await Promise.allSettled([
      browser?.close(),
      lease ? this.host.request({ kind: 'release', lease }) : Promise.resolve(),
    ])
  }
  async closeTab(): Promise<void> {
    await this.assertControl()
    if (this.lease)
      await this.host.request({ kind: 'close', lease: this.lease })
    await this.close()
  }
}
