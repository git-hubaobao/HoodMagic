import type { ChatGenerationMode, ChatWorkspaceItem } from '@hoodmagic/storage'
import { useCallback, useEffect, useReducer, useRef } from 'react'
import type { VideoToolApi } from '../../../shared/video'
import { workspaceLeaveBarrier } from './WorkspaceLeaveBarrier'
import { chatVideoDraftCache } from '../views/generation/ChatVideoDraftCache'

type Mode = ChatGenerationMode

/** Keep local intent above asynchronous session snapshots; Main stores only the targeted field. */
export function useChatGenerationMode(
  api: VideoToolApi | undefined,
  onError: (message: string) => void,
  language: 'zh' | 'en' = 'zh',
) {
  const choices = useRef(new Map<string, Mode>())
  const [, renderChoice] = useReducer((revision: number) => revision + 1, 0)
  const writes = useRef(new Map<string, Promise<void>>())
  const unsaved = useRef(new Map<string, Mode>())
  const owner = useRef(crypto.randomUUID())
  const select = useCallback(
    (itemId: string, mode: Mode) => {
      const changed = choices.current.get(itemId) !== mode
      choices.current.set(itemId, mode)
      // A native result can select its mode after task navigation already
      // rendered. Publish local intent now, before an asynchronous save or a
      // later session snapshot, so the media composer follows the result.
      if (changed) renderChoice()
      if (!api) return
      unsaved.current.set(itemId, mode)
      const cacheOwner = chatVideoDraftCache.acquire(itemId)
      const previous = writes.current.get(itemId) ?? Promise.resolve()
      const next = previous.catch(() => undefined).then(() => cacheOwner.active ? api.setChatGenerationMode(itemId, mode) : undefined).then(() => {
        if (writes.current.get(itemId) === next) unsaved.current.delete(itemId)
      })
      writes.current.set(itemId, next)
      void next
        .catch(() => {
          if (writes.current.get(itemId) === next)
            onError(
              language === 'zh'
                ? '聊天模式保存失败，请重新选择后重试。'
                : 'Chat mode could not be saved. Select it again to retry.',
            )
        })
        .finally(() => {
          if (writes.current.get(itemId) === next) writes.current.delete(itemId)
        })
    },
    [api, onError, language],
  )
  useEffect(() => chatVideoDraftCache.subscribeDeletion((id) => {
    if (choices.current.delete(id)) renderChoice()
    writes.current.delete(id); unsaved.current.delete(id)
  }), [])
  useEffect(() => workspaceLeaveBarrier.register({
    id: `chat-modes:${owner.current}`,
    prepare: async (reason) => {
      if (reason === 'settings-close') return
      for (const [itemId, mode] of unsaved.current) {
        if (!writes.current.has(itemId)) select(itemId, mode)
      }
      while (writes.current.size) await Promise.all([...writes.current.values()])
    },
  }), [select])
  return {
    select,
    forChat: (item: ChatWorkspaceItem): Mode => choices.current.get(item.id) ?? (item.generationMode === 'text' ? 'video' : item.generationMode ?? 'video'),
  }
}
