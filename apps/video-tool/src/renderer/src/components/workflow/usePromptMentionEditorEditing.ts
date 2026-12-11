import { useEffect } from 'react'

import { formatMessage, formatNumber, getCopy } from '../../i18n'
import type { PromptMentionEditorProps, PromptMentionSerializedSelection } from './promptMentionEditorContracts'
import {
  getPromptMentionSerializedSelection,
  serializePromptMentionEditor,
  setPromptMentionSerializedCaret,
} from './promptMentionEditorDom'
import { MAX_PROMPT_LENGTH } from './promptMentionEditorModel'
import type { PromptMentionEditorState } from './usePromptMentionEditorState'

type PromptMentionEditorEditingOptions = Pick<
  PromptMentionEditorProps,
  'value' | 'language' | 'disabled' | 'onChange'
> &
  Readonly<{ state: PromptMentionEditorState }>

export const usePromptMentionEditorEditing = ({
  value,
  language,
  disabled,
  onChange,
  state,
}: PromptMentionEditorEditingOptions) => {
  const t = getCopy(language).mention

  // biome-ignore lint/correctness/useExhaustiveDependencies: caret restoration must run only after controlled value or revision renders.
  useEffect(() => {
    const pendingCaret = state.pendingCaretRef.current
    const editor = state.editorRef.current
    if (pendingCaret === undefined || !editor) return
    editor.focus({ preventScroll: true })
    setPromptMentionSerializedCaret(editor, pendingCaret)
    state.pendingCaretRef.current = undefined
    const selection = getPromptMentionSerializedSelection(editor)
    if (selection) state.updateQuery(state.valueRef.current, selection)
  }, [state.domRevision, value])

  const rejectOverLimit = (caretOffset: number): void => {
    state.pendingCaretRef.current = Math.min(caretOffset, state.valueRef.current.length)
    state.setAnnouncement(
      formatMessage(t.limit, {
        count: formatNumber(MAX_PROMPT_LENGTH, language),
      }),
    )
    state.closeCandidates()
    state.setDomRevision((current) => current + 1)
  }

  const commitTextEdit = (
    nextValue: string,
    caretOffset: number,
    selection: PromptMentionSerializedSelection = {
      start: caretOffset,
      end: caretOffset,
    },
  ): void => {
    if (disabled) return
    if (nextValue.length > MAX_PROMPT_LENGTH) {
      rejectOverLimit(selection.start)
      return
    }
    const valueChanged = nextValue !== state.valueRef.current
    state.valueRef.current = nextValue
    state.pendingCaretRef.current = caretOffset
    state.setAnnouncement('')
    state.updateQuery(nextValue, { start: caretOffset, end: caretOffset })
    if (valueChanged) onChange(nextValue)
  }

  const commitDomEdit = (): void => {
    if (disabled) return
    const editor = state.editorRef.current
    if (!editor || state.composingRef.current) return
    const serialized = serializePromptMentionEditor(editor)
    const selection = getPromptMentionSerializedSelection(editor) ?? {
      start: serialized.length,
      end: serialized.length,
    }
    commitTextEdit(serialized, selection.end, selection)
  }

  const insertPlainText = (text: string): void => {
    if (disabled) return
    const editor = state.editorRef.current
    if (!editor) return
    const selection = getPromptMentionSerializedSelection(editor)
    if (!selection) return
    const currentValue = state.valueRef.current
    const normalizedText = text.replace(/\r\n?/gu, '\n')
    const nextValue = `${currentValue.slice(0, selection.start)}${normalizedText}${currentValue.slice(selection.end)}`
    commitTextEdit(nextValue, selection.start + normalizedText.length, selection)
  }

  const refreshQueryFromSelection = (): void => {
    if (disabled || state.composingRef.current) return
    const editor = state.editorRef.current
    const selection = editor ? getPromptMentionSerializedSelection(editor) : undefined
    if (selection) state.updateQuery(state.valueRef.current, selection)
  }

  return {
    rejectOverLimit,
    commitTextEdit,
    commitDomEdit,
    insertPlainText,
    refreshQueryFromSelection,
  }
}

export type PromptMentionEditorEditing = ReturnType<typeof usePromptMentionEditorEditing>
