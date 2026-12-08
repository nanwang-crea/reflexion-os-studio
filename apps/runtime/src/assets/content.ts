import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { isAbsolute, relative, sep } from 'node:path'
import { hasSensitivePathSegments } from '../agent/permissions/escalation.js'

/** Open only regular files contained in the managed assets directory. */
export async function openAssetContent(
  dataDir: string,
  path: string,
  limit: number,
) {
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
    const file = await open(target, flags)
    try {
      const stat = await file.stat()
      if (
        stat.isFile() &&
        stat.size <= limit &&
        info.ino === stat.ino &&
        info.dev === stat.dev
      )
        return { file, size: stat.size }
    } catch {
      // Close the handle if stat fails.
    }
    await file.close()
  } catch {
    return null
  }
  return null
}

export async function readAssetContent(
  dataDir: string,
  path: string,
  limit: number,
  range?: { offset: number; size: number; length: number },
): Promise<Buffer | null> {
  const opened = await openAssetContent(dataDir, path, limit)
  if (!opened) return null
  const { file, size } = opened
  try {
    if (range && (size !== range.size || range.offset >= size)) return null
    const end = range ? Math.min(range.length, size - range.offset) : size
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
  } catch {
    return null
  } finally {
    await file.close()
  }
}
