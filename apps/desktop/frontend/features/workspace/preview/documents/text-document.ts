import { readOfficeArchive } from './archive'
import type {
  DocumentBlock,
  DocumentContent,
  DocumentSection,
} from './document-content'
import {
  attribute,
  children,
  descendants,
  imageType,
  readRelationships,
  readXml,
  resolvePart,
} from './office-xml'
import { wordBlocks } from './word-content'

const MAX_SECTIONS = 100
const MAX_BLOCKS = 2000
const MAX_TABLE_ROWS = 200
const MAX_TABLE_COLUMNS = 60

function presentationSections(
  parts: Map<string, Uint8Array>,
): DocumentSection[] {
  const path = 'ppt/presentation.xml'
  const relations = readRelationships(parts, path)
  const slides = descendants(readXml(parts, path), 'sldId')
  return slides.slice(0, MAX_SECTIONS + 1).map((slide, index) => {
    const id = Array.from(slide.attributes).find(
      (item) => item.localName === 'id' && item.namespaceURI !== null,
    )?.value
    const target = id && relations.get(id)
    const blocks: DocumentBlock[] = []
    if (target && index < MAX_SECTIONS) {
      const document = readXml(parts, target)
      const slideRelations = readRelationships(parts, target)
      for (const item of descendants(document, 'spTree')[0]?.children ?? []) {
        for (const paragraph of descendants(item, 'p')) {
          const text = descendants(paragraph, 't')
            .map((node) => node.textContent)
            .join('')
          if (text) blocks.push({ kind: 'paragraph', runs: [{ text }] })
        }
        for (const image of descendants(item, 'blip')) {
          const path = slideRelations.get(attribute(image, 'embed') ?? '')
          if (path) blocks.push({ kind: 'image', path, alt: '幻灯片图片' })
        }
        if (blocks.length > MAX_BLOCKS) break
      }
    }
    return { name: `第 ${index + 1} 张`, blocks }
  })
}

function odfBlocks(node: Element): DocumentBlock[] {
  const blocks: DocumentBlock[] = []
  const walker = node.ownerDocument.createTreeWalker(node, 1)
  let current = walker.firstChild()
  while (current instanceof Element) {
    let handled = true
    if (current.localName === 'p' || current.localName === 'h') {
      const text = current.textContent ?? ''
      const heading =
        current.localName === 'h'
          ? Number(attribute(current, 'outline-level') ?? '1') || 1
          : undefined
      if (text.trim())
        blocks.push({ kind: 'paragraph', runs: [{ text }], heading })
      for (const image of descendants(current, 'image')) {
        const path = resolvePart('content.xml', attribute(image, 'href') ?? '')
        if (path) blocks.push({ kind: 'image', path, alt: '文档图片' })
      }
    } else if (current.localName === 'table') {
      blocks.push({
        kind: 'table',
        rows: descendants(current, 'table-row')
          .slice(0, MAX_TABLE_ROWS + 1)
          .map((row) =>
            children(row, 'table-cell')
              .slice(0, MAX_TABLE_COLUMNS + 1)
              .map((cell) =>
                descendants(cell, 'p')
                  .map((p) => p.textContent)
                  .join('\n'),
              ),
          ),
      })
    } else if (current.localName === 'image') {
      const path = resolvePart('content.xml', attribute(current, 'href') ?? '')
      if (path) blocks.push({ kind: 'image', path, alt: '文档图片' })
    } else handled = false

    if (blocks.length > MAX_BLOCKS) break
    if (!handled && walker.firstChild()) {
      current = walker.currentNode
      continue
    }
    let next = walker.nextSibling()
    while (!next && walker.parentNode() && walker.currentNode !== node) {
      next = walker.nextSibling()
    }
    current = next
  }
  return blocks
}

export function readTextDocument(
  bytes: Uint8Array,
  extension: string,
): DocumentContent {
  const parts = readOfficeArchive(
    bytes,
    (name) =>
      /^(word|ppt)\/.+\.(xml|rels)$/i.test(name) ||
      name === 'content.xml' ||
      (/^(word\/media|ppt\/media|Pictures)\//.test(name) &&
        imageType(name) !== undefined),
  )
  let sections: DocumentSection[]
  if (extension === 'docx') {
    const path = 'word/document.xml'
    const document = readXml(parts, path)
    const body = descendants(document, 'body')[0]
    if (!body) throw new Error('Word 文档缺少正文。')
    sections = [
      {
        name: '正文',
        blocks: wordBlocks(body, readRelationships(parts, path)),
      },
    ]
  } else if (extension === 'pptx') {
    sections = presentationSections(parts)
  } else {
    const content = readXml(parts, 'content.xml')
    const body = descendants(content, 'body')[0]
    if (!body) throw new Error('OpenDocument 文档缺少正文。')
    sections =
      extension === 'odp'
        ? descendants(body, 'page')
            .slice(0, MAX_SECTIONS + 1)
            .map((page, index) => ({
              name: attribute(page, 'name') ?? `第 ${index + 1} 张`,
              blocks: index < MAX_SECTIONS ? odfBlocks(page) : [],
            }))
        : [{ name: '正文', blocks: odfBlocks(body) }]
  }
  if (!sections.length) throw new Error('文档没有可预览的内容。')
  let truncated = sections.length > MAX_SECTIONS
  sections = sections.slice(0, MAX_SECTIONS)
  for (const section of sections) {
    if (section.blocks.length > MAX_BLOCKS) truncated = true
    section.blocks = section.blocks.slice(0, MAX_BLOCKS)
    for (const block of section.blocks) {
      if (block.kind !== 'table') continue
      if (block.rows.length > MAX_TABLE_ROWS) truncated = true
      block.rows = block.rows.slice(0, MAX_TABLE_ROWS).map((row) => {
        if (row.length > MAX_TABLE_COLUMNS) truncated = true
        return row.slice(0, MAX_TABLE_COLUMNS)
      })
    }
  }
  return { sections, media: parts, truncated }
}
