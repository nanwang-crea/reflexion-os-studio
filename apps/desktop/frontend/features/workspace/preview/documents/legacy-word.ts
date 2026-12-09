import { CFB } from 'xlsx'
import type { DocumentContent } from './document-content'

const MAX_CHARACTERS = 200_000
const MAX_PARAGRAPHS = 2000

/** Word 97–2003 body text via the MS-DOC FIB and CLX piece table. */
export function readLegacyWord(bytes: Uint8Array): DocumentContent {
  if (bytes[0] !== 0xd0 || bytes[1] !== 0xcf) {
    throw new Error('文件格式与 DOC 扩展名不符。')
  }
  const container = CFB.read(bytes, { type: 'array' })
  const stream = (name: string): Uint8Array => {
    const data = CFB.find(container, `/${name}`)?.content
    if (!data?.length) throw new Error('旧版 Word 文件缺少必要内容。')
    return new Uint8Array(data)
  }
  const word = stream('WordDocument')
  const fib = new DataView(word.buffer)
  if (
    word.length < 0x1aa ||
    fib.getUint16(0, true) !== 0xa5ec ||
    fib.getUint16(2, true) < 0x00c1
  ) {
    throw new Error('此 Word 版本需要另存为 DOCX 后预览。')
  }
  const flags = fib.getUint16(0x0a, true)
  if (flags & 0x8100) throw new Error('无法预览加密的 Word 文件。')
  const tableBytes = stream(flags & 0x0200 ? '1Table' : '0Table')
  const table = new DataView(tableBytes.buffer)
  let offset = fib.getUint32(0x01a2, true)
  const limit = offset + fib.getUint32(0x01a6, true)
  if (limit > table.byteLength) throw new Error('Word 文本索引无效。')
  while (offset + 3 <= limit && table.getUint8(offset) === 0x01) {
    offset += 3 + table.getUint16(offset + 1, true)
  }
  if (offset + 5 > limit || table.getUint8(offset) !== 0x02) {
    throw new Error('Word 文本索引无效。')
  }
  const size = table.getUint32(offset + 1, true)
  const start = offset + 5
  const pieces = (size - 4) / 12
  if (!Number.isInteger(pieces) || pieces < 1 || start + size > limit) {
    throw new Error('Word 文本索引无效。')
  }
  const bodyLength = fib.getUint32(0x4c, true)
  const end = Math.min(bodyLength, MAX_CHARACTERS)
  const chunks: string[] = []
  const ansi = new TextDecoder('windows-1252')
  const unicode = new TextDecoder('utf-16le')
  let covered = 0
  for (let index = 0; index < pieces && covered < end; index++) {
    const position = table.getUint32(start + index * 4, true)
    const next = Math.min(end, table.getUint32(start + (index + 1) * 4, true))
    const descriptor = start + (pieces + 1) * 4 + index * 8
    const raw = table.getUint32(descriptor + 2, true)
    const compressed = (raw & 0x40000000) !== 0
    const address = (raw & 0x3fffffff) / (compressed ? 2 : 1)
    const length = (next - position) * (compressed ? 1 : 2)
    if (
      position !== covered ||
      length < 0 ||
      !Number.isInteger(address) ||
      address + length > word.length
    ) {
      throw new Error('Word 文本索引无效。')
    }
    chunks.push(
      (compressed ? ansi : unicode).decode(
        word.subarray(address, address + length),
      ),
    )
    covered = next
  }
  if (covered !== end) throw new Error('Word 文本索引无效。')
  const paragraphs = chunks
    .join('')
    .replace(/[\r\v\f\u0007]/g, '\n')
    .replace(/[\u0000-\u0008\u000e-\u001f]/g, '')
    .split('\n')
    .filter((text) => text.trim().length > 0)
  return {
    sections: [
      {
        name: '正文',
        blocks: paragraphs
          .slice(0, MAX_PARAGRAPHS)
          .map((text) => ({ kind: 'paragraph', runs: [{ text }] })),
      },
    ],
    media: new Map(),
    truncated:
      bodyLength > MAX_CHARACTERS || paragraphs.length > MAX_PARAGRAPHS,
  }
}
