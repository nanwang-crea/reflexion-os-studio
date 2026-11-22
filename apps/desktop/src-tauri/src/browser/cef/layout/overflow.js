// Keep centered, oversized flow content inside the horizontal scroll range.
// No page zoom, font changes, data collection or privileged browser bindings.
;(() => {
  if (window !== window.top || !document.body) return
  const marker = Symbol.for('reflexion.browser.safe-overflow')
  if (window[marker]) return
  window[marker] = true
  const candidates = new Set()
  const dirty = new Set()
  let scheduled = false

  function inspect(element) {
    if (!(element instanceof HTMLElement) || !element.isConnected) return
    const style = getComputedStyle(element)
    const property =
      style.flexDirection === 'column' ? 'align-items' : 'justify-content'
    const alignment = style.getPropertyValue(property)
    if (
      !['flex', 'inline-flex'].includes(style.display) ||
      !['row', 'column'].includes(style.flexDirection) ||
      style.direction !== 'ltr' ||
      ['absolute', 'fixed'].includes(style.position) ||
      ['hidden', 'clip'].includes(style.overflowX) ||
      alignment !== 'center'
    ) {
      candidates.delete(element)
      return
    }
    candidates.add(element)
    const bounds = element.getBoundingClientRect()
    if (bounds.width <= 0) return
    const left = bounds.left + element.clientLeft
    const flow = [...element.children]
      .filter((child) => {
        const childStyle = getComputedStyle(child)
        return (
          !['absolute', 'fixed'].includes(childStyle.position) &&
          childStyle.transform === 'none'
        )
      })
      .map((child) => child.getBoundingClientRect())
    const overflowing =
      flow.some((child) => child.left < left - 1) &&
      flow.some((child) => child.right > left + element.clientWidth + 1)
    if (overflowing)
      element.style.setProperty(property, 'safe center', 'important')
  }

  function schedule(element) {
    if (element instanceof HTMLElement) dirty.add(element)
    if (scheduled) return
    scheduled = true
    requestAnimationFrame(() => {
      scheduled = false
      const work = [...dirty]
      dirty.clear()
      for (const node of work) inspect(node)
    })
  }

  function scan(root) {
    schedule(root)
    if (root instanceof Element)
      for (const node of root.querySelectorAll('*')) schedule(node)
  }

  scan(document.body)
  // Inspect new subtrees and changed ancestors, rather than rescanning the page
  // on every typing, animation or Agent update. Safe alignment centers normally
  // again as soon as there is enough room.
  new MutationObserver((records) => {
    for (const record of records) {
      for (
        let node = record.target;
        node instanceof HTMLElement;
        node = node.parentElement
      )
        schedule(node)
      for (const node of record.addedNodes) scan(node)
    }
  }).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'style'],
  })
  document.addEventListener(
    'load',
    (event) => {
      for (
        let node = event.target;
        node instanceof HTMLElement;
        node = node.parentElement
      )
        schedule(node)
    },
    true,
  )
  window.addEventListener(
    'resize',
    () => {
      for (const element of candidates) {
        if (element.isConnected) schedule(element)
        else candidates.delete(element)
      }
    },
    { passive: true },
  )
})()
