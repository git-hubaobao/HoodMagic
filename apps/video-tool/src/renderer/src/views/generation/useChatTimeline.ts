import { useCallback, useEffect, useRef, useState } from 'react'
import type { VideoToolApi } from '../../../../shared/video'
import type { ChatTimelineEntry } from '../../../../shared/workbench/chatAudio'
import type { ChatAudioMessagesController } from '../../features/chatAudio/ChatAudioMessagesController'
const cache = new Map<string, { entries: ChatTimelineEntry[]; cursor: string | undefined }>()
const initial = () => ({ busy: false, again: false, entries: [] as ChatTimelineEntry[], cursor: undefined as string | undefined })
export function useChatTimeline(api: VideoToolApi, workspaceItemId: string, messages: ChatAudioMessagesController, sourceIdentity: unknown) {
  const [entries, setEntries] = useState<readonly ChatTimelineEntry[]>([]), [cursor, setCursor] = useState<string>(), [loading, setLoading] = useState(true), [error, setError] = useState(false)
  const scope = useRef(initial())
  const refresh = useCallback(async (more = false): Promise<void> => {
    const state = scope.current
    if (state.busy) { if (!more) state.again = true; return }
    state.busy = true; setLoading(true); setError(false)
    try {
      const result = await api.listChatTimeline({ workspaceItemId, limit: 40, ...(more && state.cursor ? { cursor: state.cursor } : {}) })
      if (scope.current !== state) return
      if (result.workspaceItemId !== workspaceItemId || !Array.isArray(result.items)) throw new Error('Invalid history page')
      // Refresh only the newest boundary, preserving already loaded older messages.
      const loaded = [...new Map([...state.entries, ...result.items].map(entry => [`${entry.kind}:${entry.id}`, entry])).values()]
      await messages.loadMessages(loaded.filter(entry => entry.kind === 'audio').map(entry => entry.id))
      if (scope.current !== state) return
      if (more || state.entries.length === 0 || !state.cursor && loaded.length < result.total) state.cursor = result.nextCursor
      state.entries = loaded
      cache.set(workspaceItemId, { entries: loaded, cursor: state.cursor })
      setEntries(loaded); setCursor(state.cursor)
    } catch { if (scope.current === state) setError(true) }
    finally {
      state.busy = false
      if (scope.current === state) { setLoading(false); if (state.again) { state.again = false; void refresh() } }
    }
  }, [api, workspaceItemId, messages])
  useEffect(() => { scope.current = { ...initial(), ...cache.get(workspaceItemId) }; setEntries([]); setCursor(scope.current.cursor); setLoading(true); void refresh(); return () => { scope.current = initial() } }, [refresh])
  useEffect(() => { void refresh() }, [refresh, sourceIdentity])
  useEffect(() => api.onChatAudioChanged(owner => { if (owner === workspaceItemId) void refresh() }), [api, refresh, workspaceItemId])
  useEffect(() => {
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      if (messages.getSnapshot().items.some(item => item.generation.runs.some(run => !['succeeded', 'failed', 'cancelled', 'interrupted', 'abandoned'].includes(run.status)))) void refresh()
    }, 2000)
    return () => clearInterval(interval)
  }, [messages, refresh])
  return { entries, hasMore: Boolean(cursor), loading, error, refresh, loadMore: () => refresh(true) }
}
