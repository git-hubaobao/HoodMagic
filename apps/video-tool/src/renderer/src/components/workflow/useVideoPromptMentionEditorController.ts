import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { getCopy } from '../../i18n'
import { setPromptMentionSerializedCaret } from './promptMentionEditorDom'
import { useVideoPromptMentionEditorMenuEffects } from './useVideoPromptMentionEditorMenuEffects'
import {
  parseVideoPromptMaterialMentionSegments,
  queryVideoPromptMaterialCandidates,
  type VideoPromptMaterialMentionCandidate,
} from './videoPromptMaterialMentionModel'
import type { VideoPromptMentionEditorProps } from './videoPromptMentionEditorContracts'
import {
  createVideoPromptMentionEditorInteractions,
  type VideoPromptMentionMenuQuery,
} from './videoPromptMentionEditorInteractions'
import { createVideoPromptMentionKeyHandlers } from './videoPromptMentionKeyHandlers'

export const useVideoPromptMentionEditorController = ({
  value,
  candidates,
  language,
  ariaLabel,
  placeholder,
  disabled = false,
  className,
  editorRef: suppliedEditorRef,
  onChange,
  onMentionSelect,
  onOpenLibrary,
}: VideoPromptMentionEditorProps) => {
  const t = getCopy(language).mention
  const ownedEditorRef = useRef<HTMLDivElement>(null)
  const editorRef = suppliedEditorRef ?? ownedEditorRef
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listboxId = useId().replaceAll(':', '')
  const valueRef = useRef(value)
  const composingRef = useRef(false)
  const lastSelectionRef = useRef<Readonly<{ end: number; start: number }> | undefined>(undefined)
  const pendingCaretRef = useRef<number | undefined>(undefined)
  const cursorAnchorRectRef = useRef<DOMRect | undefined>(undefined)
  const anchorRef = useRef<HTMLElement | undefined>(undefined)
  const [domRevision, setDomRevision] = useState(0)
  const [menuQuery, setMenuQuery] = useState<VideoPromptMentionMenuQuery | undefined>(undefined)
  const [activeIndex, setActiveIndex] = useState(0)
  const [announcement, setAnnouncement] = useState('')
  const [transientValue, setTransientValue] = useState<string | undefined>(undefined)
  const [menuPosition, setMenuPosition] = useState({ left: 8, maxHeight: 280, top: 8 })
  const renderedValue = transientValue ?? value
  const segments = useMemo(() => parseVideoPromptMaterialMentionSegments(renderedValue), [renderedValue])
  const candidatesByBindingId = useMemo(
    () =>
      new Map(
        candidates.flatMap((candidate) => (candidate.bindingId ? [[candidate.bindingId, candidate] as const] : [])),
      ),
    [candidates],
  )
  const filteredCandidates = useMemo(
    () => (menuQuery ? queryVideoPromptMaterialCandidates(candidates, menuQuery.query.text) : []),
    [candidates, menuQuery],
  )
  const open = menuQuery !== undefined
  const optionId = (index: number): string => `${listboxId}-option-${index}`

  useLayoutEffect(() => {
    if (transientValue === undefined || transientValue === value) {
      if (valueRef.current !== value) {
        // A different node, undo or authoritative update owns the new text.
        // Its native caret must not inherit a pending edit from the old text.
        lastSelectionRef.current = undefined
        pendingCaretRef.current = undefined
      }
      valueRef.current = value
      if (transientValue === value) setTransientValue(undefined)
    }
    if (menuQuery && menuQuery.serializedValue !== valueRef.current) {
      setMenuQuery(undefined)
      setActiveIndex(0)
      lastSelectionRef.current = undefined
    }
    const caret = pendingCaretRef.current
    if (caret === undefined || !editorRef.current) return
    editorRef.current.focus({ preventScroll: true })
    setPromptMentionSerializedCaret(editorRef.current, caret)
    pendingCaretRef.current = undefined
  })

  const closeMenu = (): void => {
    setMenuQuery(undefined)
    setActiveIndex(0)
  }
  useVideoPromptMentionEditorMenuEffects({
    anchorRef,
    candidatesLength: filteredCandidates.length,
    closeMenu,
    cursorAnchorRectRef,
    editorRef,
    open,
    setActiveIndex,
    setMenuPosition,
    triggerRef,
  })
  const interactions = createVideoPromptMentionEditorInteractions({
    anchorRef,
    closeMenu,
    composingRef,
    cursorAnchorRectRef,
    disabled,
    editorRef,
    language,
    lastSelectionRef,
    menuQuery,
    onChange,
    onMentionSelect,
    open,
    pendingCaretRef,
    setActiveIndex,
    setAnnouncement,
    setDomRevision,
    setMenuPosition,
    setMenuQuery,
    setTransientValue,
    triggerRef,
    valueRef,
  })
  const { handleKeyDown } = createVideoPromptMentionKeyHandlers({
    activeIndex,
    candidates: filteredCandidates,
    closeMenu,
    commit: interactions.commit,
    composingRef,
    disabled,
    editorRef,
    open,
    onSelect: (candidate) => void interactions.selectCandidate(candidate),
    setActiveIndex,
    valueRef,
  })
  const status =
    announcement ||
    (open ? `${filteredCandidates.length} ${language === 'zh' ? '个可用素材' : 'materials available'}` : '')

  return {
    menuProps: {
      activeIndex,
      anchor: editorRef,
      getAnchorRect: () => {
        const rect = cursorAnchorRectRef.current ?? anchorRef.current?.getBoundingClientRect()
        return rect ? { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom } : undefined
      },
      anchorTop: cursorAnchorRectRef.current?.top ?? anchorRef.current?.getBoundingClientRect().top ?? 0,
      candidates: filteredCandidates,
      disabled,
      language,
      ...(interactions.libraryPrompt ? { libraryPrompt: interactions.libraryPrompt } : {}),
      listboxId,
      onClose: closeMenu,
      ...(onOpenLibrary ? { onOpenLibrary } : {}),
      onSelect: (candidate: VideoPromptMaterialMentionCandidate) => void interactions.selectCandidate(candidate),
      onSetActiveIndex: setActiveIndex,
      optionId,
      position: menuPosition,
    },
    open,
    surfaceProps: {
      ...(open && filteredCandidates[activeIndex] ? { activeDescendant: optionId(activeIndex) } : {}),
      ariaLabel,
      brokenMention: t.brokenMention,
      candidatesByBindingId,
      ...(className ? { className } : {}),
      disabled,
      domRevision,
      editorRef,
      language,
      listboxId,
      onBeforeInput: interactions.handleBeforeInput,
      onCompositionEnd: () => {
        composingRef.current = false
        interactions.commitDomEdit()
      },
      onCompositionStart: () => {
        composingRef.current = true
        closeMenu()
      },
      onFocus: () => {
        const selection = interactions.rememberSelection()
        if (selection) interactions.updateMenuQuery(valueRef.current, selection)
      },
      onInput: interactions.commitDomEdit,
      onKeyDown: handleKeyDown,
      onKeyUp: () => {
        const selection = interactions.rememberSelection()
        if (selection) interactions.updateMenuQuery(valueRef.current, selection)
      },
      onPaste: interactions.handlePaste,
      onPointerUp: () => {
        const selection = interactions.rememberSelection()
        if (selection) interactions.updateMenuQuery(valueRef.current, selection)
      },
      open,
      placeholder,
      renderedValue,
      segments,
      status,
    },
    triggerProps: { disabled, language, listboxId, onTrigger: interactions.openFromTrigger, open, triggerRef },
  }
}
