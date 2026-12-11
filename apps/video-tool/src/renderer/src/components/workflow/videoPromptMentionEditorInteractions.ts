import type { ClipboardEvent, Dispatch, FormEvent, RefObject, SetStateAction } from 'react'

import { formatMessage, getCopy } from '../../i18n'
import { isPromptMentionSelectionCurrent } from '../../workflow/promptMentionQuery'
import {
  getPromptMentionSerializedSelection,
  promptMentionSelectionRect,
  serializePromptMentionEditor,
  setPromptMentionSerializedCaret,
} from './promptMentionEditorDom'
import {
  insertVideoPromptMaterialMention,
  selectedVideoPromptMaterialValue,
  VIDEO_PROMPT_MATERIAL_MENTION_PLACEHOLDER,
  type VideoPromptMaterialMentionCandidate,
  videoPromptMaterialQuery,
} from './videoPromptMaterialMentionModel'
import type { VideoPromptMentionEditorProps } from './videoPromptMentionEditorContracts'
import { menuPositionFor } from './videoPromptMentionPresentation'

const MAX_PROMPT_LENGTH = 20_000

export type VideoPromptMentionMenuQuery = Readonly<{
  query: Readonly<{ end: number; start: number; text: string }>
  replaceAtTrigger: boolean
  serializedValue: string
}>

