const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'video[controls]',
  'audio[controls]',
  'details > summary:first-of-type',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(',')

type FocusTarget = Pick<HTMLElement, 'focus' | 'getAttribute' | 'matches' | 'closest' | 'tabIndex'> & {
  disabled?: boolean
  hidden?: boolean
  isConnected?: boolean
}

type ModalKeyEvent = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'preventDefault' | 'stopPropagation'> & {
  readonly target?: EventTarget | null
  readonly isComposing?: boolean
  readonly keyCode?: number
}

type ModalFocusManagerOptions = Readonly<{
  root: FocusTarget & {
    querySelectorAll: (selector: string) => ArrayLike<FocusTarget>
  }
  opener: FocusTarget | null
  initialFocus?: FocusTarget | null
  onClose: () => void
  getActiveElement?: () => FocusTarget | null
  canRestoreFocus?: () => boolean
  schedule?: (callback: () => void) => undefined | (() => void)
}>

const isAvailableFocusTarget = (element: FocusTarget): boolean =>
  element.disabled !== true &&
  element.hidden !== true &&
  element.tabIndex >= 0 &&
  element.getAttribute('aria-disabled') !== 'true' &&
  element.getAttribute('aria-hidden') !== 'true' &&
  !element.matches(':disabled') &&
  !element.closest('details:not([open]) > :not(summary)') &&
  !element.closest('[hidden], [inert], [aria-hidden="true"]')

const focusWithoutScroll = (element: FocusTarget): void => {
  element.focus({ preventScroll: true })
}

const scheduleFocusReturn = (callback: () => void): (() => void) => {
  if (typeof requestAnimationFrame === 'function') {
    const frameId = requestAnimationFrame(callback)
    return () => cancelAnimationFrame(frameId)
  }
  const timeoutId = setTimeout(callback, 0)
  return () => clearTimeout(timeoutId)
}

export const dismissAndRestoreFocus = ({
  onDismiss,
  opener,
  schedule = scheduleFocusReturn,
}: Readonly<{
  onDismiss: () => void
  opener: FocusTarget | null
  schedule?: (callback: () => void) => void
}>): void => {
  onDismiss()
  if (!opener || opener.isConnected === false) {
    return
  }
  schedule(() => focusWithoutScroll(opener))
}

export const resolveModalOpener = (
  root: HTMLElement,
  explicitOpener: HTMLElement | null,
  activeElement: Element | null,
): HTMLElement | null => {
  const activeOutsideDialog =
    activeElement && !root.contains(activeElement) && 'focus' in activeElement ? (activeElement as HTMLElement) : null

  if (explicitOpener && (activeElement === explicitOpener || activeOutsideDialog === null)) {
    return explicitOpener
  }

  return activeOutsideDialog
}

export const createModalFocusManager = ({
  root,
  opener,
  initialFocus,
  onClose,
  getActiveElement = () => null,
  canRestoreFocus,
  schedule = scheduleFocusReturn,
}: ModalFocusManagerOptions): Readonly<{
  activate: () => void
  deactivate: () => undefined | (() => void)
  handleKeyDown: (event: ModalKeyEvent) => void
}> => {
  const getFocusableElements = (): FocusTarget[] =>
    Array.from(root.querySelectorAll(FOCUSABLE_SELECTOR)).filter(isAvailableFocusTarget)

  return {
    activate: () => {
      const target =
        initialFocus && isAvailableFocusTarget(initialFocus) ? initialFocus : (getFocusableElements()[0] ?? root)
      focusWithoutScroll(target)
    },
    deactivate: () => {
      if (!opener || opener.isConnected === false) {
        return
      }
      return schedule(() => {
        if (
          opener.isConnected === false ||
          opener.matches(':disabled') ||
          opener.closest('[hidden], [inert], [aria-hidden="true"]')
        )
          return
        if (!canRestoreFocus || canRestoreFocus()) focusWithoutScroll(opener)
      })
    },
    handleKeyDown: (event) => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') {
        const eventTarget = event.target
        const nestedOverlay =
          eventTarget &&
          typeof eventTarget === 'object' &&
          'closest' in eventTarget &&
          typeof eventTarget.closest === 'function'
            ? eventTarget.closest('[role="listbox"], [aria-haspopup="listbox"][aria-expanded="true"]')
            : null
        if (nestedOverlay) {
          return
        }
        event.preventDefault()
        event.stopPropagation()
        onClose()
        return
      }

      if (event.key !== 'Tab') {
        return
      }

      const focusable = getFocusableElements()
      if (focusable.length === 0) {
        event.preventDefault()
        focusWithoutScroll(root)
        return
      }

      const activeElement = getActiveElement()
      const activeIndex = activeElement ? focusable.indexOf(activeElement) : -1
      const nextIndex = event.shiftKey
        ? activeIndex <= 0
          ? focusable.length - 1
          : activeIndex - 1
        : activeIndex < 0 || activeIndex === focusable.length - 1
          ? 0
          : activeIndex + 1

      if (
        activeIndex < 0 ||
        (event.shiftKey && activeIndex === 0) ||
        (!event.shiftKey && activeIndex === focusable.length - 1)
      ) {
        event.preventDefault()
        const nextTarget = focusable[nextIndex]
        if (nextTarget) focusWithoutScroll(nextTarget)
      }
    },
  }
}

type ModalFocusLifecycleManager = Readonly<{
  activate: () => void
  deactivate: () => undefined | (() => void)
}>

export const createModalFocusLifecycle = (): Readonly<{
  activate: (manager: ModalFocusLifecycleManager) => void
  deactivate: (manager: ModalFocusLifecycleManager) => void
}> => {
  let cancelPendingReturn: (() => void) | undefined

  return {
    activate: (manager) => {
      cancelPendingReturn?.()
      cancelPendingReturn = undefined
      manager.activate()
    },
    deactivate: (manager) => {
      const cancel = manager.deactivate()
      cancelPendingReturn = typeof cancel === 'function' ? cancel : undefined
    },
  }
}
