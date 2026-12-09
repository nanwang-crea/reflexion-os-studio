import { unzipSync } from 'fflate'

const MAX_BYTES = 48 * 1024 * 1024
const MAX_PART_BYTES = 16 * 1024 * 1024
const MAX_ENTRIES = 3000

export function readOfficeArchive(
  bytes: Uint8Array,
  include: (path: string) => boolean,
): Map<string, Uint8Array> {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error('文件格式不符，或文件受到密码保护。')
  }
  let entries = 0
  let total = 0
  const parts = unzipSync(bytes, {
    filter({ name, originalSize }) {
      total += originalSize
      if (
        ++entries > MAX_ENTRIES ||
        total > MAX_BYTES ||
        originalSize > MAX_PART_BYTES
      ) {
        throw new Error('文档展开后的内容过大，无法预览。')
      }
      return include(name)
    },
  })
  return new Map(Object.entries(parts))
}

export function decodePreviewBytes(dataUrl: string): Uint8Array {
  const value = atob(dataUrl.slice(dataUrl.indexOf(',') + 1))
  const bytes = new Uint8Array(value.length)
  for (let index = 0; index < value.length; index++) {
    bytes[index] = value.charCodeAt(index)
  }
  return bytes
}
