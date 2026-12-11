import { parseAddChatResultToCanvasRequest } from '../../../../shared/ipc/chatResultCanvasTransferValidation'
import type { PendingCanvasTransferStore } from './ChatResultCanvasTransferController'

const pendingKey = 'hoodmagic.chat-result-canvas.pending.v1'
const recentKey = 'hoodmagic.chat-result-canvas.recent.v1'
/** Profile-local recovery journal: identities and a short label only, never recipes, paths or URLs. */
export function pendingCanvasTransferStore(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): PendingCanvasTransferStore {
  return {
    load() {
      try {
        const text = storage.getItem(pendingKey)
        if (!text || text.length > 6000) return undefined
        const value = JSON.parse(text) as Record<string, unknown>
        const request = parseAddChatResultToCanvasRequest(value.request)
        const mediaKind = value.mediaKind
        if (!['image', 'video', 'audio', 'speech', 'music', 'video_to_sound', 'text_to_sound'].includes(String(mediaKind)) || typeof value.title !== 'string') return undefined
        const failure = value.failure && typeof value.failure === 'object' && 'code' in value.failure &&
          typeof value.failure.code === 'string' && 'retryable' in value.failure && typeof value.failure.retryable === 'boolean' ?
          { code: value.failure.code.slice(0, 100), retryable: value.failure.retryable } : undefined
        return { request, intent: { source: request.source, mediaKind: mediaKind as 'image' | 'video' | 'audio' | 'speech' | 'music' | 'video_to_sound' | 'text_to_sound', title: value.title.slice(0, 240) }, ...(failure ? { failure } : {}), ...(typeof value.targetTitle === 'string' ? { targetTitle: value.targetTitle.slice(0, 240) } : {}) }
      } catch { return undefined }
    },
    save({ request, intent, failure, targetTitle }) {
      try { storage.setItem(pendingKey, JSON.stringify({ request, title: intent.title.slice(0, 240), mediaKind: intent.mediaKind, ...(failure ? { failure } : {}), ...(targetTitle ? { targetTitle: targetTitle.slice(0, 240) } : {}) })) } catch { /* IPC idempotency still protects the live operation if profile storage is unavailable. */ }
    },
    clear() { try { storage.removeItem(pendingKey) } catch { /* No normal application data is deleted. */ } },
    recent() { try { return storage.getItem(recentKey) ?? undefined } catch { return undefined } },
    remember(id) { try { storage.setItem(recentKey, id) } catch { /* Preference only. */ } },
  }
}
