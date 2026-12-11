import type {
  VideoAnnotationDocument,
  VideoAnnotationDocumentRef,
  VideoAnnotationFrame,
  VideoAnnotationKeyframe,
  VideoAnnotationObject,
  VideoAnnotationPrompt,
  VideoAnnotationSaveRequest,
  VideoPrimarySourceIdentity,
} from '@hoodmagic/video-core'
import { isVideoAnnotationDescription, videoAnnotationEntryId } from '@hoodmagic/video-core'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { VideoToolApi } from '../../../../shared/video'
import { getVideoToolApi } from '../../api'
import {
  type AnnotationHistory,
  commitAnnotationHistory,
  hasAnnotationContent,
  redoAnnotationHistory,
  undoAnnotationHistory,
  upsertAnnotationEntry,
} from './videoAnnotationModel'
import { videoPrimarySourceIdentityKey } from './videoPrimarySourceIdentity'

/** Each host injects its own source admission and durable target save boundary. */
export type VideoAnnotationApi = Pick<
  VideoToolApi,
  'captureVideoAnnotationFrame' | 'loadVideoAnnotationDocument' | 'saveVideoAnnotationDocument'
> & {
  /** Renderer adapter into the owner's atomic prompt/annotation target transaction. */
  saveVideoAnnotationSnapshot?(
    request: VideoAnnotationSaveRequest,
    snapshot: { prompt: string; annotationPrompt: VideoAnnotationPrompt },
  ): Promise<VideoAnnotationDocumentRef>
}
const contentKey = (frames: readonly VideoAnnotationKeyframe[]) => JSON.stringify(frames.filter(hasAnnotationContent))
const normalizedFrames = (frames: readonly VideoAnnotationKeyframe[]) =>
  frames.map((item) => ({ ...item, entryId: videoAnnotationEntryId(item), description: item.description ?? '' }))

