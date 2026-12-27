import { type ReactNode, type RefObject, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { consumeParameterEscape, hasOwnedParameterModal, ownsParameterEvent } from './generation/parameterPopoverOwnership'
import { ModalPopupOwnerScope } from './ModalSurface'
import { PopoverBoundaryProvider, type PopoverBoundaryRef, usePopoverBoundary } from './PopoverBoundaryContext'
import {
  intersectPopoverBoundary,
  type PopoverRect,
  popoverAnchorIntersectsBoundary,
  popoverBoundarySize,
  resolvePopoverPosition,
} from './popoverPosition'
import './popover-controls.css'

export type PopoverSurfaceProps = {
  open?: boolean | undefined
  anchor: RefObject<HTMLElement | null>
  children: ReactNode
  onClose(reason?:'escape'|'outside'|'anchor'): void
  label?: string | undefined
  panelRef?: RefObject<HTMLDivElement | null> | undefined
  className?: string | undefined
  role?: 'group' | 'dialog' | 'menu' | 'listbox' | undefined
  id?: string | undefined
  positionAnchor?: RefObject<HTMLElement | null> | undefined
  trackPosition?: boolean | undefined
  placement?: 'auto' | 'top' | 'bottom' | undefined
  maxHeight?: number | undefined
  boundaryRef?: PopoverBoundaryRef | null | undefined
  /** Cursor/port anchors preserve their own client coordinates and retain a real ownership anchor. */
  getAnchorRect?: (() => PopoverRect | undefined) | undefined
  preserveAnchorFocus?: boolean | undefined
  /** Async editor dismissals own focus return only after their save/IME barrier succeeds. */
  returnFocusOnEscape?: boolean | undefined
  /** Editors may veto dismissal before Escape is consumed, for example during IME composition. */
  canDismiss?: (() => boolean) | undefined
  dataAttributes?: Readonly<Record<`data-${string}`, string | undefined>> | undefined
}

/** Shared portal ownership and geometry for all application dropdowns and parameter panels. */
export function PopoverSurface({
  open = true,
  anchor,
  children,
  onClose,
  label,
  panelRef,
  className = '',
  role = 'group',
  id,
  positionAnchor,
  placement = 'auto',
  maxHeight = 320,
  boundaryRef,
  getAnchorRect,
  preserveAnchorFocus = false,
  returnFocusOnEscape = true,
  canDismiss,
  dataAttributes,
}: PopoverSurfaceProps) {
  const generatedId = useId()
  const localPanel = useRef<HTMLDivElement>(null)
  const panel = panelRef ?? localPanel
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const canDismissRef = useRef(canDismiss)
  canDismissRef.current = canDismiss
  const inheritedBoundary = usePopoverBoundary()
  const requestedBoundary = boundaryRef === undefined ? inheritedBoundary : boundaryRef
  const modal = (positionAnchor?.current ?? anchor.current)?.closest('[aria-modal="true"], dialog')
  const boundary = modal && !modal.contains(requestedBoundary?.current ?? null) ? null : requestedBoundary
  const anchorRectRef = useRef(getAnchorRect)
  anchorRectRef.current = getAnchorRect
  const [position, setPosition] = useState({
    left: 12,
    top: 12,
    maxHeight,
    maxWidth: 0,
    zIndex: 1400,
    placement: 'top',
  })
  useLayoutEffect(() => {
    if (!open) return
    let previousBounds = ''
    let closed = false
    let dirty = false
    let measureContent = true
    let measuredWidth = -1
    let measuredHeight = -1
    let contentHeight = 0
    const write = (element: HTMLElement, property: 'maxWidth' | 'maxHeight', value: string) => {
      if (element.style[property] !== value) element.style[property] = value
    }
    const closeInvalid = () => {
      if (closed || canDismissRef.current?.() === false) return
      closed = true
      closeRef.current('anchor')
    }
    const titlebar = document.querySelector('.desktop-window-titlebar')
    const readBounds = () => {
      const viewport = { left: 0, top: titlebar?.getBoundingClientRect().bottom ?? 0, right: window.innerWidth, bottom: window.innerHeight }
      const element = positionAnchor?.current ?? anchor.current
      // Modal portals remain a separate surface even when opened by a Canvas descendant.
      const modal = element?.closest('[aria-modal="true"], dialog')
      const scopedBoundary = modal && !modal.contains(boundary?.current ?? null) ? null : boundary
      const stage = scopedBoundary?.current
      return {
        element,
        rect: anchorRectRef.current?.() ?? element?.getBoundingClientRect(),
        scopedBoundary,
        bounds: stage ? intersectPopoverBoundary(stage.getBoundingClientRect(), viewport) : viewport,
      }
    }
    const update = () => {
      const { rect, element: trigger, bounds, scopedBoundary } = readBounds()
      const element = panel.current
      if (!element) return
      if (
        !rect ||
        (trigger
          ? !trigger.isConnected || trigger.closest('[data-boundary-anchor-invalid]') ||
            (trigger.closest('[inert]') && !hasOwnedParameterModal(element))
          : !anchorRectRef.current) ||
        (scopedBoundary && (!scopedBoundary.current?.isConnected || !popoverAnchorIntersectsBoundary(rect, bounds)))
      ) {
        closeInvalid()
        return
      }
      // Narrow first, then measure reflowed height. Only reset the cap when content
      // or width changed; moving an anchor must not repeatedly resize a stable panel.
      write(element, 'maxWidth', `${popoverBoundarySize(bounds).width}px`)
      const width = element.offsetWidth
      if (measureContent || width !== measuredWidth) {
        write(element, 'maxHeight', `${maxHeight}px`)
        contentHeight = Math.min(element.scrollHeight + element.offsetHeight - element.clientHeight, maxHeight)
        measuredWidth = width
        measureContent = false
      }
      let zIndex = 1400
      for (let owner: HTMLElement | null = anchor.current; owner; owner = owner.parentElement) {
        const layer = Number.parseInt(getComputedStyle(owner).zIndex, 10)
        if (Number.isFinite(layer)) zIndex = Math.max(zIndex, layer + 1)
      }
      const next = {
        zIndex,
        ...resolvePopoverPosition({
          anchor: rect,
          boundary: bounds,
          width,
          height: contentHeight,
          maxHeight,
          placement,
        }),
      }
      write(element, 'maxHeight', `${next.maxHeight}px`)
      measuredHeight = element.offsetHeight
      setPosition((old) =>
        old.left === next.left &&
        old.top === next.top &&
        old.maxHeight === next.maxHeight &&
        old.maxWidth === next.maxWidth &&
        old.zIndex === next.zIndex &&
        old.placement === next.placement
          ? old
          : next,
      )
    }
    const outside = (event: PointerEvent) => {
      if (canDismissRef.current?.() === false) return
      if (ownsParameterEvent(event, panel.current) || anchor.current?.contains(event.target as Node)) return
      const current = panel.current
      if (!current || current.closest('[inert]') || hasOwnedParameterModal(current)) return
      if (current.matches('.select-menu-popover, .action-menu-popover, .date-field-calendar')) {
        // Dismiss only this layer. The pointer-up click must not activate the control underneath.
        event.preventDefault()
        event.stopImmediatePropagation()
        const blockClick = (click: MouseEvent) => {
          if (click.detail === 0) return
          click.preventDefault()
          click.stopImmediatePropagation()
          release()
        }
        const release = () => {
          window.removeEventListener('click', blockClick, true)
          window.removeEventListener('pointerdown', release, true)
          window.removeEventListener('pointercancel', release, true)
          window.removeEventListener('blur', release)
        }
        window.addEventListener('click', blockClick, true)
        window.addEventListener('pointerdown', release, true)
        window.addEventListener('pointercancel', release, true)
        window.addEventListener('blur', release)
        anchor.current?.focus({ preventScroll: true })
      }
      closeRef.current('outside')
    }
    const handleEscape = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || canDismissRef.current?.() === false || !consumeParameterEscape(event, panel.current)) return
      closeRef.current('escape')
      if (returnFocusOnEscape) anchor.current?.focus({ preventScroll: true })
    }
    let frame = 0
    const follow = () => {
      const state = readBounds()
      const bounds = JSON.stringify([
        state.rect,
        state.bounds,
        state.element?.isConnected,
        state.element?.closest('[inert], [data-boundary-anchor-invalid]') !== null,
        state.scopedBoundary?.current?.isConnected,
        canDismissRef.current?.(),
        hasOwnedParameterModal(panel.current),
      ])
      if (dirty || bounds !== previousBounds) {
        dirty = false
        previousBounds = bounds
        update()
      }
      frame = requestAnimationFrame(follow)
    }
    update()
    frame = requestAnimationFrame(follow)
    const scheduleUpdate = () => {
      dirty = true
    }
    const observer = new ResizeObserver(() => {
      const element = panel.current
      if (element && (element.offsetWidth !== measuredWidth || element.offsetHeight !== measuredHeight))
        measureContent = true
      scheduleUpdate()
    })
    if (panel.current) observer.observe(panel.current)
    if (anchor.current) observer.observe(anchor.current)
    if (positionAnchor?.current) observer.observe(positionAnchor.current)
    if (boundary?.current) observer.observe(boundary.current)
    const contentObserver = new MutationObserver(() => {
      measureContent = true
      scheduleUpdate()
    })
    if (panel.current) contentObserver.observe(panel.current, { childList: true, subtree: true, characterData: true })
    window.addEventListener('keydown', handleEscape, true)
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('scroll', scheduleUpdate, true)
    window.addEventListener('resize', scheduleUpdate)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      contentObserver.disconnect()
      window.removeEventListener('keydown', handleEscape, true)
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('scroll', scheduleUpdate, true)
      window.removeEventListener('resize', scheduleUpdate)
    }
  }, [open, anchor, panel, positionAnchor, placement, maxHeight, boundary, returnFocusOnEscape])
  const surface = (
    // biome-ignore lint/a11y: The constrained semantic role is supplied by each adapter; events isolate its portal.
    <div
      hidden={!open}
      ref={panel}
      className={`popover-surface ${className}`}
      id={id ?? generatedId}
      role={role}
      aria-label={label}
      tabIndex={-1}
      data-canvas-composer-portal="true"
      data-composer-popup={open ? 'true' : undefined}
      data-parameter-panel-owner={anchor.current?.closest('[data-composer-popup]')?.id}
      data-placement={position.placement}
      {...dataAttributes}
      style={{
        position: 'fixed',
        left: position.left,
        top: position.top,
        bottom: 'auto',
        maxHeight: position.maxHeight,
        maxWidth: position.maxWidth,
        minWidth: 0,
        minHeight: 0,
        zIndex: position.zIndex,
      }}
      onPointerDown={(event) => {
        event.stopPropagation()
        if (preserveAnchorFocus) event.preventDefault()
      }}
      onClick={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Tab' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
          event.stopPropagation()
      }}
    >
      <ModalPopupOwnerScope ownerId={id ?? generatedId}>{children}</ModalPopupOwnerScope>
    </div>
  )
  return (
    <PopoverBoundaryProvider boundaryRef={boundary}>
      {typeof document === 'undefined' ? surface : createPortal(surface, document.body)}
    </PopoverBoundaryProvider>
  )
}
