import type { useBrowserSurface } from '../browser/useBrowserSurface'
import { tabIdOf, type OpenFileTab } from '../workspace/types'
import type { SurfaceTab } from './useSurfaceTabOrder'

export function fileSurfaceTabId(tab: OpenFileTab): string {
  return tab.openedAt === undefined
    ? `file-path:${tabIdOf(tab)}`
    : `file:${tab.openedAt}`
}

export function buildFileTabs(
  openTabs: OpenFileTab[],
  dirtyPaths: Set<string>,
  select: (id: string) => void,
  close: (id: string) => void,
): SurfaceTab[] {
  return openTabs.map((tab) => {
    const id = tabIdOf(tab)
    const diff = tab.mode === 'diff'
    const name = tab.path.split('/').at(-1) ?? tab.path
    return {
      id: fileSurfaceTabId(tab),
      title: diff ? `${name}（差异）` : name,
      tooltip: tab.path,
      icon: diff ? 'diff' : 'file',
      openedAt: tab.openedAt,
      dirty: !diff && dirtyPaths.has(tab.path),
      select: () => select(id),
      close: () => close(id),
    }
  })
}

export function buildPageTabs(
  browser: ReturnType<typeof useBrowserSurface>,
  show: () => void,
): SurfaceTab[] {
  return (browser.state?.tabs ?? []).map((tab) => ({
    id: `browser-${tab.id}`,
    title: tab.title === 'about:blank' ? '新标签页' : tab.title,
    icon: 'globe',
    openedAt: browser.tabOpenedAt.get(tab.id),
    select: () => {
      show()
      if (browser.state?.activeTabId !== tab.id)
        void browser.control({ kind: 'selecttab', tabId: tab.id })
    },
    close: () => void browser.control({ kind: 'closetab', tabId: tab.id }),
  }))
}
