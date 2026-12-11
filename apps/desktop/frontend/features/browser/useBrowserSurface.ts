import { nextSurfaceTabSequence } from '../right-surface/tab-order'
import { setBrowserPanelOpen } from './panel-state'
import { browserAddressUrl } from '@reflexion-os-studio/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  BrowserAction,
  BrowserSnapshot,
} from '@reflexion-os-studio/runtime-client'
import { browserSurface, browserSession } from '../../api/browser'
import { recordBrowserVisit } from '../../api/browser-data'
import { useBrowserSettings } from '../../api/browser-settings'

export function useBrowserSurface(visible = true) {
  const settings = useBrowserSettings()
  const [state, setState] = useState<BrowserSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [externalNotice, setExternalNotice] = useState<string | null>(null)
  const [slowLoad, setSlowLoad] = useState(false)
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const ownedTab = useRef(false)
  const active = state?.tabs.find((tab) => tab.id === state.activeTabId)
  ownedTab.current = active?.control === 'agent' || active?.control === 'paused'
  const latestRevision = useRef(-1)
  const committedRevision = useRef(-1)
  const tabOpenedAt = useRef(new Map<number, number>())
  const observeTabs = useCallback((snapshot: BrowserSnapshot): boolean => {
    if (snapshot.revision < latestRevision.current) return false
    latestRevision.current = snapshot.revision
    for (const { id } of snapshot.tabs) {
      if (!tabOpenedAt.current.has(id))
        tabOpenedAt.current.set(id, nextSurfaceTabSequence())
    }
    return true
  }, [])
  const agentTabs = useRef(new Set<number>())
  const recorded = useRef(new Map<number, string>())
  useEffect(() => {
    if (
      settings.storageMode !== 'persistent' ||
      !settings.saveHistory ||
      settings.mode !== 'embedded'
    ) {
      recorded.current.clear()
      return
    }
    for (const tab of state?.tabs ?? []) {
      if (
        (tab.control && tab.control !== 'user') ||
        tab.status !== 'ready' ||
        !tab.url ||
        recorded.current.get(tab.id) === tab.url
      )
        continue
      recorded.current.set(tab.id, tab.url)
      void recordBrowserVisit(tab.url, tab.title).catch(() => {
        recorded.current.delete(tab.id)
      })
    }
    const ids = new Set(state?.tabs.map((tab) => tab.id))
    for (const id of recorded.current.keys())
      if (!ids.has(id)) recorded.current.delete(id)
  }, [state?.tabs, settings.storageMode, settings.saveHistory, settings.mode])
  const accept = useCallback(
    (next: BrowserSnapshot) => {
      if (next.revision <= committedRevision.current || !observeTabs(next))
        return
      committedRevision.current = next.revision
      const liveIds = new Set(next.tabs.map(({ id }) => id))
      for (const id of tabOpenedAt.current.keys()) {
        if (!liveIds.has(id)) tabOpenedAt.current.delete(id)
      }
      const agents = next.tabs.filter(
        (tab) => tab.control === 'agent' || tab.control === 'paused',
      )
      if (agents.some((tab) => !agentTabs.current.has(tab.id)))
        setBrowserPanelOpen(true)
      agentTabs.current = new Set(agents.map((tab) => tab.id))
      setState(next)
    },
    [observeTabs],
  )
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | undefined
    let frame: ReturnType<typeof setTimeout> | null = null
    let buffered: BrowserSnapshot | null = null
    void browserSurface
      .subscribe((next) => {
        if (
          disposed ||
          next.revision <= committedRevision.current ||
          !observeTabs(next)
        )
          return
        buffered = next
        if (frame === null)
          frame = setTimeout(() => {
            frame = null
            const current = buffered
            buffered = null
            if (!disposed && current) accept(current)
          }, 16)
      })
      .then(async (cleanup) => {
        if (disposed) {
          cleanup()
          return
        }
        unlisten = cleanup
        const next = await browserSurface.control({ kind: 'status' })
        if (!disposed) accept(next)
      })
      .catch((caught: unknown) => {
        if (!disposed) setError(String(caught))
      })
    return () => {
      disposed = true
      if (frame !== null) clearTimeout(frame)
      buffered = null
      unlisten?.()
    }
  }, [accept, observeTabs])
  useEffect(() => {
    if (!visible || settings.mode === 'system') return
    let disposed = false
    void browserSession
      .attach(() => !disposed)
      .then((next) => {
        if (!disposed && next) accept(next)
      })
      .catch((caught: unknown) => {
        if (!disposed) setError(String(caught))
      })
    return () => {
      disposed = true
    }
  }, [visible, accept, settings.mode])
  // A bounded one-shot per navigation, never a polling/idle heartbeat.
  useEffect(() => {
    setSlowLoad(false)
    if (state?.status !== 'loading') return
    const timer = setTimeout(() => setSlowLoad(true), 30_000)
    return () => clearTimeout(timer)
  }, [state?.status, state?.url])
  const control = useCallback(
    async (action: BrowserAction) => {
      setExternalNotice(null)
      setError(null)
      try {
        accept(
          await (ownedTab.current
            ? browserSurface.control(action)
            : browserSession.control(action)),
        )
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : String(caught))
      }
    },
    [accept],
  )
  const navigate = useCallback(
    async (url: string) => {
      setExternalNotice(null)
      setError(null)
      try {
        const next = ownedTab.current
          ? await browserSurface.control({
              kind: 'navigate',
              url: browserAddressUrl(url, settingsRef.current),
            })
          : await browserSession.navigate(url)
        if (next) accept(next)
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : String(caught))
      }
    },
    [accept],
  )
  const external = useCallback(async (url: string) => {
    setError(null)
    setExternalNotice('正在调用系统浏览器…')
    try {
      await browserSurface.openExternal(url)
      setExternalNotice('已交给系统默认浏览器打开')
    } catch (caught) {
      setExternalNotice(null)
      setError(
        `系统浏览器打开失败：${caught instanceof Error ? caught.message : String(caught)}`,
      )
    }
  }, [])
  return {
    state,
    tabOpenedAt: tabOpenedAt.current,
    error:
      error ??
      (slowLoad && state?.status === 'loading'
        ? '加载时间较长，可停止加载或使用系统浏览器'
        : null),
    control,
    navigate,
    external,
    externalNotice,
  }
}
