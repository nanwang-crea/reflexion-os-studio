import { createHash } from 'node:crypto'
import type { StreamChatOptions } from '../types.js'

export function recoverableTask(options: StreamChatOptions, request: unknown) {
  const task = options.mediaTask
  const fingerprint =
    task &&
    createHash('sha256')
      .update(JSON.stringify([task.fingerprintScope, options.headers, request]))
      .digest('hex')
  return {
    id: fingerprint ? task?.load(fingerprint) : undefined,
    save: (id: string) => {
      if (fingerprint) task?.save(fingerprint, id)
    },
    clear: () => task?.clear(),
  }
}
