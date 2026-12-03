import type { AgentBrowserRuntime } from '@reflexion-os-studio/contracts'

/** Production browser capability belongs to the desktop host, never a second browser. */
export class EmbeddedBrowserRuntime {
  constructor(private available: boolean) {}
  useEmbedded(): void {
    this.available = true
  }
  get status(): AgentBrowserRuntime {
    return {
      engine: 'cef',
      systemChromeAvailable: false,
      state: this.available ? 'installed' : 'failed',
      phase: this.available ? 'ready' : 'failed',
      progress: null,
      version: 'CEF 154',
      error: this.available ? null : 'runtime-unavailable',
    }
  }
  install(): AgentBrowserRuntime {
    return this.status
  }
  cancel(): AgentBrowserRuntime {
    return this.status
  }
  async shutdown(): Promise<void> {}
}
