import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'

import {
  findPromptMentionQuery,
  type PromptMentionQuery,
  queryPromptMentionCandidates,
} from '../../workflow/promptMentionModel'
import { isPromptMentionSelectionCurrent } from '../../workflow/promptMentionQuery'
import type {
  DismissedPromptMentionQuery,
  PromptMentionEditorProps,
  PromptMentionSerializedSelection,
} from './promptMentionEditorContracts'
import {
  clampPromptMentionActiveIndex,
  isPromptMentionQueryDismissed,
  promptMentionSegments,
} from './promptMentionEditorModel'

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

type PromptMentionEditorStateOptions = Pick<PromptMentionEditorProps, 'value' | 'candidates'>

export const usePromptMentionEditorState = ({ value, candidates }: PromptMentionEditorStateOptions) => {
  const listboxId = useId().replaceAll(':', '')
  const editorRef = useRef<HTMLDivElement>(null)
  const composingRef = useRef(false)
  const skipInputAfterCompositionRef = useRef(false)
  const pendingCaretRef = useRef<number | undefined>(undefined)
  const dismissedQueryRef = useRef<DismissedPromptMentionQuery | undefined>(undefined)
  const valueRef = useRef(value)
  const [query, setQuery] = useState<PromptMentionQuery | undefined>()
  const [activeIndex, setActiveIndex] = useState(0)
  const [announcement, setAnnouncement] = useState('')
  const [domRevision, setDomRevision] = useState(0)
  const controlledSnapshotRef = useRef({ value, domRevision })

  useIsomorphicLayoutEffect(() => {
    if (controlledSnapshotRef.current.value !== value || controlledSnapshotRef.current.domRevision !== domRevision) {
      controlledSnapshotRef.current = { value, domRevision }
      if (valueRef.current !== value) {
        setQuery(undefined)
        setActiveIndex(0)
        pendingCaretRef.current = undefined
        dismissedQueryRef.current = undefined
      }
      valueRef.current = value
    }
  }, [value, domRevision])

  const segments = useMemo(() => promptMentionSegments(value), [value])
  const candidatesByAssetId = useMemo(
    () => new Map(candidates.map((candidate) => [candidate.assetId, candidate])),
    [candidates],
  )
  const filteredCandidates = useMemo(
    () => (query ? queryPromptMentionCandidates(candidates, query.text) : []),
    [candidates, query],
  )
  const open = query !== undefined

  useEffect(() => {
    setActiveIndex((current) => clampPromptMentionActiveIndex(current, filteredCandidates.length))
  }, [filteredCandidates.length])

  const closeCandidates = (): void => {
    setQuery(undefined)
    setActiveIndex(0)
  }

  const updateQuery = (serializedValue: string, selection: PromptMentionSerializedSelection): void => {
    if (composingRef.current || !isPromptMentionSelectionCurrent(serializedValue, selection)) {
      closeCandidates()
      return
    }
    if (
      dismissedQueryRef.current &&
      isPromptMentionQueryDismissed(dismissedQueryRef.current, serializedValue, selection)
    ) {
      closeCandidates()
      return
    }
    dismissedQueryRef.current = undefined
    if (selection.start !== selection.end) {
      closeCandidates()
      return
    }
    try {
      const nextQuery = findPromptMentionQuery(serializedValue, selection.end)
      const queryChanged =
        query?.start !== nextQuery?.start || query?.end !== nextQuery?.end || query?.text !== nextQuery?.text
      setQuery(nextQuery)
      if (queryChanged) setActiveIndex(0)
    } catch (error) {
      console.warn(
        '[prompt-mention-editor] mention query recovery failed',
        error instanceof Error ? error.name : 'UnknownError',
      )
      closeCandidates()
    }
  }

  return {
    listboxId,
    editorRef,
    composingRef,
    skipInputAfterCompositionRef,
    pendingCaretRef,
    dismissedQueryRef,
    valueRef,
    query,
    activeIndex,
    setActiveIndex,
    announcement,
    setAnnouncement,
    domRevision,
    setDomRevision,
    segments,
    candidatesByAssetId,
    filteredCandidates,
    open,
    closeCandidates,
    updateQuery,
  }
}

export type PromptMentionEditorState = ReturnType<typeof usePromptMentionEditorState>
