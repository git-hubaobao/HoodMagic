import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useEffect } from 'react'

import { menuPositionFor } from './videoPromptMentionPresentation'

export const useVideoPromptMentionEditorMenuEffects = ({
  anchorRef,
  candidatesLength,
  closeMenu,
  cursorAnchorRectRef,
  editorRef,
  open,
  setActiveIndex,
  setMenuPosition,
  triggerRef,
}: Readonly<{
  anchorRef: RefObject<HTMLElement | undefined>
  candidatesLength: number
  closeMenu: () => void
  cursorAnchorRectRef: RefObject<DOMRect | undefined>
  editorRef: RefObject<HTMLDivElement | null>
  open: boolean
  setActiveIndex: Dispatch<SetStateAction<number>>
  setMenuPosition: Dispatch<SetStateAction<{ left: number; maxHeight: number; top: number }>>
  triggerRef: RefObject<HTMLButtonElement | null>
}>): void => {
  useEffect(() => {
    if (!open || !anchorRef.current) return
    const reposition = (): void =>
      setMenuPosition(menuPositionFor(cursorAnchorRectRef.current ?? (anchorRef.current as HTMLElement)))
    reposition()
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [anchorRef, cursorAnchorRectRef, open, setMenuPosition])

  useEffect(() => {
    setActiveIndex((current) => Math.max(0, Math.min(current, Math.max(0, candidatesLength - 1))))
  }, [candidatesLength, setActiveIndex])

  useEffect(() => {
    if (!open) return
    const closeOnOutsidePointer = (event: PointerEvent): void => {
      const target = event.target
      if (!(target instanceof Node)) return
      const menu = document.querySelector('[data-video-prompt-material-menu="true"]')
      if (editorRef.current?.contains(target) || triggerRef.current?.contains(target) || menu?.contains(target)) return
      closeMenu()
    }
    window.addEventListener('pointerdown', closeOnOutsidePointer, true)
    return () => window.removeEventListener('pointerdown', closeOnOutsidePointer, true)
  }, [closeMenu, editorRef, open, triggerRef])
}
