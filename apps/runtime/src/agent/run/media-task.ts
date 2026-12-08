import type { Run } from '@reflexion-os-studio/contracts'
import type { Store } from '../../store/index.js'
import type { StreamChatOptions } from '../../provider/types.js'

export function mediaTaskFor(
  store: Store,
  run: Run,
  credentialRef: string | undefined,
): StreamChatOptions['mediaTask'] {
  let owner = run.id
  return {
    fingerprintScope: credentialRef ?? '',
    load: (fingerprint) => {
      let candidate: Run | null = run
      const visited = new Set<string>()
      while (
        candidate &&
        candidate.sessionId === run.sessionId &&
        !visited.has(candidate.id)
      ) {
        if (candidate.status === 'completed') return
        visited.add(candidate.id)
        const task = store.runs.getMediaJob(candidate.id)
        if (task) {
          if (task.fingerprint !== fingerprint) return
          owner = candidate.id
          return task.id
        }
        candidate = candidate.retryOfRunId
          ? store.runs.get(candidate.retryOfRunId)
          : null
      }
    },
    save: (fingerprint, id) => {
      owner = run.id
      store.runs.setMediaJob(owner, { fingerprint, id })
    },
    clear: () => store.runs.setMediaJob(owner, null),
  }
}
