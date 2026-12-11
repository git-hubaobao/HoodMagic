import { parseConvertChatResultCanvasNodeRequest } from '../../../../shared/ipc/chatResultCanvasTransferValidation'
import type { PendingLegacyConversionStore } from './LegacyChatResultConversionController'

/** Separate from the Chat addition journal; contains only one node's identities and revision. */
export function pendingLegacyConversionStore(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
  workflowId: string,
): PendingLegacyConversionStore {
  const key = `hoodmagic.legacy-chat-conversion.pending.v1:${workflowId}`
  const load: PendingLegacyConversionStore['load'] = () => {
    try {
      const text = storage.getItem(key)
      if (!text || text.length > 2000) return undefined
      const value = JSON.parse(text) as Record<string, unknown>
      const request = parseConvertChatResultCanvasNodeRequest(value.request)
      if (request.workflowId !== workflowId) return undefined
      const failure =
        value.failure &&
        typeof value.failure === 'object' &&
        'code' in value.failure &&
        typeof value.failure.code === 'string' &&
        /^[a-z_]{1,100}$/u.test(value.failure.code) &&
        'retryable' in value.failure &&
        typeof value.failure.retryable === 'boolean'
          ? { code: value.failure.code, retryable: value.failure.retryable }
          : undefined
      return { request, ...(failure ? { failure } : {}) }
    } catch {
      return undefined
    }
  }
  return {
    load,
    save(value) {
      try {
        const request = parseConvertChatResultCanvasNodeRequest(value.request)
        if (request.workflowId !== workflowId) return
        const failure = value.failure
          ? {
              code: /^[a-z_]{1,100}$/u.test(value.failure.code) ? value.failure.code : 'transfer_outcome_unknown',
              retryable: value.failure.retryable,
            }
          : undefined
        storage.setItem(key, JSON.stringify({ request, ...(failure ? { failure } : {}) }))
      } catch {
        /* Main still protects the live operation by ID. */
      }
    },
    clear(operationId) {
      // A late receipt from an older instance must not erase a newer journal.
      try {
        if (load()?.request.operationId === operationId) storage.removeItem(key)
      } catch {
        /* Recovery remains safe. */
      }
    },
  }
}