export function useVideoAnnotations({
  source,
  reference,
  contextKey,
  onError,
  api: injectedApi,
  chinese = true,
  twoLevelConfirmation = false,
  unifiedPrompt = false,
}: {
  source: VideoPrimarySourceIdentity | undefined
  reference: VideoAnnotationDocumentRef | undefined
  contextKey: string
  onError(message: string): void
  api?: VideoAnnotationApi | undefined
  chinese?: boolean
  /** The video edit session stages Add separately. Extension keeps its existing direct-save contract. */
  twoLevelConfirmation?: boolean
  /** Confirmed frame references do not require an independent description. */
  unifiedPrompt?: boolean
}) {
  const apiRef = useRef(injectedApi)
  apiRef.current = injectedApi
  const services = useCallback(() => apiRef.current ?? getVideoToolApi(), [])
  const language = useRef(chinese)
  language.current = chinese
  const sourceKey = videoPrimarySourceIdentityKey(source)
  const [history, setHistory] = useState<AnnotationHistory>({ past: [], present: [], future: [] })
  // Updates are synchronous at this boundary: blur/commit followed by Save in
  // the same browser event must serialize the last authored character.
  const historyRef = useRef(history)
  const [workingHistory, setWorkingHistory] = useState<AnnotationHistory>({ past: [], present: [], future: [] })
  const workingRef = useRef(workingHistory)
  const workingBefore = useRef<VideoAnnotationKeyframe | undefined>(undefined)
  const workingRestorePending = useRef(false)
  const [savedBaseline, setSavedBaseline] = useState<readonly VideoAnnotationKeyframe[]>([])
  const savedFrames = useRef<readonly VideoAnnotationKeyframe[]>([])
  const emptyEntry = () =>
    historyRef.current.present.find(
      (entry) =>
        !hasAnnotationContent(entry) &&
        !savedFrames.current.some(
          (saved) =>
            videoAnnotationEntryId(saved) === videoAnnotationEntryId(entry) &&
            saved.frame.id === entry.frame.id &&
            saved.frame.sourceRevision === entry.frame.sourceRevision,
        ),
    )
  const key = useCallback(
    (frames: readonly VideoAnnotationKeyframe[]) =>
      twoLevelConfirmation ? JSON.stringify(frames) : contentKey(frames),
    [twoLevelConfirmation],
  )
  const hasWorkingChanges = () =>
    Boolean(
      workingRef.current.present[0] &&
        (workingRestorePending.current ||
          JSON.stringify(workingRef.current.present[0]) !== JSON.stringify(workingBefore.current)),
    )
  const clearWorking = useCallback(() => {
    workingRef.current = { past: [], present: [], future: [] }
    workingBefore.current = undefined
    workingRestorePending.current = false
    setWorkingHistory(workingRef.current)
  }, [])
  const [selectedFrame, setSelectedFrameState] = useState<string>()
  const selectedRef = useRef<string | undefined>(undefined)
  const select = (id: string | undefined) => {
    if (twoLevelConfirmation) {
      if (hasWorkingChanges()) throw Error('annotation_working_unconfirmed')
      const entry = historyRef.current.present.find((item) => item.frame.id === id || item.entryId === id)
      if (!entry) {
        clearWorking()
        return
      }
      workingBefore.current = entry
      workingRestorePending.current = false
      workingRef.current = { past: [], present: [entry], future: [] }
      setWorkingHistory(workingRef.current)
    }
    selectedRef.current = id
    setSelectedFrameState(id)
  }
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [loadedDocument, setLoadedDocument] = useState<VideoAnnotationDocument>()
  const [dirty, setDirty] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const loadFailedRef = useRef(false)
  const loadedRange = useRef<VideoAnnotationSaveRequest['editRange']>(undefined)
  const savedReference = useRef(reference)
  const savedContent = useRef('[]')
  const savedAttempt = useRef(false)
  const savePromise = useRef<Promise<VideoAnnotationDocumentRef | undefined> | undefined>(undefined)
  const referenceRef = useRef(reference)
  referenceRef.current = reference
  const referenceKey = reference ? `${reference.id}:${reference.version}:${reference.sourceRevision}` : ''
  const alive = useRef(true)
  const generation = useRef(0)
  const captureGeneration = useRef(0)
  const latestContext = useRef(contextKey)
  latestContext.current = contextKey
  const errorRef = useRef(onError)
  errorRef.current = onError
  const apply = (next: AnnotationHistory) => {
    historyRef.current = next
    setHistory(next)
    if (!twoLevelConfirmation && !next.present.some((item) => item.frame.id === selectedRef.current)) {
      selectedRef.current = next.present.at(-1)?.frame.id
      setSelectedFrameState(selectedRef.current)
    }
    setDirty(key(next.present) !== savedContent.current || hasWorkingChanges())
  }
  const applyWorking = (next: AnnotationHistory) => {
    workingRef.current = next
    setWorkingHistory(next)
    setDirty(key(historyRef.current.present) !== savedContent.current || hasWorkingChanges())
  }
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      generation.current++
      captureGeneration.current++
    }
  }, [])
  useEffect(() => {
    const currentReference = referenceRef.current
    setLoaded(false)
    setLoadedDocument(undefined)
    const token = ++generation.current
    captureGeneration.current++
    historyRef.current = { past: [], present: [], future: [] }
    setHistory(historyRef.current)
    clearWorking()
    savedFrames.current = []
    setSavedBaseline([])
    savePromise.current = undefined
    savedContent.current = '[]'
    savedAttempt.current = false
    setDirty(false)
    selectedRef.current = undefined
    setSelectedFrameState(undefined)
    loadFailedRef.current = false
    setLoadFailed(false)
    savedReference.current = currentReference
    loadedRange.current = undefined
    if (!referenceKey || !currentReference) {
      setBusy(false)
      setLoaded(true)
      return
    }
    setBusy(true)
    const service = services()
    void (service ? service.loadVideoAnnotationDocument(currentReference) : Promise.reject(Error('Unavailable')))
      .then((document) => {
        if (!alive.current || token !== generation.current || latestContext.current !== contextKey) return
        if (!sourceKey || videoPrimarySourceIdentityKey(document.source) !== sourceKey)
          throw Error('annotation_source_mismatch')
        const frames = normalizedFrames(document.keyframes)
        setLoadedDocument(document)
        historyRef.current = { past: [], present: frames, future: [] }
        setHistory(historyRef.current)
        savedContent.current = key(frames)
        savedFrames.current = frames
        setSavedBaseline(frames)
        selectedRef.current = twoLevelConfirmation ? undefined : frames[0]?.frame.id
        setSelectedFrameState(selectedRef.current)
        loadedRange.current = document.editRange
      })
      .catch(() => {
        if (alive.current && token === generation.current) {
          loadFailedRef.current = true
          setLoadFailed(true)
          errorRef.current(
            language.current
              ? '无法读取已保存的标注，原有记录已保留。请检查主视频后重试。'
              : 'Saved annotations could not be loaded. Existing records are preserved. Check the source video and retry.',
          )
        }
      })
      .finally(() => {
        if (alive.current && token === generation.current) {
          setBusy(false)
          setLoaded(true)
        }
      })
  }, [referenceKey, contextKey, sourceKey, services, twoLevelConfirmation, clearWorking, key])
  const frame = twoLevelConfirmation
    ? workingHistory.present[0]
    : history.present.find((item) => item.frame.id === selectedFrame)
  const capture = async (
    timestamp: number,
    options?: { fresh?: boolean },
  ): Promise<VideoAnnotationFrame | undefined> => {
    if (!source || loadFailedRef.current) return undefined
    if (twoLevelConfirmation && hasWorkingChanges()) throw Error('annotation_working_unconfirmed')
    const token = generation.current
    const captureToken = ++captureGeneration.current
    setBusy(true)
    const ownsResult = () =>
      alive.current &&
      token === generation.current &&
      captureToken === captureGeneration.current &&
      latestContext.current === contextKey
    const openCapturedEntry = (entry: VideoAnnotationKeyframe) => {
      if (twoLevelConfirmation && unifiedPrompt && options?.fresh) {
        // Saved references remain staged. An ordinary marking action starts a
        // clean working copy; only explicit reference selection restores marks.
        const clean = { ...entry, objects: [], description: '' }
        workingBefore.current = clean
        workingRestorePending.current = false
        applyWorking({ past: [], present: [clean], future: [] })
        selectedRef.current = entry.frame.id
        setSelectedFrameState(entry.frame.id)
      } else select(entry.frame.id)
      return entry.frame
    }
    try {
      const existing = historyRef.current.present.find(
        (item) =>
          Math.abs(item.frame.timestamp - timestamp) < 0.0005 ||
          Math.abs(item.frame.requestedTimestamp - timestamp) < 0.0005,
      )
      if (existing) {
        return openCapturedEntry(existing)
      }
      if (
        (twoLevelConfirmation ? historyRef.current.present : historyRef.current.present.filter(hasAnnotationContent))
          .length >= 30
      ) {
        errorRef.current(
          language.current
            ? '最多标注 30 个视频帧，请继续编辑已有帧。'
            : 'Up to 30 frames can be annotated. Edit an existing frame.',
        )
        return undefined
      }
      const result = await services()?.captureVideoAnnotationFrame({ source, timestamp })
      if (!result) throw Error('Unavailable')
      if (!ownsResult()) return undefined
      // The decoder may snap two requested positions to the same actual frame.
      const sameFrame = historyRef.current.present.find(
        (item) =>
          item.frame.sourceRevision === result.sourceRevision &&
          Math.abs(item.frame.timestamp - result.timestamp) < 0.0005,
      )
      if (sameFrame) {
        return openCapturedEntry(sameFrame)
      }
      if (twoLevelConfirmation) {
        const entry = { entryId: crypto.randomUUID(), frame: result, objects: [], description: '' }
        workingBefore.current = entry
        workingRestorePending.current = false
        applyWorking({ past: [], present: [entry], future: [] })
        selectedRef.current = result.id
        setSelectedFrameState(result.id)
        return result
      }
      apply({
        ...historyRef.current,
        present: [
          ...historyRef.current.present.filter(hasAnnotationContent),
          { entryId: crypto.randomUUID(), frame: result, objects: [], description: '' },
        ],
      })
      select(result.id)
      return result
    } catch {
      if (ownsResult())
        errorRef.current(
          language.current
            ? '当前帧读取失败，原有修改已保留。请确认主视频仍可用。'
            : 'This frame could not be read. Existing edits are preserved. Check the primary video.',
        )
      return undefined
    } finally {
      if (ownsResult()) setBusy(false)
    }
  }
  const change = (objects: readonly VideoAnnotationObject[]) => {
    if (twoLevelConfirmation) {
      const current = workingRef.current.present[0]
      if (current) applyWorking(commitAnnotationHistory(workingRef.current, [{ ...current, objects }]))
      return
    }
    if (!selectedRef.current) return
    apply(
      commitAnnotationHistory(
        historyRef.current,
        historyRef.current.present.map((item) => (item.frame.id === selectedRef.current ? { ...item, objects } : item)),
      ),
    )
  }
  const describe = (description: string, frameId = selectedRef.current) => {
    if (!frameId) return
    apply(
      commitAnnotationHistory(
        historyRef.current,
        historyRef.current.present.map((item) =>
          item.frame.id === frameId || item.entryId === frameId ? { ...item, description } : item,
        ),
      ),
    )
  }
  /** Prompt history owns confirmed frames. Rebase clean previews, retaining unconfirmed graphics. */
  const replaceStagedEntries = (entries: readonly VideoAnnotationKeyframe[]) => {
    const ids = entries.map(videoAnnotationEntryId)
    if (new Set(ids).size !== ids.length) throw Error('annotation_duplicate_entry')
    const known = [
      ...historyRef.current.present,
      ...historyRef.current.past.flat(),
      ...historyRef.current.future.flat(),
    ]
    if (
      entries.some(
        (entry) =>
          !known.some(
            (item) =>
              videoAnnotationEntryId(item) === videoAnnotationEntryId(entry) &&
              item.frame.id === entry.frame.id &&
              item.frame.sourceRevision === entry.frame.sourceRevision,
          ),
      )
    )
      throw Error('annotation_entry_changed')
    const restored = normalizedFrames(entries)
    if (twoLevelConfirmation && unifiedPrompt) {
      const current = workingRef.current.present[0]
      if (current && known.some((entry) => videoAnnotationEntryId(entry) === videoAnnotationEntryId(current))) {
        const matches = (entry: VideoAnnotationKeyframe) =>
          videoAnnotationEntryId(entry) === videoAnnotationEntryId(current)
        const previous = historyRef.current.present.find(matches)
        const next = restored.find(matches)
        if (JSON.stringify(previous) !== JSON.stringify(next)) {
          if (hasWorkingChanges()) {
            // A prompt undo must not confirm an in-progress graph edit, even
            // when its restored image happens to match that working copy.
            workingBefore.current = next
            workingRestorePending.current = true
          } else if (next) {
            workingBefore.current = next
            workingRef.current = { past: [], present: [next], future: [] }
            setWorkingHistory(workingRef.current)
          } else {
            // Keep the selection identity so prompt redo can reopen this
            // preview; navigation and explicit cancellation release it.
            clearWorking()
          }
        }
      } else if (!current && selectedRef.current) {
        const next = restored.find(
          (entry) => entry.frame.id === selectedRef.current || videoAnnotationEntryId(entry) === selectedRef.current,
        )
        if (next) {
          workingBefore.current = next
          workingRef.current = { past: [], present: [next], future: [] }
          setWorkingHistory(workingRef.current)
        }
      }
    }
    apply(commitAnnotationHistory(historyRef.current, restored))
  }
  const remove = (frameId: string) => {
    if (twoLevelConfirmation) {
      const current = workingRef.current.present[0]
      if (current && (current.frame.id === frameId || current.entryId === frameId)) clearWorking()
    }
    apply(
      commitAnnotationHistory(
        historyRef.current,
        historyRef.current.present.filter((item) => item.frame.id !== frameId && item.entryId !== frameId),
      ),
    )
    if (!twoLevelConfirmation && selectedRef.current === frameId) select(historyRef.current.present[0]?.frame.id)
  }
  const updateStyle = (id: string, patch: Partial<Pick<VideoAnnotationObject, 'color' | 'width' | 'fontSize'>>) => {
    const currentFrame = twoLevelConfirmation
      ? workingRef.current.present[0]
      : historyRef.current.present.find((item) => item.frame.id === selectedRef.current)
    if (currentFrame)
      change(currentFrame.objects.map((object) => (object.id === id ? { ...object, ...patch } : object)))
  }
  const undo = () => {
    if (twoLevelConfirmation && (unifiedPrompt || workingRef.current.present.length))
      applyWorking(undoAnnotationHistory(workingRef.current))
    else apply(undoAnnotationHistory(historyRef.current))
  }
  const redo = () => {
    if (twoLevelConfirmation && (unifiedPrompt || workingRef.current.present.length))
      applyWorking(redoAnnotationHistory(workingRef.current))
    else apply(redoAnnotationHistory(historyRef.current))
  }
  const addWorking = (confirmedDescription?: string) => {
    const entry = workingRef.current.present[0]
    if (!twoLevelConfirmation || !entry) return undefined
    if (confirmedDescription !== undefined && !isVideoAnnotationDescription(confirmedDescription))
      throw Error('annotation_description_invalid')
    // Inline descriptions may have changed while this entry was being re-edited.
    const staged = historyRef.current.present.find((item) => item.entryId === entry.entryId)
    const added =
      confirmedDescription !== undefined
        ? { ...entry, description: confirmedDescription }
        : staged
          ? { ...entry, description: staged.description ?? '' }
          : entry
    clearWorking()
    apply(commitAnnotationHistory(historyRef.current, upsertAnnotationEntry(historyRef.current.present, added)))
    selectedRef.current = undefined
    setSelectedFrameState(undefined)
    return added
  }
  const cancelWorking = () => {
    captureGeneration.current++
    clearWorking()
    selectedRef.current = undefined
    setSelectedFrameState(undefined)
    setBusy(false)
    setDirty(key(historyRef.current.present) !== savedContent.current)
  }
  const persist = async (
    editRange: VideoAnnotationSaveRequest['editRange'],
    promptSnapshot?: { prompt: string; annotationPrompt: VideoAnnotationPrompt },
  ) => {
    if (loadFailedRef.current) throw Error('annotation_load_failed')
    if (twoLevelConfirmation && hasWorkingChanges()) throw Error('annotation_working_unconfirmed')
    const snapshot = twoLevelConfirmation
      ? historyRef.current.present
      : historyRef.current.present.filter(hasAnnotationContent)
    if (twoLevelConfirmation && !unifiedPrompt && emptyEntry()) throw Error('annotation_entry_empty')
    const fingerprint = key(snapshot)
    if (!promptSnapshot && !savedReference.current && !snapshot.length && fingerprint === savedContent.current)
      return undefined
    if (snapshot.some((item) => !isVideoAnnotationDescription(item.description ?? '')))
      throw Error('annotation_description_invalid')
    if (
      !promptSnapshot &&
      savedAttempt.current &&
      fingerprint === savedContent.current &&
      (!savedReference.current || JSON.stringify(editRange) === JSON.stringify(loadedRange.current))
    )
      return snapshot.length ? savedReference.current : undefined
    if (!source) throw Error('annotation_source_missing')
    const token = generation.current
    const request: VideoAnnotationSaveRequest = {
      source,
      ...(savedReference.current ? { previous: savedReference.current } : {}),
      keyframes: snapshot.map((item) => ({
        entryId: item.entryId ?? item.frame.id,
        frameId: item.frame.id,
        objects: item.objects,
        ...(!unifiedPrompt ? { description: item.description ?? '' } : {}),
      })),
      ...(editRange ? { editRange } : {}),
    }
    const service = services()
    const result =
      promptSnapshot && service?.saveVideoAnnotationSnapshot
        ? await service.saveVideoAnnotationSnapshot(request, promptSnapshot)
        : await service?.saveVideoAnnotationDocument(request)
    if (!result) throw Error('annotation_save_unavailable')
    if (!alive.current || token !== generation.current || latestContext.current !== contextKey)
      throw Error('annotation_context_changed')
    savedReference.current = result
    savedAttempt.current = true
    loadedRange.current = editRange
    savedContent.current = fingerprint
    savedFrames.current = snapshot
    setSavedBaseline(snapshot)
    setDirty(key(historyRef.current.present) !== fingerprint || hasWorkingChanges())
    // An empty save is a deliberate deletion, never a fallback to the old ref.
    return snapshot.length ? result : undefined
  }
  const save = (
    editRange: VideoAnnotationSaveRequest['editRange'],
    promptSnapshot?: { prompt: string; annotationPrompt: VideoAnnotationPrompt },
  ) => {
    if (savePromise.current) return savePromise.current
    const pending = persist(editRange, promptSnapshot).finally(() => {
      if (savePromise.current === pending) savePromise.current = undefined
    })
    savePromise.current = pending
    return pending
  }
  return {
    history,
    savedBaseline,
    workingHistory,
    stagedEntries: history.present,
    frame,
    busy,
    capture,
    change,
    updateStyle,
    describe,
    replaceStagedEntries,
    remove,
    undo,
    redo,
    save,
    select,
    addWorking,
    cancelWorking,
    hasWorkingChanges,
    canUndo: (twoLevelConfirmation && (unifiedPrompt || frame) ? workingHistory : history).past.length > 0,
    canRedo: (twoLevelConfirmation && (unifiedPrompt || frame) ? workingHistory : history).future.length > 0,
    dirty,
    loadFailed,
    loaded,
    loadedDocument,
    hasContent: () => historyRef.current.present.some(hasAnnotationContent),
    emptyEntry,
    hasChanges: () => key(historyRef.current.present) !== savedContent.current || hasWorkingChanges(),
  }
}
