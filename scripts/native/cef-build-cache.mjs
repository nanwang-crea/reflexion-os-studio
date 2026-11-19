import { access, readdir, readFile, rm } from 'node:fs/promises'
import { join, isAbsolute } from 'node:path'

// CMake caches absolute build-tool paths. Temporary tools can disappear between
// builds, so discard only the stale configure cache and retain the CEF download.
export async function repairCefBuildCaches(target) {
  async function directories(path) {
    try {
      return (await readdir(path, { withFileTypes: true })).filter((entry) =>
        entry.isDirectory(),
      )
    } catch (error) {
      if (error.code === 'ENOENT') return []
      throw error
    }
  }
  let repaired = 0
  async function inspect(path, depth) {
    if (depth > 2) return
    for (const entry of await directories(path)) {
      const directory = join(path, entry.name)
      if (entry.name !== 'build') {
        await inspect(directory, depth + 1)
        continue
      }
      for (const dependency of await directories(directory)) {
        if (!dependency.name.startsWith('cef-dll-sys-')) continue
        const build = join(directory, dependency.name, 'out', 'build')
        let cache
        try {
          cache = await readFile(join(build, 'CMakeCache.txt'), 'utf8')
        } catch (error) {
          if (error.code === 'ENOENT') continue
          throw error
        }
        const tool = /^CMAKE_MAKE_PROGRAM:FILEPATH=(.+)$/m
          .exec(cache)?.[1]
          .trim()
        if (!tool || !isAbsolute(tool)) continue
        try {
          await access(tool)
        } catch (error) {
          if (error.code !== 'ENOENT') throw error
          await rm(join(build, 'CMakeCache.txt'), { force: true })
          await rm(join(build, 'CMakeFiles'), { recursive: true, force: true })
          repaired++
          console.log(`Reset stale CEF CMake tool cache: ${tool}`)
        }
      }
    }
  }
  await inspect(target, 0)
  return repaired
}
