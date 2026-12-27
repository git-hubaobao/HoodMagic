import type { CreativeRequest } from '../../../../shared/creative/contracts'

const guarded = new Set(['startLocalAssistant', 'createProject', 'createSession', 'createTask', 'send', 'reanswer', 'continueAnswer', 'updateQueuedInput', 'unlinkObject', 'importInputFiles', 'reorderProjects'])
const storageKey = 'creative-pending-operations-v1'

/** Keep the original admission identity until both the acknowledgement and the
 * refreshed view are available. Reloading or retrying a lost acknowledgement
 * must query the original receipt, including for model submissions. */
export class CreativePendingOperations {
  private pending: Record<string, string> = {}
  constructor(private storage: Pick<Storage, 'getItem' | 'setItem'>, private digest = async (text: string) => {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
  }) {
    try {
      const stored: unknown = JSON.parse(storage.getItem(storageKey) ?? '{}')
      if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
        this.pending = Object.fromEntries(Object.entries(stored).filter(([key, value]) => /^[a-f0-9]{64}$/.test(key) && typeof value === 'string' && value.length <= 100))
      }
    } catch { /* A damaged browser cache is not a business receipt. */ }
  }

  async run<T>(request: CreativeRequest, execute: (request: CreativeRequest) => Promise<T>): Promise<T> {
    if (!guarded.has(request.type) || !('operationId' in request)) return execute(request)
    const { operationId, ...payload } = request
    const fingerprint = await this.digest(JSON.stringify(payload))
    const retained = this.pending[fingerprint] ?? operationId
    if (!this.pending[fingerprint]) {
      this.pending[fingerprint] = retained
      this.storage.setItem(storageKey, JSON.stringify(this.pending))
    }
    const result = await execute({ ...request, operationId: retained })
    if (this.pending[fingerprint] === retained) {
      const next = { ...this.pending }
      delete next[fingerprint]
      this.storage.setItem(storageKey, JSON.stringify(next))
      this.pending = next
    }
    return result
  }
}
