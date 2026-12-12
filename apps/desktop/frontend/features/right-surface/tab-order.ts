let sequence = 0

export function nextSurfaceTabSequence(): number {
  return ++sequence
}

export interface OrderedTab {
  id: string
  openedAt?: number
}

export function reconcileTabOrder(
  previous: readonly string[],
  tabs: readonly OrderedTab[],
): string[] {
  const byId = new Map(tabs.map((tab) => [tab.id, tab]))
  const next = previous.filter((id) => byId.has(id))
  const retained = new Set(next)
  const opened = tabs
    .filter(({ id }) => !retained.has(id))
    .sort((left, right) => (left.openedAt ?? 0) - (right.openedAt ?? 0))
  for (const tab of opened) {
    // A browser event can be observed before the frame that renders its tab.
    const sequence = tab.openedAt
    const index =
      sequence === undefined
        ? -1
        : next.findIndex((id) => {
            const openedAt = byId.get(id)?.openedAt
            return openedAt !== undefined && openedAt > sequence
          })
    next.splice(index === -1 ? next.length : index, 0, tab.id)
  }
  return next
}

export function tabAfterClose(
  previous: readonly string[],
  current: ReadonlySet<string>,
  closed: string,
  active?: string,
): string | undefined {
  const index = previous.indexOf(closed)
  if (index === -1 || current.has(closed)) return undefined
  if (active !== undefined && current.has(active) && !previous.includes(active))
    return undefined
  return (
    previous.slice(index + 1).find((id) => current.has(id)) ??
    previous
      .slice(0, index)
      .reverse()
      .find((id) => current.has(id))
  )
}
