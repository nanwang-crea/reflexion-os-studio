import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { reconcileTabOrder, tabAfterClose } from './tab-order'
import type { OrderedTab } from './tab-order'

export interface SurfaceTab extends OrderedTab {
  title: string
  tooltip?: string
  icon: 'terminal' | 'folder' | 'chat' | 'settings' | 'globe' | 'file' | 'diff'
  dirty?: boolean
  placeholder?: boolean
  hidden?: boolean
  select: () => void
  close?: () => void
}

export function useSurfaceTabOrder(
  tabs: SurfaceTab[],
  activeId: string | undefined,
  context: string | null,
) {
  const [order, setOrder] = useState<string[]>([])
  const byId = new Map(tabs.map((tab) => [tab.id, tab]))
  const ids = reconcileTabOrder(order, tabs)
  if (
    ids.length !== order.length ||
    ids.some((id, index) => id !== order[index])
  )
    setOrder(ids)

  const previous = useRef<{
    ids: string[]
    activeId: string | undefined
    context: string | null
  } | null>(null)
  useLayoutEffect(() => {
    const before = previous.current
    const realIds = ids.filter(
      (id) => !byId.get(id)?.placeholder && !byId.get(id)?.hidden,
    )
    previous.current = { ids: realIds, activeId, context }
    if (!before?.activeId || context === null || before.context !== context)
      return
    const neighbor = tabAfterClose(
      before.ids,
      new Set(realIds),
      before.activeId,
      activeId,
    )
    if (neighbor && neighbor !== activeId) byId.get(neighbor)?.select()
  })

  const reorder = useCallback((visibleIds: string[]) => {
    setOrder((previousIds) => {
      const visible = new Set(visibleIds)
      const reordered = visibleIds[Symbol.iterator]()
      return previousIds.map((id) =>
        visible.has(id) ? (reordered.next().value ?? id) : id,
      )
    })
  }, [])

  return {
    tabs: ids.flatMap((id) => {
      const tab = byId.get(id)
      return tab && !tab.hidden ? [tab] : []
    }),
    reorder,
  }
}
