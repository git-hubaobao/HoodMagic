type Original = { inert: boolean; ariaHidden: string | null }
type ModalState = {
  roots: HTMLElement[]
  closeLocks: number
  originals: Map<HTMLElement, Original>
  overflow: string
  observer: MutationObserver
  refresh(): void
}
const states = new WeakMap<Document, ModalState>()
const listeners = new WeakMap<Document, Set<() => void>>()
const notificationIds = new WeakMap<HTMLElement, string>()
let notificationSequence = 0

/** Resolve the visible top modal independently of React effect registration order.
 * Portal children can register before their parent, while DOM order still
 * reflects the surface painted above it. Descendants always win over ancestors. */
export function topModalRoot(roots: readonly HTMLElement[]): HTMLElement | null {
  let top: HTMLElement | null = null
  for (const candidate of roots) {
    if (!candidate.isConnected) continue
    if (!top) {
      top = candidate
      continue
    }
    if (top.contains(candidate)) {
      top = candidate
      continue
    }
    if (candidate.contains(top)) continue
    const position = top.compareDocumentPosition(candidate)
    if (position & Node.DOCUMENT_POSITION_FOLLOWING) top = candidate
  }
  return top
}

/** The identity belongs to this physical dialog lifetime, never the current top dialog. */
export function modalNotificationId(root: HTMLElement): string {
  const explicit = root.dataset.notificationOwnerId
  if (explicit) return explicit
  let id = notificationIds.get(root)
  if (!id) {
    id = `modal-notification-${++notificationSequence}`
    notificationIds.set(root, id)
  }
  return id
}

export function notificationModalRoot(document: Document, instanceId: string): HTMLElement | null {
  return states.get(document)?.roots.find((root) => modalNotificationId(root) === instanceId) ?? null
}

export function activeModalRoot(document: Document): HTMLElement | null {
  return topModalRoot(states.get(document)?.roots ?? [])
}

export function subscribeModalRoot(document: Document, listener: () => void): () => void {
  const subscribers = listeners.get(document) ?? new Set()
  subscribers.add(listener)
  listeners.set(document, subscribers)
  return () => {
    subscribers.delete(listener)
  }
}

/** Lock only sibling branches, supporting both portals and nested inline dialogs.
 * Portal listboxes owned by the top dialog stay interactive. Original inert and
 * aria-hidden values are restored, including when modals close out of order. */
function ensureState(document: Document): ModalState {
  let state = states.get(document)
  const refresh = () => {
    const active = states.get(document)
    if (!active) return
    const top = topModalRoot(active.roots)
    const ownedMenuIds = new Set(
      top
        ? [...top.querySelectorAll('[aria-controls]')].flatMap((element) =>
            (element.getAttribute('aria-controls') ?? '').split(/\s+/),
          )
        : [],
    )
    const portals = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-canvas-composer-portal="true"]:not(.modal-surface):not(:has(.modal-surface))',
      ),
    ]
    const protectedRoots: HTMLElement[] = top ? [top] : []
    // Nested portal controls belong to the same modal, even when their trigger is
    // physically inside a parent portal rather than under the dialog DOM root.
    let added = true
    while (added) {
      added = false
      for (const element of portals) {
        if (protectedRoots.includes(element)) continue
        if (
          !element.id ||
          !(
            ownedMenuIds.has(element.id) ||
            protectedRoots.some((parent) => parent.id && parent.id === element.dataset.parameterPanelOwner)
          )
        )
          continue
        protectedRoots.push(element)
        element.querySelectorAll('[aria-controls]').forEach((control) => {
          for (const id of (control.getAttribute('aria-controls') ?? '').split(/\s+/)) ownedMenuIds.add(id)
        })
        added = true
      }
    }
    const blocked = new Set<HTMLElement>()
    // A close check may open a React save/recovery decision. Lock business
    // branches, never body itself: newly mounted top decisions remain usable.
    if (!top && active.closeLocks) {
      for (const element of document.body.children) {
        if (
          element instanceof HTMLElement &&
          !['SCRIPT', 'STYLE', 'LINK'].includes(element.tagName) &&
          !element.matches('[data-notification-host="true"]')
        )
          blocked.add(element)
      }
    }
    for (let branch: HTMLElement | null = top ?? null; branch?.parentElement; branch = branch.parentElement) {
      for (const sibling of branch.parentElement.children) {
        if (
          !(sibling instanceof HTMLElement) ||
          sibling === branch ||
          ['SCRIPT', 'STYLE', 'LINK'].includes(sibling.tagName)
        )
          continue
        if (protectedRoots.some((element) => sibling === element || sibling.contains(element))) continue
        blocked.add(sibling)
      }
      if (branch.parentElement === document.body) break
    }
    for (const [element, original] of active.originals) {
      if (blocked.has(element)) continue
      element.inert = original.inert
      if (original.ariaHidden === null) element.removeAttribute('aria-hidden')
      else element.setAttribute('aria-hidden', original.ariaHidden)
      active.originals.delete(element)
    }
    for (const element of blocked) {
      if (!active.originals.has(element))
        active.originals.set(element, { inert: element.inert, ariaHidden: element.getAttribute('aria-hidden') })
      element.inert = true
      if (element.getAttribute('aria-hidden') !== 'true') element.setAttribute('aria-hidden', 'true')
    }
    active.roots.forEach((element) => {
      element.closest<HTMLElement>('.modal-surface-backdrop')?.setAttribute('data-modal-top', String(element === top))
    })
  }
  if (!state) {
    state = {
      roots: [],
      closeLocks: 0,
      originals: new Map(),
      overflow: document.body.style.overflow,
      observer: new MutationObserver(refresh),
      refresh,
    }
    states.set(document, state)
    document.body.style.overflow = 'hidden'
    state.observer.observe(document.body, { childList: true, subtree: true })
  }
  return state
}

function releaseState(document: Document, state: ModalState): void {
  state.refresh()
  if (!state.roots.length && !state.closeLocks) {
    state.observer.disconnect()
    document.body.style.overflow = state.overflow
    states.delete(document)
  }
}

export function lockWindowCloseBackground(document: Document): () => void {
  const state = ensureState(document)
  state.closeLocks += 1
  state.refresh()
  let released = false
  return () => {
    if (released) return
    released = true
    state.closeLocks -= 1
    releaseState(document, state)
  }
}

export function lockModalBackground(root: HTMLElement): () => void {
  const document = root.ownerDocument
  const state = ensureState(document)
  state.roots.push(root)
  state.refresh()
  for (const listener of [...(listeners.get(document) ?? [])]) listener()
  return () => {
    const current = states.get(document)
    if (!current) return
    const index = current.roots.indexOf(root)
    if (index >= 0) current.roots.splice(index, 1)
    releaseState(document, current)
    for (const listener of [...(listeners.get(document) ?? [])]) listener()
  }
}
