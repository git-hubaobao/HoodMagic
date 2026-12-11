import type { RefObject } from 'react'
import { useLayoutEffect, useRef } from 'react'
import { createModalFocusLifecycle, createModalFocusManager, resolveModalOpener } from './modalFocusManager'
import { lockModalBackground, topModalRoot } from './modalBackground'

export {
  createModalFocusLifecycle,
  createModalFocusManager,
  dismissAndRestoreFocus,
  resolveModalOpener,
} from './modalFocusManager'

// Disabling a focused submit/copy button can move browser focus to <body>.
// Keep only the topmost live modal eligible for outside-root Escape/Tab handling.
const activeModalRoots = new WeakMap<Document, HTMLElement[]>()

type UseModalFocusOptions = Readonly<{
  active: boolean
  dialogRef: RefObject<HTMLElement | null>
  openerRef?: RefObject<HTMLElement | null>
  initialFocusRef?: RefObject<HTMLElement | null>
  onClose: () => void
}>

export const useModalFocus = ({
  active,
  dialogRef,
  openerRef,
  initialFocusRef,
  onClose,
}: UseModalFocusOptions): void => {
  const onCloseRef = useRef(onClose)
  const lifecycleRef = useRef<ReturnType<typeof createModalFocusLifecycle> | null>(null)
  const focusLifecycle = lifecycleRef.current ?? createModalFocusLifecycle()
  lifecycleRef.current = focusLifecycle
  onCloseRef.current = onClose

  useLayoutEffect(() => {
    if (!active) {
      return undefined
    }

    const root = dialogRef.current
    if (!root) {
      return undefined
    }

    const activeElement = root.ownerDocument.activeElement
    const opener = resolveModalOpener(root, openerRef?.current ?? null, activeElement)
    const manager = createModalFocusManager({
      root,
      opener,
      ...(initialFocusRef?.current ? { initialFocus: initialFocusRef.current } : {}),
      onClose: () => onCloseRef.current(),
      getActiveElement: () => root.ownerDocument.activeElement as HTMLElement | null,
    })
    const ownerDocument = root.ownerDocument
    const roots = activeModalRoots.get(ownerDocument) ?? []
    roots.push(root)
    activeModalRoots.set(ownerDocument, roots)
    const unlockBackground = lockModalBackground(root)
    const isTopModal = () => topModalRoot(activeModalRoots.get(ownerDocument) ?? []) === root
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (isTopModal()) manager.handleKeyDown(event)
    }
    const handleOutsideKeyDown = (event: KeyboardEvent): void => {
      if (!isTopModal() || event.defaultPrevented || (event.target instanceof Node && root.contains(event.target))) return
      if (event.key === 'Escape' || event.key === 'Tab') manager.handleKeyDown(event)
    }

    root.addEventListener('keydown', handleKeyDown)
    ownerDocument.addEventListener('keydown', handleOutsideKeyDown)
    focusLifecycle.activate(manager)

    return () => {
      root.removeEventListener('keydown', handleKeyDown)
      ownerDocument.removeEventListener('keydown', handleOutsideKeyDown)
      const liveRoots = activeModalRoots.get(ownerDocument)
      const index = liveRoots?.lastIndexOf(root) ?? -1
      if (index >= 0) liveRoots?.splice(index, 1)
      if (!liveRoots?.length) activeModalRoots.delete(ownerDocument)
      unlockBackground()
      focusLifecycle.deactivate(manager)
    }
  }, [active, dialogRef, focusLifecycle, initialFocusRef, openerRef])
}
