import { existsSync, readFileSync } from 'node:fs'
import { type ComponentType, createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

type FocusTarget = {
  disabled?: boolean
  hidden?: boolean
  tabIndex: number
  focus: (options?: FocusOptions) => void
  matches: (selector: string) => boolean
  closest: (selector: string) => FocusTarget | null
  getAttribute: (name: string) => string | null
}

type FocusRoot = FocusTarget & {
  querySelectorAll: (selector: string) => FocusTarget[]
}

type ModalFocusManager = Readonly<{
  activate: () => void
  deactivate: () => undefined | (() => void)
  handleKeyDown: (event: {
    key: string
    shiftKey: boolean
    isComposing?: boolean
    keyCode?: number
    target?: Readonly<{ closest: (selector: string) => unknown }> | null
    preventDefault: () => void
    stopPropagation: () => void
  }) => void
}>

type CreateModalFocusManager = (
  options: Readonly<{
    root: FocusRoot
    opener: FocusTarget | null
    initialFocus?: FocusTarget | null
    onClose: () => void
    getActiveElement: () => FocusTarget | null
    schedule: (callback: () => void) => void
  }>,
) => ModalFocusManager

type ResolveModalOpener = (
  root: Readonly<{ contains: (target: FocusTarget) => boolean }>,
  explicitOpener: FocusTarget | null,
  activeElement: FocusTarget | null,
) => FocusTarget | null

type DismissAndRestoreFocus = (
  options: Readonly<{
    onDismiss: () => void
    opener: FocusTarget | null
    schedule: (callback: () => void) => void
  }>,
) => void

type ModalFocusLifecycle = Readonly<{
  activate: (manager: ModalFocusManager) => void
  deactivate: (manager: ModalFocusManager) => void
}>

type ModalSurfaceProps = Readonly<{
  open: boolean
  labelledBy: string
  backdropClassName: string
  surfaceClassName: string
  onClose: () => void
  children?: ReactNode
}>

const focusModuleUrl = new URL('./hooks/useModalFocus.ts', import.meta.url)
const loadCreateManager = async (): Promise<CreateModalFocusManager | undefined> => {
  if (!existsSync(focusModuleUrl)) {
    return undefined
  }

  const focusModule = (await import('./hooks/useModalFocus')) as {
    createModalFocusManager?: CreateModalFocusManager
  }
  return focusModule.createModalFocusManager
}

const loadResolveOpener = async (): Promise<ResolveModalOpener | undefined> => {
  if (!existsSync(focusModuleUrl)) {
    return undefined
  }

  const focusModule = (await import('./hooks/useModalFocus')) as unknown as {
    resolveModalOpener?: ResolveModalOpener
  }
  return focusModule.resolveModalOpener
}

const loadDismissAndRestoreFocus = async (): Promise<DismissAndRestoreFocus | undefined> => {
  const focusModule = (await import('./hooks/useModalFocus')) as unknown as {
    dismissAndRestoreFocus?: DismissAndRestoreFocus
  }
  return focusModule.dismissAndRestoreFocus
}

const loadCreateModalFocusLifecycle = async (): Promise<(() => ModalFocusLifecycle) | undefined> => {
  const focusModule = (await import('./hooks/useModalFocus')) as unknown as {
    createModalFocusLifecycle?: () => ModalFocusLifecycle
  }
  return focusModule.createModalFocusLifecycle
}

const loadModalSurface = async (): Promise<ComponentType<ModalSurfaceProps> | undefined> => {
  const moduleUrl = new URL('./components/ModalSurface.tsx', import.meta.url)
  if (!existsSync(moduleUrl)) return undefined
  const surfaceModule = (await import('./components/ModalSurface')) as {
    ModalSurface?: ComponentType<ModalSurfaceProps>
  }
  return surfaceModule.ModalSurface
}

const createTarget = (name: string, setActive: (target: FocusTarget) => void): FocusTarget => {
  const target: FocusTarget = {
    tabIndex: 0,
    focus: vi.fn(() => setActive(target)),
    matches: () => false,
    closest: () => null,
    getAttribute: () => null,
  }
  Object.defineProperty(target, 'name', { value: name })
  return target
}

const createFixture = (count = 3) => {
  let active: FocusTarget | null = null
  const setActive = (target: FocusTarget): void => {
    active = target
  }
  const items = Array.from({ length: count }, (_, index) => createTarget(`item-${index}`, setActive))
  const root = createTarget('root', setActive) as FocusRoot
  root.tabIndex = -1
  root.querySelectorAll = () => items
  const opener = createTarget('opener', setActive)
  const onClose = vi.fn()
  const createEvent = (key: string, shiftKey = false) => ({
    key,
    shiftKey,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  })

  return {
    root,
    items,
    opener,
    onClose,
    getActiveElement: () => active,
    setActive,
    createEvent,
  }
}

describe('shared modal focus manager', () => {
  it('captures only the real opener outside the dialog', async () => {
    const resolveOpener = await loadResolveOpener()
    expect(resolveOpener).toBeTypeOf('function')
    if (!resolveOpener) return
    const fixture = createFixture()
    const textareaOpener = createTarget('textarea-opener', fixture.setActive)
    const dialogChild = createTarget('dialog-child', fixture.setActive)
    const root = {
      contains: (target: FocusTarget) => target === dialogChild,
    }

    expect(resolveOpener(root, fixture.opener, fixture.opener)).toBe(fixture.opener)
    expect(resolveOpener(root, fixture.opener, textareaOpener)).toBe(textareaOpener)
    expect(resolveOpener(root, fixture.opener, dialogChild)).toBe(fixture.opener)
  })

  it('focuses the requested meaningful control on activation', async () => {
    const createManager = await loadCreateManager()
    expect(createManager).toBeTypeOf('function')
    if (!createManager) return
    const fixture = createFixture()
    const initialFocus = fixture.items[1]
    expect(initialFocus).toBeDefined()
    if (!initialFocus) return
    const manager = createManager({
      root: fixture.root,
      opener: fixture.opener,
      initialFocus,
      onClose: fixture.onClose,
      getActiveElement: fixture.getActiveElement,
      schedule: (callback) => callback(),
    })

    manager.activate()

    expect(fixture.items[1]?.focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('wraps Tab and Shift+Tab inside the dialog', async () => {
    const createManager = await loadCreateManager()
    expect(createManager).toBeTypeOf('function')
    if (!createManager) return
    const fixture = createFixture()
    const manager = createManager({
      root: fixture.root,
      opener: fixture.opener,
      onClose: fixture.onClose,
      getActiveElement: fixture.getActiveElement,
      schedule: (callback) => callback(),
    })
    const firstItem = fixture.items[0]
    const lastItem = fixture.items[2]
    expect(firstItem).toBeDefined()
    expect(lastItem).toBeDefined()
    if (!firstItem || !lastItem) return
    fixture.setActive(lastItem)
    const forward = fixture.createEvent('Tab')

    manager.handleKeyDown(forward)

    expect(forward.preventDefault).toHaveBeenCalledOnce()
    expect(fixture.items[0]?.focus).toHaveBeenCalledWith({ preventScroll: true })

    fixture.setActive(firstItem)
    const backward = fixture.createEvent('Tab', true)
    manager.handleKeyDown(backward)

    expect(backward.preventDefault).toHaveBeenCalledOnce()
    expect(fixture.items[2]?.focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it.each(['video', 'audio'])(
    'lets native %s controls continue Tab navigation instead of restarting the dialog',
    async (kind) => {
      const createManager = await loadCreateManager()
      expect(createManager).toBeTypeOf('function')
      if (!createManager) return
      const fixture = createFixture(2)
      const media = createTarget(`${kind}-controls`, fixture.setActive)
      // Native controls live in the user-agent shadow tree. The active element
      // exposed to the modal is their media host, without an explicit tabindex.
      fixture.root.querySelectorAll = (selector) => [
        fixture.items[0]!,
        ...(selector.split(',').includes(`${kind}[controls]`) ? [media] : []),
        fixture.items[1]!,
      ]
      const manager = createManager({
        root: fixture.root,
        opener: fixture.opener,
        onClose: fixture.onClose,
        getActiveElement: fixture.getActiveElement,
        schedule: (callback) => callback(),
      })
      fixture.setActive(media)
      for (const shift of [false, true]) {
        const event = fixture.createEvent('Tab', shift)
        manager.handleKeyDown(event)
        expect(event.preventDefault).not.toHaveBeenCalled()
        expect(fixture.getActiveElement()).toBe(media)
      }
      expect(fixture.items[0]?.focus).not.toHaveBeenCalled()
      expect(fixture.items[1]?.focus).not.toHaveBeenCalled()
    },
  )

  it.each(['video', 'audio'])('respects an explicit negative tabindex on %s controls', async (kind) => {
    const createManager = await loadCreateManager()
    expect(createManager).toBeTypeOf('function')
    if (!createManager) return
    const fixture = createFixture(1)
    const media = createTarget(`${kind}-controls`, fixture.setActive)
    media.tabIndex = -1
    media.getAttribute = (name) => (name === 'tabindex' ? '-1' : null)
    fixture.root.querySelectorAll = (selector) => [
      fixture.items[0]!,
      ...(selector.split(',').includes(`${kind}[controls]`) ? [media] : []),
    ]
    const manager = createManager({
      root: fixture.root,
      opener: fixture.opener,
      onClose: fixture.onClose,
      getActiveElement: fixture.getActiveElement,
      schedule: (callback) => callback(),
    })
    manager.activate()
    const event = fixture.createEvent('Tab')
    manager.handleKeyDown(event)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(fixture.getActiveElement()).toBe(fixture.items[0])
    expect(media.focus).not.toHaveBeenCalled()
  })

  it('lets a native details summary continue Tab and Shift+Tab instead of restarting the dialog', async () => {
    const createManager = await loadCreateManager()
    expect(createManager).toBeTypeOf('function')
    if (!createManager) return
    const fixture = createFixture(2)
    const summary = createTarget('native-details-summary', fixture.setActive)
    fixture.root.querySelectorAll = (selector) => [
      fixture.items[0]!,
      ...(selector.split(',').includes('details > summary:first-of-type') ? [summary] : []),
      fixture.items[1]!,
    ]
    const manager = createManager({
      root: fixture.root,
      opener: fixture.opener,
      onClose: fixture.onClose,
      getActiveElement: fixture.getActiveElement,
      schedule: (callback) => callback(),
    })
    fixture.setActive(summary)
    for (const shift of [false, true]) {
      const event = fixture.createEvent('Tab', shift)
      manager.handleKeyDown(event)
      expect(event.preventDefault).not.toHaveBeenCalled()
      expect(fixture.getActiveElement()).toBe(summary)
    }
    expect(fixture.items[0]?.focus).not.toHaveBeenCalled()
    expect(fixture.items[1]?.focus).not.toHaveBeenCalled()
  })

  it.each([
    'disabled',
    'negative tabindex',
    'hidden',
    'aria-disabled',
    'aria-hidden',
    'hidden ancestor',
    'inert ancestor',
    'aria-hidden ancestor',
  ])('preserves the existing %s exclusion for a native summary candidate', async (reason) => {
    const createManager = await loadCreateManager()
    expect(createManager).toBeTypeOf('function')
    if (!createManager) return
    const fixture = createFixture(1)
    const summary = createTarget('native-details-summary', fixture.setActive)
    if (reason === 'disabled') summary.disabled = true
    if (reason === 'negative tabindex') summary.tabIndex = -1
    if (reason === 'hidden') summary.hidden = true
    summary.getAttribute = (name) =>
      name === reason ? 'true' : reason === 'negative tabindex' && name === 'tabindex' ? '-1' : null
    summary.closest = () => (reason.endsWith(' ancestor') ? fixture.root : null)
    fixture.root.querySelectorAll = (selector) => [
      fixture.items[0]!,
      ...(selector.split(',').includes('details > summary:first-of-type') ? [summary] : []),
    ]
    const manager = createManager({
      root: fixture.root,
      opener: fixture.opener,
      onClose: fixture.onClose,
      getActiveElement: fixture.getActiveElement,
      schedule: (callback) => callback(),
    })
    manager.activate()
    const event = fixture.createEvent('Tab')
    manager.handleKeyDown(event)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(fixture.getActiveElement()).toBe(fixture.items[0])
    expect(summary.focus).not.toHaveBeenCalled()
  })

  it('keeps focus on the dialog root when no controls are available', async () => {
    const createManager = await loadCreateManager()
    expect(createManager).toBeTypeOf('function')
    if (!createManager) return
    const fixture = createFixture(0)
    const manager = createManager({
      root: fixture.root,
      opener: fixture.opener,
      onClose: fixture.onClose,
      getActiveElement: fixture.getActiveElement,
      schedule: (callback) => callback(),
    })
    const event = fixture.createEvent('Tab')

    manager.activate()
    manager.handleKeyDown(event)

    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(fixture.root.focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('closes on Escape and restores the opener after deactivation', async () => {
    const createManager = await loadCreateManager()
    expect(createManager).toBeTypeOf('function')
    if (!createManager) return
    const fixture = createFixture()
    const manager = createManager({
      root: fixture.root,
      opener: fixture.opener,
      onClose: fixture.onClose,
      getActiveElement: fixture.getActiveElement,
      schedule: (callback) => callback(),
    })
    const event = fixture.createEvent('Escape')

    manager.handleKeyDown(event)
    manager.deactivate()

    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(event.stopPropagation).toHaveBeenCalledOnce()
    expect(fixture.onClose).toHaveBeenCalledOnce()
    expect(fixture.opener.focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('lets an expanded nested listbox consume Escape before the dialog', async () => {
    const createManager = await loadCreateManager()
    expect(createManager).toBeTypeOf('function')
    if (!createManager) return
    const fixture = createFixture()
    const manager = createManager({
      root: fixture.root,
      opener: fixture.opener,
      onClose: fixture.onClose,
      getActiveElement: fixture.getActiveElement,
      schedule: (callback) => callback(),
    })
    const event = {
      ...fixture.createEvent('Escape'),
      target: { closest: vi.fn(() => ({})) },
    }

    manager.handleKeyDown(event)

    expect(fixture.onClose).not.toHaveBeenCalled()
    expect(event.preventDefault).not.toHaveBeenCalled()
  })

  it('leaves IME Escape and Tab untouched until composition ends, including legacy 229 events', async () => {
    const createManager = await loadCreateManager()
    expect(createManager).toBeTypeOf('function')
    if (!createManager) return
    const fixture = createFixture()
    const manager = createManager({
      root: fixture.root,
      opener: fixture.opener,
      onClose: fixture.onClose,
      getActiveElement: fixture.getActiveElement,
      schedule: (callback) => callback(),
    })
    for (const key of ['Escape', 'Tab']) {
      for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
        const event = { ...fixture.createEvent(key), ...composition }
        manager.handleKeyDown(event)
        expect(fixture.onClose).not.toHaveBeenCalled()
        expect(event.preventDefault).not.toHaveBeenCalled()
        expect(event.stopPropagation).not.toHaveBeenCalled()
      }
    }
    manager.handleKeyDown(fixture.createEvent('Escape'))
    expect(fixture.onClose).toHaveBeenCalledOnce()
  })

  it('cancels a deferred focus return when StrictMode reactivates the modal', async () => {
    const createManager = await loadCreateManager()
    const createLifecycle = await loadCreateModalFocusLifecycle()
    expect(createManager).toBeTypeOf('function')
    expect(createLifecycle).toBeTypeOf('function')
    if (!createManager || !createLifecycle) return
    const fixture = createFixture()
    const scheduled = new Set<() => void>()
    const schedule = (callback: () => void): (() => void) => {
      scheduled.add(callback)
      return () => scheduled.delete(callback)
    }
    const manager = createManager({
      root: fixture.root,
      opener: fixture.opener,
      onClose: fixture.onClose,
      getActiveElement: fixture.getActiveElement,
      schedule,
    })
    const lifecycle = createLifecycle()

    lifecycle.activate(manager)
    lifecycle.deactivate(manager)
    lifecycle.activate(manager)
    for (const callback of scheduled) callback()

    expect(fixture.opener.focus).not.toHaveBeenCalled()
    expect(fixture.items[0]?.focus).toHaveBeenCalledTimes(2)
  })

  it('dismisses a conversation overlay and restores its trigger through the shared helper', async () => {
    const dismissAndRestoreFocus = await loadDismissAndRestoreFocus()
    expect(dismissAndRestoreFocus).toBeTypeOf('function')
    if (!dismissAndRestoreFocus) return
    const fixture = createFixture()
    const onDismiss = vi.fn()

    dismissAndRestoreFocus({
      onDismiss,
      opener: fixture.opener,
      schedule: (callback) => callback(),
    })

    expect(onDismiss).toHaveBeenCalledOnce()
    expect(fixture.opener.focus).toHaveBeenCalledWith({ preventScroll: true })
  })
})

describe('production modal wiring', () => {
  it('renders the production modal boundary with its complete semantic contract', async () => {
    const ModalSurface = await loadModalSurface()
    expect(ModalSurface).toBeTypeOf('function')
    if (!ModalSurface) return
    const titleId = 'modal-title'
    const markup = renderToStaticMarkup(
      createElement(
        ModalSurface,
        {
          open: true,
          labelledBy: titleId,
          backdropClassName: 'test-backdrop',
          surfaceClassName: 'test-surface',
          onClose: () => undefined,
        },
        createElement('h2', { id: titleId }, 'Modal title'),
      ),
    )

    expect(markup).toContain('class="modal-surface-backdrop test-backdrop"')
    expect(markup).toContain('role="presentation"')
    expect(markup).toContain('class="modal-surface test-surface"')
    expect(markup).toContain('aria-labelledby="modal-title"')
    expect(markup).toContain('aria-modal="true"')
    expect(markup).toContain('role="dialog"')
    expect(markup).toContain('tabindex="-1"')
  })

  it('routes all four callers through ModalSurface while preserving caller refs', () => {
    const appSource = ['./App.tsx', './app/AppOverlays.tsx']
      .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
      .join('\\n')
    const newTaskSource = readFileSync(new URL('./components/workspace/NewTaskDialog.tsx', import.meta.url), 'utf8')
    const generateSource = readFileSync(new URL('./views/generation/AssetReferenceDialog.tsx', import.meta.url), 'utf8')
    const assetsSource = ['./views/AssetLibraryView.tsx', './views/AssetUploadDialog.tsx']
      .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
      .join('\n')

    expect(appSource.match(/<ModalSurface/gu)).toHaveLength(1)
    expect(newTaskSource.match(/<ModalSurface/gu)).toHaveLength(1)
    expect(generateSource.match(/<ModalSurface/gu)).toHaveLength(1)
    expect(assetsSource.match(/<ModalSurface/gu)).toHaveLength(1)
    expect(`${appSource}\n${newTaskSource}\n${generateSource}\n${assetsSource}`).not.toContain('useModalFocus({')
    expect(newTaskSource).toContain('initialFocusRef={nameInputRef}')
    expect(appSource).toContain('openerRef={newTaskDialogTriggerRef}')
    expect(appSource).toContain('initialFocusRef={settingsInitialFocusRef}')
    expect(generateSource).toContain('initialFocusRef={mentionInitialFocusRef}')
    expect(assetsSource).toContain('initialFocusRef={state.uploadInitialFocusRef}')
    expect(`${appSource}\n${newTaskSource}\n${generateSource}\n${assetsSource}`).not.toContain('key={language}')
  })
})
