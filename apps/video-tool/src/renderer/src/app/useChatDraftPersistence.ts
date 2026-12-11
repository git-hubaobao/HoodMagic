import type { ChatVideoDraft } from '@hoodmagic/storage'
import { useCallback, useEffect, useRef } from 'react'
import type { VideoToolApi } from '../../../shared/video'
import { workspaceLeaveBarrier } from './WorkspaceLeaveBarrier'
import { chatVideoDraftCache } from '../views/generation/ChatVideoDraftCache'

/** Preserve ordering when rapid prompt edits overlap Main's asynchronous writes. */
export function useChatDraftPersistence(
  api: VideoToolApi | undefined,
  onError: (message: string) => void,
  language: 'zh' | 'en',
) {
  const writes = useRef(new Map<string, Promise<void>>())
  const unsaved = useRef(new Map<string, ChatVideoDraft>())
  const owner = useRef(crypto.randomUUID())
  const persist = useCallback(
    (itemId: string, draft: ChatVideoDraft) => {
      if (!api) return
      // Keep the exact submitted snapshot for a failed-write retry at the leave barrier.
      const snapshot = structuredClone(draft)
      const cacheOwner = chatVideoDraftCache.acquire(itemId)
      unsaved.current.set(itemId, snapshot)
      const previous = writes.current.get(itemId) ?? Promise.resolve()
      const next = previous
        .catch(() => undefined)
        .then(() => cacheOwner.active ? api.setChatVideoDraft(itemId, snapshot) : undefined)
        .then((saved) => {
          if (!cacheOwner.active) return
          if (unsaved.current.get(itemId) === snapshot) unsaved.current.delete(itemId)
          if (saved?.composer && writes.current.get(itemId) === next)
            window.dispatchEvent(
              new CustomEvent('hoodmagic-chat-draft-saved', {
                detail: { itemId, references: saved.composer.image.references },
              }),
            )
        })
      writes.current.set(itemId, next)
      void next
        .catch(() => {
          if (writes.current.get(itemId) === next)
            onError(language === 'zh' ? '聊天草稿保存失败，请稍后重试' : 'Could not save chat draft. Please retry.')
        })
        .finally(() => {
          if (writes.current.get(itemId) === next) writes.current.delete(itemId)
        })
    },
    [api, onError, language],
  )
  useEffect(() => chatVideoDraftCache.subscribeDeletion((id) => {
    writes.current.delete(id)
    unsaved.current.delete(id)
  }), [])
  useEffect(() => workspaceLeaveBarrier.register({
    id: `chat-drafts:${owner.current}`,
    prepare: async (reason) => {
      if (reason === 'settings-close') return
      // Retry failures from earlier edits once. New failures still reject this leave.
      for (const [itemId, draft] of unsaved.current) {
        if (!writes.current.has(itemId)) persist(itemId, draft)
      }
      while (writes.current.size) await Promise.all([...writes.current.values()])
    },
  }), [persist])
  return persist
}
