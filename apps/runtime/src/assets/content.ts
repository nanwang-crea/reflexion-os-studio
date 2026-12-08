import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { isAbsolute, relative, sep } from 'node:path'
import { hasSensitivePathSegments } from '../agent/permissions/escalation.js'

/** Bound allocation and IO before decoding any preview or model image. */
export async function readAssetContent(
  dataDir: string,
  path: string,
  limit: number,
  range?: { offset: number; size: number; length: number },
): Promise<Buffer | null> {
  try {
    const info = await lstat(path)
    if (!info.isFile() || info.isSymbolicLink() || info.size > limit)
      return null
    const [root, target] = await Promise.all([
      realpath(dataDir),
      realpath(path),
    ])
    // Internal assets must be readable inside the otherwise protected data root.
    // Keep containment and credential-name denial rather than granting that root.
    const rel = relative(root, target)
    if (
      rel === '..' ||
      rel.startsWith('../') ||
      rel.startsWith('..\\') ||
      isAbsolute(rel) ||
      rel.split(sep)[0] !== 'assets' ||
      hasSensitivePathSegments(rel)
    )
      return null
    // Windows has no O_NOFOLLOW; lstat/realpath checks still apply there.
    const flags =
      constants.O_RDONLY |
      (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW)
    const file = await open(path, flags)
    try {
      const stat = await file.stat()
      if (!stat.isFile() || stat.size > limit) return null
      if (range && (stat.size !== range.size || range.offset >= stat.size))
        return null
      const end = range
        ? Math.min(range.length, stat.size - range.offset)
        : stat.size
      const buffer = Buffer.alloc(end + (range ? 0 : 1))
      const offset = range?.offset ?? 0
      let length = 0
      while (length < buffer.length) {
        const { bytesRead } = await file.read(
          buffer,
          length,
          buffer.length - length,
          offset + length,
        )
        if (!bytesRead) break
        length += bytesRead
      }
      return length === end ? buffer.subarray(0, length) : null
    } finally {
      await file.close()
    }
  } catch {
    return null
  }
}
