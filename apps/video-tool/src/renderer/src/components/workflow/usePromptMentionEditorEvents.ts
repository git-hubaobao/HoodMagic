import type { ClipboardEvent, FormEvent, KeyboardEvent, MouseEvent } from 'react'

import { formatMessage, getCopy } from '../../i18n'
import { insertPromptMention, type PromptMentionCandidate } from '../../workflow/promptMentionModel'
import { isPromptMentionSelectionCurrent } from '../../workflow/promptMentionQuery'
import type { PromptMentionEditorProps } from './promptMentionEditorContracts'
import { getPromptMentionSerializedSelection } from './promptMentionEditorDom'
import {
  getPromptMarkerDeletionRange,
  getPromptMentionSelectionOutcome,
  MAX_PROMPT_LENGTH,
} from './promptMentionEditorModel'
import type { PromptMentionEditorEditing } from './usePromptMentionEditorEditing'
import type { PromptMentionEditorState } from './usePromptMentionEditorState'

type PromptMentionEditorEventsOptions = Pick<PromptMentionEditorProps, 'language' | 'disabled' | 'onMentionSelect'> &
  Readonly<{
    state: PromptMentionEditorState
    editing: PromptMentionEditorEditing
  }>

export const usePromptMentionEditorEvents = ({
  language,
  disabled,
  onMentionSelect,
  state,
  editing,
}: PromptMentionEditorEventsOptions) => {
  const t = getCopy(language).mention

  const dismissCandidates = (): void => {
    if (!state.query) return
    const editor = state.editorRef.current
    const selection = editor ? getPromptMentionSerializedSelection(editor) : undefined
    state.dismissedQueryRef.current = {
      serializedValue: state.valueRef.current,
      selection: selection ?? { start: state.query.end, end: state.query.end },
    }
    state.closeCandidates()
    state.setAnnouncement('')
  }

  const selectCandidate = (candidate: PromptMentionCandidate): void => {
    if (disabled || !state.query || state.composingRef.current) return
    if (
      !isPromptMentionSelectionCurrent(state.valueRef.current, state.query) ||
      state.valueRef.current.slice(state.query.start, state.query.end) !== `@${state.query.text}`
    ) {
      state.closeCandidates()
      return
    }
    const result = insertPromptMention(state.valueRef.current, state.query, candidate.assetId)
    if (result.value.length > MAX_PROMPT_LENGTH) {
      editing.rejectOverLimit(state.query.start)
      return
    }
    const outcome = getPromptMentionSelectionOutcome(onMentionSelect(candidate, result.value))
    if (!outcome.close) {
      state.setAnnouncement(t.bindingFailed)
      return
    }
    state.valueRef.current = result.value
    state.editorRef.current?.focus({ preventScroll: true })
    if (outcome.restoreCaret) {
      state.pendingCaretRef.current = result.caretOffset
    }
    state.setAnnouncement(formatMessage(t.selected, { name: candidate.name }))
    state.closeCandidates()
  }

  const deleteAdjacentMarker = (event: KeyboardEvent<HTMLDivElement>, direction: 'backward' | 'forward'): boolean => {
    const editor = state.editorRef.current
    const selection = editor ? getPromptMentionSerializedSelection(editor) : undefined
    if (!selection) return false
    const deletion = getPromptMarkerDeletionRange(state.valueRef.current, selection, direction)
    if (!deletion) return false
    event.preventDefault()
    const currentValue = state.valueRef.current
    editing.commitTextEdit(
      `${currentValue.slice(0, deletion.start)}${currentValue.slice(deletion.end)}`,
      deletion.start,
    )
    return true
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (disabled || event.nativeEvent.isComposing || state.composingRef.current) {
      return
    }
    if (state.open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      if (state.filteredCandidates.length > 0) {
        const delta = event.key === 'ArrowDown' ? 1 : -1
        state.setActiveIndex(
          (current) => (current + delta + state.filteredCandidates.length) % state.filteredCandidates.length,
        )
      }
      return
    }
    if (state.open && event.key === 'Enter') {
      event.preventDefault()
      const candidate = state.filteredCandidates[state.activeIndex]
      if (candidate) selectCandidate(candidate)
      return
    }
    if (state.open && event.key === 'Escape' && state.query) {
      event.preventDefault()
      dismissCandidates()
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      editing.insertPlainText('\n')
      return
    }
    if (event.key === 'Backspace' && deleteAdjacentMarker(event, 'backward')) {
      return
    }
    if (event.key === 'Delete') deleteAdjacentMarker(event, 'forward')
  }

  const handleBeforeInput = (event: FormEvent<HTMLDivElement>): void => {
    if (disabled || state.composingRef.current) return
    const inputType = (event.nativeEvent as InputEvent).inputType
    if (inputType === 'insertParagraph' || inputType === 'insertLineBreak') {
      event.preventDefault()
      editing.insertPlainText('\n')
    }
  }

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>): void => {
    event.preventDefault()
    if (!disabled && !state.composingRef.current) {
      editing.insertPlainText(event.clipboardData.getData('text/plain'))
    }
  }

  const handleInput = (): void => {
    if (disabled || state.skipInputAfterCompositionRef.current) {
      state.skipInputAfterCompositionRef.current = false
      return
    }
    editing.commitDomEdit()
  }

  const handleCompositionEnd = (): void => {
    state.composingRef.current = false
    state.skipInputAfterCompositionRef.current = true
    editing.commitDomEdit()
    window.setTimeout(() => {
      state.skipInputAfterCompositionRef.current = false
    }, 0)
  }

  return {
    dismissCandidates,
    selectCandidate,
    handleKeyDown,
    handleBeforeInput,
    handlePaste,
    handleInput,
    handleCompositionEnd,
    handleCompositionStart: () => {
      state.composingRef.current = true
    },
    handleOptionMouseDown: (event: MouseEvent<HTMLButtonElement>) => {
      event.preventDefault()
    },
  }
}
