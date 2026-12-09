export function readXml(
  parts: Map<string, Uint8Array>,
  path: string,
): Document {
  const bytes = parts.get(path)
  if (!bytes) throw new Error('文档缺少必要内容。')
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('文档 XML 格式无效。')
  const document = new DOMParser().parseFromString(xml, 'application/xml')
  if (document.getElementsByTagNameNS('*', 'parsererror').length) {
    throw new Error('文档 XML 格式无效。')
  }
  return document
}

export function descendants(node: Document | Element, tag: string): Element[] {
  return Array.from(node.getElementsByTagNameNS('*', tag))
}

export function children(node: Element, tag: string): Element[] {
  return Array.from(node.children).filter((child) => child.localName === tag)
}

export function attribute(node: Element, name: string): string | undefined {
  return Array.from(node.attributes).find((item) => item.localName === name)
    ?.value
}

export function resolvePart(
  source: string,
  target: string,
): string | undefined {
  if (/^[a-z][a-z\d+.-]*:|^\/\/|[\\?#]/i.test(target)) return undefined
  const path = target.startsWith('/') ? [] : source.split('/').slice(0, -1)
  for (const segment of target.split('/')) {
    if (segment === '..') {
      if (!path.length) return undefined
      path.pop()
    } else if (segment && segment !== '.') {
      path.push(segment)
    }
  }
  return path.join('/')
}

export function readRelationships(
  parts: Map<string, Uint8Array>,
  source: string,
): Map<string, string> {
  const segments = source.split('/')
  const name = segments.pop()
  const path = [...segments, '_rels', `${name}.rels`].join('/')
  const relations = new Map<string, string>()
  if (!parts.has(path)) return relations
  for (const relation of descendants(readXml(parts, path), 'Relationship')) {
    const id = relation.getAttribute('Id')
    const target = relation.getAttribute('Target')
    if (!id || !target || relation.getAttribute('TargetMode') === 'External')
      continue
    const resolved = resolvePart(source, target)
    if (resolved) relations.set(id, resolved)
  }
  return relations
}

export const previewImageTypes = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['bmp', 'image/bmp'],
])

export function imageType(path: string): string | undefined {
  return previewImageTypes.get(path.split('.').pop()?.toLowerCase() ?? '')
}
