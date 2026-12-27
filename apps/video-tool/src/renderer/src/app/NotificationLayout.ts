import { WINDOW_TITLEBAR_HEIGHT } from '../../../shared/windowAppearance'
import { activeModalRoot } from '../hooks/modalBackground'

// Functional page toolbars remain after the redundant shell banner is removed.
const topbarSelector = [
  '.desktop-window-titlebar',
  '.topbar',
  '.canvas-toolbar',
  '.library-topbar',
  '.templates-header',
  '.director-catalog-header',
  '.director-editor-header',
  '.storyboard-header',
  '.storyboard-toolbar',
  '[data-notification-topbar]',
].join(', ')
const modalTopbarSelector =
  '.settings-modal-header, .media-window__edit-toolbar, .media-preview__toolbar, .modal-close-button'
const protectedActionsSelector = [
  'footer',
  '.settings-save-button-slot',
  '.video-annotation-timebar',
  '.video-advanced-editor__tools',
  '.video-advanced-editor__session',
  '.image-mask-editor__tools',
  '.image-mask-editor__prompt-dock .media-composer__toolbar',
  '[data-media-workspace-video-controls]',
  '[data-window-close-decision]',
].join(', ')
const layouts = new WeakMap<Document, NotificationLayout>()
const gap = 8
const edge = 16
// Compact cards still fit a 32px dismiss target, 8px vertical padding and borders.
const minimumCardHeight = 32 + 2 * (8 + 1)

/** One measured column per window, independent of React's Host grouping.
 * Manual popovers retain their physical owner while escaping transformed or
 * clipped modal ancestors. They never acquire focus or unlock a background. */
class NotificationLayout {
  private readonly hosts = new Set<HTMLElement>()
  private readonly observed = new Set<Element>()
  private readonly resize: ResizeObserver
  private readonly mutations: MutationObserver
  private frame = 0
  private focusTarget: HTMLElement | null = null

