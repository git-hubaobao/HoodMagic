import type { KeyboardEvent, RefObject } from 'react'

import { getPromptMentionSerializedSelection } from './promptMentionEditorDom'
import {
  videoPromptMaterialDeletionRange,
  type VideoPromptMaterialMentionCandidate,
} from './videoPromptMaterialMentionModel'

export const createVideoPromptMentionKeyHandlers = ({
  activeIndex,
  candidates,
  closeMenu,
  commit,
  composingRef,
  disabled,
  editorRef,
  open,
  onSelect,
  setActiveIndex,
  valueRef,
}: Readonly<{
  activeIndex: number
  candidates: readonly VideoPromptMaterialMentionCandidate[]
  closeMenu: () => void
  commit: (value: string, caret: number) => void
  composingRef: RefObject<boolean>
  disabled: boolean
  editorRef: RefObject<HTMLDivElement | null>
  open: boolean
  onSelect: (candidate: VideoPromptMaterialMentionCandidate) => void
  setActiveIndex: (index: number) => void
  valueRef: RefObject<string>
}>) => {
  const deleteAdjacentChip = (event: KeyboardEvent<HTMLDivElement>, direction: 'backward' | 'forward'): boolean => {
    const selection = editorRef.current ? getPromptMentionSerializedSelection(editorRef.current) : undefined
    const value = valueRef.current
    if (!selection || value === undefined) return false
    const range = videoPromptMaterialDeletionRange(value, selection, direction)
    if (!range) return false
    event.preventDefault()
    commit(`${value.slice(0, range.start)}${value.slice(range.end)}`, range.start)
    closeMenu()
    return true
  }

  return {
    handleKeyDown: (event: KeyboardEvent<HTMLDivElement>): void => {
      if (disabled || event.nativeEvent.isComposing || composingRef.current) return
      if (open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault()
        const selectable = candidates.filter((candidate) => candidate.available)
        if (selectable.length === 0) return
        const current = candidates[activeIndex]
        const currentIndex = current ? selectable.indexOf(current) : -1
        const direction = event.key === 'ArrowDown' ? 1 : -1
        const next = selectable[(currentIndex + direction + selectable.length) % selectable.length]
        setActiveIndex(Math.max(0, next ? candidates.indexOf(next) : 0))
        return
      }
      if (open && event.key === 'Enter') {
        event.preventDefault()
        const candidate = candidates[activeIndex]
        if (candidate) onSelect(candidate)
        return
      }
      if (open && event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        closeMenu()
        return
      }
      if (open && event.key === 'Tab') {
        closeMenu()
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') return
      if (event.key === 'Enter') {
        event.preventDefault()
        const selection = editorRef.current ? getPromptMentionSerializedSelection(editorRef.current) : undefined
        const value = valueRef.current
        if (!selection || value === undefined) return
        const next = `${value.slice(0, selection.start)}\n${value.slice(selection.end)}`
        commit(next, selection.start + 1)
        return
      }
      if (event.key === 'Backspace' && deleteAdjacentChip(event, 'backward')) return
      if (event.key === 'Delete') deleteAdjacentChip(event, 'forward')
    },
  }
}
