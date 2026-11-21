import { setTimeout as delay } from 'node:timers/promises'
import { snapshotHasContent, waitForSearchResults } from './search-readiness.js'
import type { BrowserContext } from 'playwright'
import {
  AgentBrowserSearchResultWaitMsSchema,
  isSafeAgentBrowserUrl,
} from '@reflexion-os-studio/contracts'
import { prepareBrowserContent, snapshotSection } from '../security/content.js'

/** A read refreshes a live page; DOM changes do not invalidate its tab identity. */
export async function observeBrowserPage(
  context: BrowserContext | null,
  invoke: (name: string, args: Record<string, unknown>) => Promise<string>,
  searchResultWaitMs = AgentBrowserSearchResultWaitMsSchema.parse(undefined),
) {
  const page = context?.pages()[0]
  if (!page || page.isClosed()) throw new Error('browser_closed')
  let remainingSearchWaitMs =
    AgentBrowserSearchResultWaitMsSchema.parse(searchResultWaitMs)
  for (let attempt = 0; attempt < 3; attempt++) {
    await page
      .waitForLoadState('domcontentloaded', { timeout: 2000 })
      .catch(() => {})
    const waitStarted = performance.now()
    try {
      await waitForSearchResults(page, remainingSearchWaitMs)
    } catch (error) {
      if (
        attempt < 2 &&
        error instanceof Error &&
        error.message === 'browser_page_loading'
      )
        continue
      throw error
    } finally {
      remainingSearchWaitMs = Math.max(
        0,
        remainingSearchWaitMs - Math.ceil(performance.now() - waitStarted),
      )
    }
    const before = page.url()
    if (!isSafeAgentBrowserUrl(before))
      throw new Error('browser_page_unavailable')
    let snapshot: string
    try {
      snapshot = snapshotSection(await invoke('browser_snapshot', {}))
    } catch (error) {
      if (
        attempt < 2 &&
        error instanceof Error &&
        [
          'browser_page_loading',
          'browser_navigation_failed',
          'browser_snapshot_unavailable',
        ].includes(error.message)
      )
        continue
      throw error
    }
    const sourceUrl = page.url()
    if (sourceUrl !== before) continue
    const title = await page.title()
    if (page.url() !== sourceUrl) continue
    if (!snapshotHasContent(snapshot)) {
      if (attempt < 2) {
        await delay(300)
        continue
      }
      throw new Error('browser_page_loading')
    }
    return {
      ...prepareBrowserContent(title, snapshot),
      sourceUrl,
    }
  }
  throw new Error('browser_page_loading')
}
