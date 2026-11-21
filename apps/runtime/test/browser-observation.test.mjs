import assert from 'node:assert/strict'
import { test } from 'node:test'
import { observeBrowserPage } from '../dist/browser/agent/worker/observation.js'
import {
  searchResultSelector,
  snapshotHasContent,
  waitForSearchResults,
} from '../dist/browser/agent/worker/search-readiness.js'
const wrap = (snapshot) => '### Snapshot\n```yaml\n' + snapshot + '\n```\n'
function fakePage(sourceUrl = 'https://example.test/') {
  return {
    url: () => sourceUrl,
    isClosed: () => false,
    title: async () => 'Fixture',
    waitForLoadState: async () => {},
    locator: () => ({
      filter: ({ visible }) => {
        assert.equal(visible, true)
        return { first: () => ({ waitFor: async () => {} }) }
      },
    }),
  }
}
test('search readiness identifies exact engines and requires actual organic result anchors', () => {
  assert.match(
    searchResultSelector('https://www.bing.com/search?q=test'),
    /b_algo h2 a/,
  )
  assert.equal(
    searchResultSelector('https://bing.com.evil.test/search?q=test'),
    null,
  )
  assert.equal(searchResultSelector('https://example.test/search?q=test'), null)
  assert.equal(searchResultSelector('https://www.bing.com/'), null)
  assert.ok(searchResultSelector('https://www.google.com/search?q=test'))
  assert.ok(searchResultSelector('https://www.baidu.com/s?wd=test'))
  assert.ok(searchResultSelector('https://duckduckgo.com/?q=test'))
  assert.equal(
    searchResultSelector('https://google.evil.test/search?q=test'),
    null,
  )
  assert.equal(
    searchResultSelector('https://duckduckgo.com.evil.test/?q=test'),
    null,
  )
})
test('search snapshot waits for delayed result readiness without replaying navigation', async () => {
  const page = fakePage('https://www.bing.com/search?q=test')
  let ready = false
  page.locator = () => ({
    filter: ({ visible }) => {
      assert.equal(visible, true)
      return {
        first: () => ({
          waitFor: async ({ timeout }) => {
            assert.equal(timeout, 3500)
            await new Promise((resolve) => setTimeout(resolve, 15))
            ready = true
          },
        }),
      }
    },
  })
  let calls = 0
  const result = await observeBrowserPage({ pages: () => [page] }, async () => {
    assert.equal(ready, true)
    calls++
    return wrap(
      '- main:\n  - link "Delayed result": /url: https://source.test/',
    )
  })
  assert.equal(calls, 1)
  assert.match(result.snapshot, /Delayed result/)
})
test('empty AX shell retries, then returns real content instead of a false empty result', async () => {
  let calls = 0
  const result = await observeBrowserPage(
    { pages: () => [fakePage()] },
    async () =>
      wrap(
        ++calls === 1 ? '- generic [ref=e1]' : '- paragraph: Result arrived',
      ),
  )
  assert.equal(calls, 2)
  assert.match(result.snapshot, /Result arrived/)
  assert.equal(snapshotHasContent('- document:\n  - main:'), false)
})
test('missing snapshot format retries; actual no-results and challenge explanations remain readable', async () => {
  let calls = 0
  const page = fakePage('https://www.bing.com/search?q=test')
  page.locator = () => ({
    filter: ({ visible }) => {
      assert.equal(visible, true)
      return {
        first: () => ({
          waitFor: async () => {
            throw new Error('Timeout')
          },
        }),
      }
    },
  })
  const result = await observeBrowserPage({ pages: () => [page] }, async () =>
    ++calls === 1
      ? 'Page still loading'
      : wrap('- paragraph: No results found'),
  )
  assert.equal(calls, 2)
  assert.match(result.snapshot, /No results found/)
})
test('persistent empty shell fails as loading, not as a completed empty observation', async () => {
  let calls = 0
  await assert.rejects(
    observeBrowserPage({ pages: () => [fakePage()] }, async () => {
      calls++
      return wrap('- main:')
    }),
    /browser_page_loading/,
  )
  assert.equal(calls, 3)
})

test('zero disables extra waiting without passing an infinite timeout to Playwright', async () => {
  const page = fakePage('https://www.bing.com/search?q=test')
  page.locator = () => assert.fail('zero must skip the locator wait')
  await waitForSearchResults(page, 0)
})
test('a configured wait budget is shared across empty-snapshot retries', async () => {
  const page = fakePage('https://www.bing.com/search?q=test')
  const timeouts = []
  page.locator = () => ({
    filter: ({ visible }) => {
      assert.equal(visible, true)
      return {
        first: () => ({
          waitFor: async ({ timeout }) => {
            timeouts.push(timeout)
            await new Promise((resolve) => setTimeout(resolve, 20))
            throw new Error('Timeout')
          },
        }),
      }
    },
  })
  let captures = 0
  const result = await observeBrowserPage(
    { pages: () => [page] },
    async () => wrap(++captures === 1 ? '- main:' : '- paragraph: Result'),
    10,
  )
  assert.deepEqual(timeouts, [10])
  assert.equal(captures, 2)
  assert.match(result.snapshot, /Result/)
})
