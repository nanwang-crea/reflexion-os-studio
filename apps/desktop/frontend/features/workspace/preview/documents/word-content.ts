import type { DocumentBlock, DocumentRun } from './document-content'
import { attribute, children, descendants } from './office-xml'

function wordRuns(node: Element): DocumentRun[] {
  return descendants(node, 'r').map((run) => {
    const properties = children(run, 'rPr')[0]
    const text = Array.from(run.children)
      .map((child) => {
        if (child.localName === 't') return child.textContent ?? ''
        if (child.localName === 'tab') return '\t'
        return child.localName === 'br' || child.localName === 'cr' ? '\n' : ''
      })
      .join('')
    const enabled = (tag: string) => {
      const property = properties && children(properties, tag)[0]
      return (
        property !== undefined &&
        !['0', 'false', 'off'].includes(attribute(property, 'val') ?? '')
      )
    }
    return { text, bold: enabled('b'), italic: enabled('i') }
  })
}

export function wordBlocks(
  body: Element,
  relations: Map<string, string>,
): DocumentBlock[] {
  const blocks: DocumentBlock[] = []
  for (const item of Array.from(body.children)) {
    if (item.localName === 'p') {
      const properties = children(item, 'pPr')[0]
      const style = properties && children(properties, 'pStyle')[0]
      const heading = style
        ? /^heading([1-6])$/i.exec(attribute(style, 'val') ?? '')
        : null
      const runs = wordRuns(item)
      if (runs.some(({ text }) => !!text)) {
        blocks.push({
          kind: 'paragraph',
          runs,
          heading: heading ? Number(heading[1]) : undefined,
        })
      }
      for (const image of descendants(item, 'blip')) {
        const path = relations.get(attribute(image, 'embed') ?? '')
        if (path) blocks.push({ kind: 'image', path, alt: '文档图片' })
      }
    } else if (item.localName === 'tbl') {
      blocks.push({
        kind: 'table',
        rows: children(item, 'tr').map((row) =>
          children(row, 'tc').map((cell) =>
            children(cell, 'p')
              .map((paragraph) =>
                wordRuns(paragraph)
                  .map(({ text }) => text)
                  .join(''),
              )
              .join('\n'),
          ),
        ),
      })
    } else if (item.localName === 'sdt') {
      const content = children(item, 'sdtContent')[0]
      if (content) blocks.push(...wordBlocks(content, relations))
    }
    if (blocks.length > 2000) break
  }
  return blocks
}
