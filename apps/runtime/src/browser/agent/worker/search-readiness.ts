import type { Page } from 'playwright'

/** 搜索引擎的 DOMContentLoaded 不代表异步结果已渲染；不重放搜索。 */
export function searchResultSelector(raw: string): string | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase()
  if (
    (host === 'bing.com' || host.endsWith('.bing.com')) &&
    url.pathname === '/search' &&
    url.searchParams.has('q')
  )
    return '#b_results .b_algo h2 a, #b_results .b_no, #b_results .b_nocard'
  if (
    /^(www\.)?google\.(?:com|[a-z]{2}|(?:com|co)\.[a-z]{2})$/.test(host) &&
    url.pathname === '/search' &&
    url.searchParams.has('q')
  )
    return '#search h3, #topstuff [role="heading"], #topstuff .card-section'
  if (
    (host === 'baidu.com' || host.endsWith('.baidu.com')) &&
    url.pathname === '/s' &&
    (url.searchParams.has('wd') || url.searchParams.has('word'))
  )
    return '#content_left .result, #content_left .result-op, #content_left .nors'
  if (
    (host === 'duckduckgo.com' || host.endsWith('.duckduckgo.com')) &&
    url.searchParams.has('q')
  )
    return 'article[data-testid="result"], [data-testid="result-title-a"], .result__a, .no-results'
  return null
}

export async function waitForSearchResults(
  page: Page,
  timeoutMs: number,
): Promise<void> {
  if (timeoutMs <= 0) return
  const source = page.url()
  const selector = searchResultSelector(source)
  if (!selector) return
  try {
    await page
      .locator(selector)
      .filter({ visible: true })
      .first()
      .waitFor({ state: 'visible', timeout: timeoutMs })
  } catch {
    if (page.isClosed()) throw new Error('browser_closed')
    // 等待途中导航/接管时由观察循环重新读取，不能把旧 URL 当成无搜索结果。
    if (page.url() !== source) throw new Error('browser_page_loading')
    // 验证码、错误页、真实无结果等仍交给快照读取，保留可诊断内容。
  }
}

export function snapshotHasContent(snapshot: string): boolean {
  return snapshot.split('\n').some((line) => {
    const value = line.trim()
    return (
      value !== '' &&
      !/^- (?:generic|main|document|banner|navigation|contentinfo)(?:\s+\[[^\]]*\])?:?$/.test(
        value,
      )
    )
  })
}
