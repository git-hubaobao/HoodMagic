import type { VideoAnnotationMaterialProjection, VideoPrimarySourceIdentity } from '@hoodmagic/video-core'
import { type SetStateAction, useCallback, useEffect, useRef, useState } from 'react'
import type { ChatVideoOperationDraftSnapshot } from '../../../../shared/ipc/videoAnnotation'
import type { VideoToolApi } from '../../../../shared/video'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import {
  mergeOperationDraftSnapshot,
  replaceOperationSource,
  type SharedOperationDraft,
} from '../../components/generation/SharedOperationDraft'
import {
  chatOperationDraftKey,
  readChatOperationDraft,
  rememberChatOperationSource,
  requestedChatOperationSource,
} from './ChatVideoComposerController'

const identity = (value: unknown) => JSON.stringify(value)
const configuration = (draft: SharedOperationDraft) => {
  const { annotationDocument: _document, ...rest } = draft
  return identity(rest)
}
const promptSnapshot = (draft: SharedOperationDraft) =>
  identity([draft.prompt, draft.annotationPrompt, draft.annotationDocument])
/** Edit drafts have one Main authority; localStorage is read only for migration. */
export function useChatVideoOperationDraft(
  api: VideoToolApi,
  workspaceItemId: string,
  operation: 'edit' | 'extend',
  modelConfigId: string,
) {
  const owner = useRef(crypto.randomUUID())
  const requested = useRef(requestedChatOperationSource(workspaceItemId, operation)).current
  const [draft, renderDraft] = useState<SharedOperationDraft>(() =>
    readChatOperationDraft(workspaceItemId, operation, modelConfigId, requested),
  )
  const current = useRef(draft)
  const [materials, setMaterials] = useState<readonly VideoAnnotationMaterialProjection[]>([])
  const [loading, setLoading] = useState(operation === 'edit')
  const [error, setError] = useState('')
  const revision = useRef(0)
  const persisted = useRef('')
  const persistedPrompt = useRef('')
  const persistedDraft = useRef<SharedOperationDraft | undefined>(undefined)
  const alive = useRef(true)
  const intent = useRef(0)
  const ready = useRef(operation === 'extend')
  const promptConflict = useRef(false)
  const writes = useRef<Promise<void>>(Promise.resolve())
  const key = chatOperationDraftKey(workspaceItemId, operation)
  const setDraft = useCallback(
    (value: SetStateAction<SharedOperationDraft>) => {
      const next = typeof value === 'function' ? value(current.current) : value
      current.current = next
      rememberChatOperationSource(workspaceItemId, operation, next.source)
      renderDraft(next)
    },
    [workspaceItemId, operation],
  )
  const applySnapshot = useCallback(
    (snapshot: ChatVideoOperationDraftSnapshot, fallback: SharedOperationDraft) => {
      const next = snapshot.draft ?? fallback
      revision.current = snapshot.revision
      persisted.current = configuration(next)
      persistedPrompt.current = promptSnapshot(next)
      persistedDraft.current = structuredClone(next)
      promptConflict.current = false
      setDraft(next)
      setMaterials(snapshot.materials)
    },
    [setDraft],
  )
  const flush = useCallback(async () => {
    const ownerIntent = intent.current
    const source = current.current.source
    const save = async () => {
      if (operation !== 'edit') return
      if (!ready.current) throw Error('The video edit draft has not loaded')
      for (;;) {
        if (!alive.current || ownerIntent !== intent.current || identity(current.current.source) !== identity(source))
          throw Error('Video edit target changed while saving')
        if (promptConflict.current) throw Error('Video edit prompt changed in another editor')
        if (!source || configuration(current.current) === persisted.current) return
        const snapshot = structuredClone(current.current)
        const result = await api.writeChatVideoOperationDraft({
          workspaceItemId,
          source,
          operationId: crypto.randomUUID(),
          expectedRevision: revision.current,
          draft: snapshot,
        })
        if (!alive.current || ownerIntent !== intent.current || identity(current.current.source) !== identity(source))
          throw Error('Video edit target changed while saving')
        const saved = result.draft ?? snapshot
        revision.current = result.revision
        persisted.current = configuration(saved)
        persistedPrompt.current = promptSnapshot(saved)
        persistedDraft.current = structuredClone(saved)
        setMaterials(result.materials)
        // A save acknowledgement owns only the frozen write. Later local text
        // remains dirty and is drained by the next iteration, as one snapshot.
        setDraft(mergeOperationDraftSnapshot(snapshot, current.current, saved))
      }
    }
    const pending = writes.current.then(save)
    writes.current = pending.catch(() => {})
    try {
      await pending
      if (alive.current) setError('')
      return structuredClone(current.current)
    } catch (failure) {
      if (alive.current) setError('Video edit draft could not be saved. Your input is preserved.')
      throw failure
    }
  }, [api, operation, workspaceItemId, setDraft])
  useEffect(
    () =>
      workspaceLeaveBarrier.register({
        id: `chat-video-operation:${owner.current}`,
        prepare: async (reason) => {
          if (reason !== 'settings-close') await flush()
        },
      }),
    [flush],
  )
  const refresh = useCallback(
    async (source = current.current.source) => {
      if (operation !== 'edit') return
      const ownerIntent = intent.current
      const baseline = persistedDraft.current ?? structuredClone(current.current)
      const result = await api.readChatVideoOperationDraft({ workspaceItemId, ...(source ? { source } : {}) })
      if (
        !alive.current ||
        ownerIntent !== intent.current ||
        identity(source) !== identity(current.current.source) ||
        result.revision <= revision.current
      )
        return
      if (!result.draft) return
      const localPrompt = promptSnapshot(current.current)
      const remotePrompt = promptSnapshot(result.draft)
      if (
        localPrompt !== promptSnapshot(baseline) &&
        remotePrompt !== promptSnapshot(baseline) &&
        localPrompt !== remotePrompt
      ) {
        promptConflict.current = true
        setError('The video edit prompt changed in another editor. Your local input is preserved.')
        return
      }
      revision.current = result.revision
      setMaterials(result.materials)
      const merged = mergeOperationDraftSnapshot(baseline, current.current, result.draft)
      persisted.current = configuration(result.draft)
      persistedPrompt.current = promptSnapshot(result.draft)
      persistedDraft.current = structuredClone(result.draft)
      setDraft(merged)
    },
    [api, workspaceItemId, operation, setDraft],
  )
  const selectSource = useCallback(
    async (source: VideoPrimarySourceIdentity) => {
      if (operation === 'extend') {
        setDraft((previous) => replaceOperationSource(previous, source))
        return
      }
      await flush()
      const token = ++intent.current
      setLoading(true)
      const initial = current.current.source
        ? readChatOperationDraft(workspaceItemId, 'edit', modelConfigId, source)
        : replaceOperationSource(current.current, source)
      try {
        const result = await api.readChatVideoOperationDraft({ workspaceItemId, source })
        const saved = await api.writeChatVideoOperationDraft({
          workspaceItemId,
          source,
          operationId: crypto.randomUUID(),
          expectedRevision: result.revision,
          draft: result.draft ?? initial,
          migrateIfEmpty: !result.draft,
        })
        if (alive.current && token === intent.current) {
          applySnapshot(saved, initial)
          ready.current = true
          setError('')
        }
      } catch (failure) {
        if (alive.current && token === intent.current)
          setError('Could not open this source draft. The previous draft is preserved.')
        throw failure
      } finally {
        if (alive.current && token === intent.current) setLoading(false)
      }
    },
    [api, workspaceItemId, operation, modelConfigId, flush, applySnapshot, setDraft],
  )
  useEffect(() => {
    alive.current = true
    if (operation === 'extend')
      return () => {
        alive.current = false
      }
    const token = ++intent.current
    ready.current = false
    void (async () => {
      try {
        const result = await api.readChatVideoOperationDraft({
          workspaceItemId,
          ...(requested ? { source: requested } : {}),
        })
        let resolved = result
        const legacy = current.current
        if (!result.draft && legacy.source)
          resolved = await api.writeChatVideoOperationDraft({
            workspaceItemId,
            source: legacy.source,
            operationId: crypto.randomUUID(),
            expectedRevision: result.revision,
            draft: legacy,
            migrateIfEmpty: true,
          })
        if (!alive.current || token !== intent.current) return
        applySnapshot(resolved, legacy)
        ready.current = true
        setError('')
      } catch {
        if (alive.current && token === intent.current) setError('Could not load the saved video edit draft.')
      } finally {
        if (alive.current && token === intent.current) setLoading(false)
      }
    })()
    const off = api.onChatVideoOperationDraftChanged?.((event) => {
      if (event.workspaceItemId === workspaceItemId && identity(event.source) === identity(current.current.source))
        void writes.current
          .then(() => refresh(event.source))
          .catch(() => {
            if (alive.current) setError('Could not refresh saved annotations.')
          })
    })
    return () => {
      alive.current = false
      ++intent.current
      off?.()
    }
  }, [api, workspaceItemId, operation, applySnapshot, refresh, requested])
  useEffect(() => {
    if (operation === 'extend') {
      try {
        localStorage.setItem(key, identity(draft))
        if (draft.source) localStorage.setItem(`${key}:${identity(draft.source)}`, identity(draft))
      } catch {
        /* In-memory extension draft remains usable. */
      }
      return
    }
    if (!ready.current || loading) return
    const timer = window.setTimeout(() => {
      void flush().catch(() => {})
    }, 180)
    return () => window.clearTimeout(timer)
  }, [draft, operation, key, loading, flush])
  const retry = async () => {
    const ownerIntent = intent.current
    const source = current.current.source
    setLoading(true)
    try {
      await writes.current
      const result = await api.readChatVideoOperationDraft({ workspaceItemId, ...(source ? { source } : {}) })
      if (!alive.current || ownerIntent !== intent.current || identity(source) !== identity(current.current.source))
        return
      if (promptConflict.current) throw Error('A conflicting prompt must be recovered explicitly')
      if (result.draft && configuration(current.current) !== persisted.current) {
        const localPromptChanged = promptSnapshot(current.current) !== persistedPrompt.current
        const remotePromptChanged = promptSnapshot(result.draft) !== persistedPrompt.current
        if (
          localPromptChanged &&
          remotePromptChanged &&
          promptSnapshot(current.current) !== promptSnapshot(result.draft)
        ) {
          promptConflict.current = true
          throw Error('Video edit prompt changed in another editor')
        }
        setDraft(mergeOperationDraftSnapshot(persistedDraft.current ?? current.current, current.current, result.draft))
        revision.current = result.revision
        persisted.current = configuration(result.draft)
        persistedPrompt.current = promptSnapshot(result.draft)
        persistedDraft.current = structuredClone(result.draft)
        ready.current = true
        await flush()
        await refresh()
      } else {
        applySnapshot(result, current.current)
        ready.current = true
      }
      if (alive.current && ownerIntent === intent.current) setError('')
    } catch {
      if (alive.current && ownerIntent === intent.current) setError('Could not recover the saved video edit draft.')
    } finally {
      if (alive.current && ownerIntent === intent.current) setLoading(false)
    }
  }
  useEffect(
    () => () => {
      void flush().catch(() => {})
    },
    [flush],
  )
  return {
    draft,
    setDraft,
    materials,
    loading,
    error,
    flush,
    refresh,
    selectSource,
    retry,
    getDraft: () => current.current,
  }
}
