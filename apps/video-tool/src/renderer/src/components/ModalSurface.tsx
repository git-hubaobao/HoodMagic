import type { JSX, ReactNode, RefObject } from 'react'
import { createContext, useContext, useId, useRef } from 'react'
import { createPortal } from 'react-dom'

import { useModalFocus } from '../hooks/useModalFocus'
import './modal-surface.css'

const CanvasComposerModalContext = createContext(false)
const ModalPopupOwnerContext = createContext<string | undefined>(undefined)

/** A modal retains its explicit popup owner across portals and background inertness. */
export function ModalPopupOwnerScope({ ownerId, children }: Readonly<{ ownerId?: string | undefined; children: ReactNode }>) {
  return <ModalPopupOwnerContext.Provider value={ownerId}>{children}</ModalPopupOwnerContext.Provider>
}

/** Explicit ownership survives React portals without exempting unrelated dialogs from Canvas dismissal. */
export function CanvasComposerModalScope({ enabled, children }: Readonly<{ enabled: boolean; children: ReactNode }>) {
  return <CanvasComposerModalContext.Provider value={enabled}>{children}</CanvasComposerModalContext.Provider>
}

type ModalSurfaceProps = Readonly<{
  open: boolean
  portal?: boolean
  labelledBy: string
  role?: 'dialog' | 'alertdialog'
  backdropClassName: string
  surfaceClassName: string
  onClose: () => void
  /** Operation dialogs retain their state on outside clicks. Opt in only for dismissible previews. */
  dismissOnBackdrop?: boolean
  children?: ReactNode
  openerRef?: RefObject<HTMLElement | null>
  initialFocusRef?: RefObject<HTMLElement | null>
  notificationOwnerId?: string
}>

export function ModalSurface({
  open,
  portal = false,
  labelledBy,
  role = 'dialog',
  backdropClassName,
  surfaceClassName,
  onClose,
  dismissOnBackdrop = false,
  children,
  openerRef,
  initialFocusRef,
  notificationOwnerId,
}: ModalSurfaceProps): JSX.Element | null {
  const belongsToCanvasComposer = useContext(CanvasComposerModalContext)
  const popupOwnerId = useContext(ModalPopupOwnerContext)
  const popupId = useId()
  const dialogRef = useRef<HTMLElement | null>(null)
  const composingRef = useRef(false)
  useModalFocus({
    active: open,
    dialogRef,
    onClose,
    ...(openerRef ? { openerRef } : {}),
    ...(initialFocusRef ? { initialFocusRef } : {}),
  })

  if (!open) {
    composingRef.current = false
    return null
  }

  const surface = (
    // biome-ignore lint/a11y/noStaticElementInteractions: Optional preview dismissal is a pointer shortcut; operation dialogs supply explicit close actions.
    <div
      className={`modal-surface-backdrop ${backdropClassName}`}
      data-canvas-composer-portal={belongsToCanvasComposer ? 'true' : undefined}
      data-parameter-panel-owner={popupOwnerId}
      onClick={(event) => {
        if (dismissOnBackdrop && event.target === event.currentTarget) onClose()
      }}
      role="presentation"
    >
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: This stops pointer propagation only; native Escape/Tab are managed by useModalFocus. */}
      <section
        id={popupOwnerId ? popupId : undefined}
        aria-labelledby={labelledBy}
        aria-modal="true"
        data-composer-popup={popupOwnerId ? 'true' : undefined}
        data-parameter-panel-owner={popupOwnerId}
        className={`modal-surface ${surfaceClassName}`}
        data-notification-owner-id={notificationOwnerId}
        onCompositionStartCapture={() => { composingRef.current = true }}
        onCompositionEndCapture={() => { composingRef.current = false }}
        onKeyDownCapture={(event) => {
          if ((event.key === 'Enter' || event.key === 'Escape') &&
              (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229)) {
            event.preventDefault()
            event.stopPropagation()
          }
        }}
        onClick={(event) => event.stopPropagation()}
        ref={dialogRef}
        role={role}
        tabIndex={-1}
      >
        <ModalPopupOwnerScope ownerId={popupOwnerId ? popupId : undefined}>{children}</ModalPopupOwnerScope>
      </section>
    </div>
  )
  return portal ? createPortal(surface, document.body) : surface
}
