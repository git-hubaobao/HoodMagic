import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'

export type CreativePrependReadingAnchor = Readonly<{
  sessionId: string
  generation: number
  anchorId?: string
  anchorOffset: number
  scrollTop: number
  height: number
}>

type TrackedAnchor = {
  saved: CreativePrependReadingAnchor
  element: HTMLDivElement
  expectedScrollTop: number
  observer?: ResizeObserver
  observed: Set<Element>
}

/** Preserve the message and pixel offset selected by ordinary reading as well
 * as pagination/session restoration. A later human scroll replaces that
 * position; expanding a card or resizing the composer does not. */
export function useCreativeReadingAnchor(scroll: RefObject<HTMLDivElement | null>, sessionId: string | undefined) {
  const owner = useRef(sessionId), generation = useRef(0)
  const pending = useRef<CreativePrependReadingAnchor | undefined>(undefined)
  const deferredRestore = useRef<CreativePrependReadingAnchor | undefined>(undefined)
  const tracked = useRef<TrackedAnchor | undefined>(undefined)
  owner.current = sessionId

  const cancel = useCallback(() => {
    generation.current++
    pending.current = undefined
    deferredRestore.current = undefined
    tracked.current?.observer?.disconnect()
    tracked.current = undefined
  }, [])

  const reconcile = useCallback(() => {
    const current = tracked.current
    if (!current) return
    const { element, saved } = current
    // Scroll events are asynchronous. Detect a direct scrollTop change here as
    // well, before an observer could pull the human back to the previous point.
    if (scroll.current !== element || owner.current !== saved.sessionId || generation.current !== saved.generation) {
      cancel()
      return
    }
    // The same conversation stays mounted behind other workspaces. Hidden DOM
    // has zero geometry/scroll offsets; neither is a new human reading position.
    if (!element.getClientRects().length) return
    if (element.scrollTop !== current.expectedScrollTop) { cancel(); return }
    const anchor = Array.from(element.querySelectorAll<HTMLElement>('.creative-message')).find(row => row.dataset.messageId === saved.anchorId)
    if (!anchor) { cancel(); return }
    const delta = anchor.getBoundingClientRect().top - element.getBoundingClientRect().top - saved.anchorOffset
    if (delta) element.scrollTop += delta
    current.expectedScrollTop = element.scrollTop
    // Only rows up to the retained message can move it. Do not keep observers
    // for the rest of a long transcript or a conversation that is no longer read.
    const preceding = new Set<Element>([element])
    // The transcript uses display: contents and has no box for ResizeObserver.
    // Include preceding siblings at each level down to the actual message.
    for (let row: Element | null = anchor; row && row !== element; row = row.parentElement) {
      for (let sibling: Element | null = row; sibling; sibling = sibling.previousElementSibling) {
        preceding.add(sibling)
      }
    }
    for (const child of current.observed) if (!preceding.has(child)) current.observer?.unobserve(child)
    for (const child of preceding) if (!current.observed.has(child)) current.observer?.observe(child)
    current.observed = preceding
  }, [cancel, scroll])

  const capture = useCallback((): CreativePrependReadingAnchor | undefined => {
    const element = scroll.current, id = owner.current
    if (!element || !id || !element.getClientRects().length) return undefined
    cancel()
    const bounds = element.getBoundingClientRect()
    const anchor = Array.from(element.querySelectorAll<HTMLElement>('.creative-message')).find(row => row.getBoundingClientRect().bottom > bounds.top + 1)
    const saved: CreativePrependReadingAnchor = {
      sessionId: id, generation: generation.current,
      ...(anchor?.dataset.messageId ? { anchorId: anchor.dataset.messageId } : {}),
      anchorOffset: anchor ? anchor.getBoundingClientRect().top - bounds.top : 0,
      scrollTop: element.scrollTop, height: element.scrollHeight,
    }
    pending.current = saved
    return saved
  }, [cancel, scroll])

  const track = useCallback((saved: CreativePrependReadingAnchor, element: HTMLDivElement) => {
    const current: TrackedAnchor = { saved, element, expectedScrollTop: element.scrollTop, observed: new Set() }
    if (typeof ResizeObserver !== 'undefined') current.observer = new ResizeObserver(reconcile)
    tracked.current = current
    reconcile()
  }, [reconcile])

  const restore = useCallback((saved: CreativePrependReadingAnchor) => {
    const element = scroll.current
    if (!element || pending.current !== saved || owner.current !== saved.sessionId || generation.current !== saved.generation) return
    if (!element.getClientRects().length) { deferredRestore.current = saved; return }
    deferredRestore.current = undefined
    pending.current = undefined
    if (element.scrollTop !== saved.scrollTop) { cancel(); return }
    if (!saved.anchorId) { element.scrollTop += element.scrollHeight - saved.height; return }
    track(saved, element)
  }, [cancel, scroll, track])

  /** Conversation restoration can remount older cards in their loading state.
   * Retain the saved message through their later original/media projections. */
  const retain = useCallback((reading: Readonly<{ anchorId?: string; anchorOffset: number }>) => {
    cancel()
    const element = scroll.current, id = owner.current
    if (!element || !id || !reading.anchorId) return
    track({
      sessionId: id, generation: generation.current, anchorId: reading.anchorId,
      anchorOffset: reading.anchorOffset, scrollTop: element.scrollTop, height: element.scrollHeight,
    }, element)
  }, [cancel, scroll, track])

  useLayoutEffect(() => {
    cancel()
    const element = scroll.current
    if (!element) return
    const onScroll = () => {
      if (!element.getClientRects().length) return
      const current = tracked.current
      if (current?.element === element && element.scrollTop === current.expectedScrollTop) return
      if (pending.current && element.scrollTop === pending.current.scrollTop) return
      cancel()
      // Following the newest response belongs to Workspace. Once the human
      // reads earlier content, retain the actual first visible message through
      // delayed originals, media, details, reviews and composer/queue resizing.
      if (element.scrollHeight - element.clientHeight - element.scrollTop <= 64) return
      const saved = capture()
      pending.current = undefined
      if (saved?.anchorId) track(saved, element)
    }
    const onPointerDown = (event: PointerEvent) => {
      // A scrollbar drag takes over immediately. Clicking a disclosure or an
      // approval inside the transcript is a size change at the same position.
      if (event.target === element) cancel()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (!element.getClientRects().length) return
      if (!['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) return
      const target = event.target
      if (target instanceof Element && target.closest('input,textarea,[contenteditable="true"]')) return
      if (target instanceof Node && (element.contains(target) || target === document.body || target === document.documentElement)) cancel()
    }
    element.addEventListener('scroll', onScroll, { passive: true })
    element.addEventListener('wheel', cancel, { passive: true })
    element.addEventListener('touchstart', cancel, { passive: true })
    element.addEventListener('pointerdown', onPointerDown, { passive: true })
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      cancel()
      element.removeEventListener('scroll', onScroll)
      element.removeEventListener('wheel', cancel)
      element.removeEventListener('touchstart', cancel)
      element.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [cancel, capture, scroll, sessionId, track])

  // Parent refreshes can add another preceding row. Child-only artifact/media
  // commits are covered by the row ResizeObserver without a transcript rerender.
  useLayoutEffect(() => {
    if (deferredRestore.current) restore(deferredRestore.current)
    reconcile()
  })
  return { capture, restore, retain, cancel }
}