export const createVideoPromptMentionEditorInteractions = ({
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
}: Readonly<{
  anchorRef: RefObject<HTMLElement | undefined>
  closeMenu: () => void
  composingRef: RefObject<boolean>
  cursorAnchorRectRef: RefObject<DOMRect | undefined>
  disabled: boolean
  editorRef: RefObject<HTMLDivElement | null>
  language: 'zh' | 'en'
  lastSelectionRef: RefObject<Readonly<{ end: number; start: number }> | undefined>
  menuQuery: VideoPromptMentionMenuQuery | undefined
  onChange: VideoPromptMentionEditorProps['onChange']
  onMentionSelect: VideoPromptMentionEditorProps['onMentionSelect']
  open: boolean
  pendingCaretRef: RefObject<number | undefined>
  setActiveIndex: Dispatch<SetStateAction<number>>
  setAnnouncement: Dispatch<SetStateAction<string>>
  setDomRevision: Dispatch<SetStateAction<number>>
  setMenuPosition: Dispatch<SetStateAction<{ left: number; maxHeight: number; top: number }>>
  setMenuQuery: Dispatch<SetStateAction<VideoPromptMentionMenuQuery | undefined>>
  setTransientValue: Dispatch<SetStateAction<string | undefined>>
  triggerRef: RefObject<HTMLButtonElement | null>
  valueRef: RefObject<string>
}>) => {
  const t = getCopy(language).mention
  const currentMenuQuery =
    menuQuery &&
    menuQuery.serializedValue === valueRef.current &&
    isPromptMentionSelectionCurrent(valueRef.current, menuQuery.query) &&
    (!menuQuery.replaceAtTrigger ||
      valueRef.current.slice(menuQuery.query.start, menuQuery.query.end) === `@${menuQuery.query.text}`)
      ? menuQuery
      : undefined
  const rememberSelection = (): Readonly<{ end: number; start: number }> | undefined => {
    if (composingRef.current) return undefined
    const editor = editorRef.current
    if (!editor || serializePromptMentionEditor(editor) !== valueRef.current) return undefined
    const selection = editorRef.current ? getPromptMentionSerializedSelection(editorRef.current) : undefined
    if (!selection || !isPromptMentionSelectionCurrent(valueRef.current, selection)) return undefined
    lastSelectionRef.current = selection
    return selection
  }

  const updateMenuQuery = (nextValue: string, selection: Readonly<{ end: number; start: number }>): void => {
    if (composingRef.current || !isPromptMentionSelectionCurrent(nextValue, selection)) {
      closeMenu()
      return
    }
    lastSelectionRef.current = selection
    if (selection.start !== selection.end) {
      closeMenu()
      return
    }
    const query = videoPromptMaterialQuery(nextValue, selection.end)
    if (!query) {
      closeMenu()
      return
    }
    const cursorRect = editorRef.current ? promptMentionSelectionRect(editorRef.current) : undefined
    cursorAnchorRectRef.current = cursorRect
    anchorRef.current = editorRef.current ?? undefined
    const anchor = cursorRect ?? anchorRef.current
    if (!anchor) return
    setMenuPosition(menuPositionFor(anchor))
    setMenuQuery({ query, replaceAtTrigger: true, serializedValue: nextValue })
    setActiveIndex(0)
  }

  const commit = (nextValue: string, caret: number): void => {
    if (nextValue.length > MAX_PROMPT_LENGTH) {
      setAnnouncement(formatMessage(t.limit, { count: MAX_PROMPT_LENGTH }))
      setDomRevision((current) => current + 1)
      return
    }
    valueRef.current = nextValue
    pendingCaretRef.current = caret
    lastSelectionRef.current = { start: caret, end: caret }
    setAnnouncement('')
    onChange(nextValue)
  }

  const commitDomEdit = (): void => {
    const editor = editorRef.current
    if (disabled || !editor || composingRef.current) return
    const nextValue = serializePromptMentionEditor(editor)
    const selection = getPromptMentionSerializedSelection(editor) ?? { start: nextValue.length, end: nextValue.length }
    commit(nextValue, selection.end)
    updateMenuQuery(nextValue, selection)
  }

  const selectCandidate = async (candidate: VideoPromptMaterialMentionCandidate): Promise<void> => {
    if (disabled || composingRef.current || !currentMenuQuery || !candidate.available) {
      if (menuQuery && !currentMenuQuery) closeMenu()
      return
    }
    const selectionValue = valueRef.current
    const selectionEditor = editorRef.current
    const marker = VIDEO_PROMPT_MATERIAL_MENTION_PLACEHOLDER
    const next = currentMenuQuery.replaceAtTrigger
      ? insertVideoPromptMaterialMention(selectionValue, currentMenuQuery.query)
      : {
          value: `${selectionValue.slice(0, currentMenuQuery.query.start)}${marker}${selectionValue.slice(currentMenuQuery.query.end)}`,
          caretOffset: currentMenuQuery.query.start + marker.length,
        }
    if (next.value.length > MAX_PROMPT_LENGTH) {
      setAnnouncement(formatMessage(t.limit, { count: MAX_PROMPT_LENGTH }))
      return
    }
    const accepted = selectedVideoPromptMaterialValue(await onMentionSelect(candidate, next.value), next.value)
    if (valueRef.current !== selectionValue || editorRef.current !== selectionEditor || composingRef.current) return
    if (!accepted) {
      setAnnouncement(t.bindingFailed)
      return
    }
    const caret = accepted.value === next.value ? next.caretOffset : Math.min(next.caretOffset, accepted.value.length)
    if (accepted.persisted) {
      valueRef.current = accepted.value
      pendingCaretRef.current = caret
      lastSelectionRef.current = { start: caret, end: caret }
      setTransientValue(accepted.value)
    } else {
      commit(accepted.value, caret)
    }
    setAnnouncement(formatMessage(t.selected, { name: candidate.name }))
    closeMenu()
  }

  const openFromTrigger = (): void => {
    if (disabled || composingRef.current || !editorRef.current) return
    if (open) {
      closeMenu()
      return
    }
    const remembered = lastSelectionRef.current
    const selection = (remembered && isPromptMentionSelectionCurrent(valueRef.current, remembered)
      ? remembered
      : undefined) ??
      rememberSelection() ?? {
        start: valueRef.current.length,
        end: valueRef.current.length,
      }
    setPromptMentionSerializedCaret(editorRef.current, selection.end)
    lastSelectionRef.current = selection
    editorRef.current.focus({ preventScroll: true })
    cursorAnchorRectRef.current = undefined
    anchorRef.current = triggerRef.current ?? editorRef.current
    setMenuPosition(menuPositionFor(anchorRef.current))
    setMenuQuery({ query: { ...selection, text: '' }, replaceAtTrigger: false, serializedValue: valueRef.current })
    setActiveIndex(0)
  }

  const handleBeforeInput = (event: FormEvent<HTMLDivElement>): void => {
    if (disabled || composingRef.current) return
    const inputType = (event.nativeEvent as InputEvent).inputType
    if (inputType !== 'insertParagraph' && inputType !== 'insertLineBreak') return
    event.preventDefault()
    const selection = editorRef.current ? getPromptMentionSerializedSelection(editorRef.current) : undefined
    if (!selection) return
    commit(
      `${valueRef.current.slice(0, selection.start)}\n${valueRef.current.slice(selection.end)}`,
      selection.start + 1,
    )
  }

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>): void => {
    event.preventDefault()
    const selection = editorRef.current ? getPromptMentionSerializedSelection(editorRef.current) : undefined
    if (disabled || composingRef.current || !selection) return
    const text = event.clipboardData.getData('text/plain').replace(/\r\n?/gu, '\n')
    commit(
      `${valueRef.current.slice(0, selection.start)}${text}${valueRef.current.slice(selection.end)}`,
      selection.start + text.length,
    )
  }

  const libraryPrompt = currentMenuQuery
    ? currentMenuQuery.replaceAtTrigger
      ? insertVideoPromptMaterialMention(valueRef.current, currentMenuQuery.query).value
      : `${valueRef.current.slice(0, currentMenuQuery.query.start)}${VIDEO_PROMPT_MATERIAL_MENTION_PLACEHOLDER}${valueRef.current.slice(currentMenuQuery.query.end)}`
    : undefined

  return {
    commit,
    commitDomEdit,
    handleBeforeInput,
    handlePaste,
    libraryPrompt,
    openFromTrigger,
    rememberSelection,
    selectCandidate,
    updateMenuQuery,
  }
}