  constructor(private readonly document: Document) {
    this.resize = new ResizeObserver(this.schedule)
    this.mutations = new MutationObserver(this.schedule)
    this.mutations.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'hidden', 'data-modal-top'],
    })
    document.defaultView?.addEventListener('resize', this.schedule)
    document.addEventListener('scroll', this.schedule, true)
    document.addEventListener('focusin', this.rememberFocus)
    this.rememberFocus()
  }

  register(host: HTMLElement): () => void {
    this.hosts.add(host)
    // A retained/portal subtree can commit its layout effect before it is
    // connected. The body observer will schedule presentation on attachment.
    this.update()
    return () => {
      this.hosts.delete(host)
      if (host.isConnected && host.matches(':popover-open')) host.hidePopover()
      if (this.hosts.size) this.update()
      else {
        const view = this.document.defaultView
        if (this.frame) view?.cancelAnimationFrame(this.frame)
        this.resize.disconnect()
        this.mutations.disconnect()
        view?.removeEventListener('resize', this.schedule)
        this.document.removeEventListener('scroll', this.schedule, true)
        this.document.removeEventListener('focusin', this.rememberFocus)
        layouts.delete(this.document)
      }
    }
  }

  restoreAfterDismiss(card: HTMLElement): void {
    if (!card.contains(this.document.activeElement)) return
    const owner = activeModalRoot(this.document)
    const target = this.focusTarget
    this.document.defaultView?.requestAnimationFrame(() => {
      if (activeModalRoot(this.document) !== owner || card.isConnected) return
      // A dismiss callback may itself focus a new action; preserve that intent.
      if (this.document.activeElement !== this.document.body) return
      if (target?.isConnected && !target.closest('[inert], [hidden]') && (!owner || owner.contains(target))) {
        target.focus({ preventScroll: true })
      } else if (owner?.isConnected) {
        owner.focus({ preventScroll: true })
      }
    })
  }

  private readonly rememberFocus = (): void => {
    const target = this.document.activeElement
    if (target instanceof HTMLElement && target !== this.document.body && !target.closest('[data-notification-host]')) {
      this.focusTarget = target
    }
  }

  private readonly schedule = (): void => {
    const view = this.document.defaultView
    if (this.hosts.size && !this.frame && view)
      this.frame = view.requestAnimationFrame(() => {
        this.frame = 0
        this.update()
      })
  }

  private readonly update = (): void => {
    const view = this.document.defaultView
    if (!view) return
    const width = Math.min(360, Math.max(0, view.innerWidth - edge * 2))
    const left = view.innerWidth - edge - width
    const owner = activeModalRoot(this.document)
    const measurable = (element: Element): boolean => {
      const box = element.getBoundingClientRect()
      return (
        box.width > 0 &&
        box.height > 0 &&
        box.bottom > 0 &&
        box.top < view.innerHeight &&
        !element.closest('[hidden]') &&
        view.getComputedStyle(element).visibility !== 'hidden'
      )
    }
    const intersectsColumn = (element: Element): boolean => {
      const box = element.getBoundingClientRect()
      return box.right > left && box.left < view.innerWidth - edge
    }
    const bars = [...this.document.querySelectorAll(topbarSelector)].filter(measurable)
    const mediaOwner = owner?.closest('.media-workspace-dialog') ?? owner
    const modalBars = mediaOwner ? [...mediaOwner.querySelectorAll(modalTopbarSelector)].filter(measurable) : []
    // Inert background bars still describe the window's safe title/topbar area.
    let top = Math.max(bars.length ? 0 : WINDOW_TITLEBAR_HEIGHT, ...bars.map((element) => element.getBoundingClientRect().bottom)) + 12
    for (const bar of modalBars) if (intersectsColumn(bar)) top = Math.max(top, bar.getBoundingClientRect().bottom + 12)
    const limit = view.innerHeight - edge
    const actions = mediaOwner
      ? [...mediaOwner.querySelectorAll(protectedActionsSelector)].filter(
          (element) => measurable(element) && !element.closest('[inert]'),
        )
      : []
    const hosts = [...this.hosts].filter((host) => host.isConnected && host.ownerDocument === this.document)
    // Removing a native popover closes its top-layer presentation. Reconnection
    // must re-open the same registered Host without another React effect or
    // moving its DOM/focus out of the legitimate modal interaction root.
    for (const host of hosts) if (!host.matches(':popover-open')) host.showPopover()
    const cards = hosts.flatMap((host) => [...host.querySelectorAll<HTMLElement>('.notification-card')])
    // A save action immediately below the header can leave too little room even
    // for a single compact card. Prefer the first free interval that fits.
    const gaps = gap * Math.max(0, cards.length - 1)
    const needed = minimumCardHeight * cards.length + gaps
    const intervals: { start: number; height: number }[] = []
    let start = top
    const boxes = actions.filter(intersectsColumn).map(action => action.getBoundingClientRect())
      .sort((a, b) => a.top - b.top)
    for (const box of boxes) {
      if (box.bottom + 12 <= start) continue
      if (box.top - 12 > start) intervals.push({ start, height: box.top - 12 - start })
      start = Math.max(start, box.bottom + 12)
    }
    if (start < limit) intervals.push({ start, height: limit - start })
    const available = intervals.find(interval => interval.height >= needed) ??
      intervals.sort((a, b) => b.height - a.height)[0]
    if (available) top = available.start
    const budget = Math.max(minimumCardHeight, ((available?.height ?? limit - top) - gaps) / Math.max(1, cards.length))
    const targets = new Set<Element>([this.document.documentElement, ...bars, ...modalBars, ...actions, ...hosts])
    for (const target of this.observed)
      if (!targets.has(target)) {
        this.resize.unobserve(target)
        this.observed.delete(target)
      }
    for (const target of targets)
      if (!this.observed.has(target)) {
        this.resize.observe(target)
        this.observed.add(target)
      }
    for (const host of hosts) {
      host.style.top = `${top}px`
      host.style.right = `${edge}px`
      host.style.width = `${width}px`
      host.style.setProperty('--notification-max-height', `${budget}px`)
      if (host.querySelector('.notification-card')) top += host.getBoundingClientRect().height + gap
    }
  }
}

export function registerNotificationHost(host: HTMLElement): () => void {
  const document = host.ownerDocument
  let layout = layouts.get(document)
  if (!layout) {
    layout = new NotificationLayout(document)
    layouts.set(document, layout)
  }
  return layout.register(host)
}

export function restoreNotificationFocus(card: HTMLElement): void {
  layouts.get(card.ownerDocument)?.restoreAfterDismiss(card)
}
