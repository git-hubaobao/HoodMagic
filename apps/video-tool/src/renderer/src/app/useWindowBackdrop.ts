import { type RefObject, useLayoutEffect } from 'react'
import { type WindowFrame, windowBackdropColor } from '../../../shared/windowAppearance'
import { subscribeModalRoot } from '../hooks/modalBackground'
import { projectWindowBackdrop, WINDOW_SCRIM_SELECTOR } from './windowBackdropProjection'

const BACKDROP_COLOR = '--desktop-window-backdrop-color'
const BACKDROP_DISCOVERY_SELECTOR = `${WINDOW_SCRIM_SELECTOR},style,link,.app-navigation-rail`

/** Keep the workspace/editor outside React updates caused by transient scrims. */
export function observeWindowBackdrop(host: HTMLElement, frame: WindowFrame): () => void {
  const document = host.ownerDocument
  const defaultView = document.defaultView
  if (!defaultView) return () => {}
  const view = defaultView
  const nativeOrder = new Map<HTMLElement, number>()
  let sequence = 0,
    pending = 0,
    disposed = false,
    sent = '',
    writtenStyle: string | null = null
  let removeActive: (() => void) | undefined
  let resized: ResizeObserver | undefined
  let watched: ReadonlySet<HTMLElement> = new Set()
  let scrimFreeViewports = new WeakSet<HTMLElement>()
  const schedule = () => {
    if (!disposed && !pending) pending = view.requestAnimationFrame(synchronize)
  }
  const modalToggle = (event: Event) => {
    if (event.target instanceof HTMLDialogElement) {
      if (
        (event as ToggleEvent).newState === 'open' &&
        (event.type === 'beforetoggle' || !nativeOrder.has(event.target))
      ) {
        nativeOrder.set(event.target, ++sequence)
      }
      schedule()
    }
  }
  const activeEvents = [
    'transitionrun',
    'transitionend',
    'transitioncancel',
    'animationstart',
    'animationend',
    'animationcancel',
  ]
  const discovery = new MutationObserver((records) => {
    const external = records.filter(
      (record) =>
        !(record.target === host && record.attributeName === 'style' && host.getAttribute('style') === writtenStyle),
    )
    if (!external.length) return
    if (!host.isConnected) {
      dispose()
      return
    }
    // Every scrim selector is a class or tag. Invalidate before inspecting this
    // batch, including moves between render trees and newly matching classes.
    if (external.some((record) => record.type === 'childList' || record.attributeName === 'class')) {
      scrimFreeViewports = new WeakSet()
    }
    const relevant = (node: Node) =>
      node instanceof HTMLElement &&
      (node.matches(BACKDROP_DISCOVERY_SELECTOR) || !!node.querySelector(WINDOW_SCRIM_SELECTOR))
    const relevantTarget = (record: MutationRecord): boolean => {
      const target = record.target
      if (
        record.attributeName !== 'style' ||
        !(target instanceof HTMLElement) ||
        !target.classList.contains('react-flow__viewport')
      ) {
        return relevant(target)
      }
      // Only skip repeating a proven-negative descendant query. The target
      // itself, real inline scrims, portal discovery and active tracking stay live.
      if (target.matches(BACKDROP_DISCOVERY_SELECTOR)) return true
      if (scrimFreeViewports.has(target)) return false
      if (target.querySelector(WINDOW_SCRIM_SELECTOR)) return true
      scrimFreeViewports.add(target)
      return false
    }
    if (
      removeActive ||
      external.some(
        (record) =>
          record.target === document.documentElement ||
          record.target === document.body ||
          relevantTarget(record) ||
          [...record.addedNodes, ...record.removedNodes].some(relevant),
      )
    )
      schedule()
  })
  function synchronize(): void {
    pending = 0
    if (disposed) return
    if (!host.isConnected) {
      dispose()
      return
    }
    const projection = projectWindowBackdrop(host, nativeOrder)
    const serialized = JSON.stringify(projection.layers)
    if (serialized !== sent) {
      frame.setBackdrop?.(projection.layers)
      sent = serialized
    }
    const color = projection.headerLayers.length ? windowBackdropColor(projection.baseHex, projection.headerLayers) : ''
    if (host.style.getPropertyValue(BACKDROP_COLOR) !== color) {
      if (color) host.style.setProperty(BACKDROP_COLOR, color)
      else host.style.removeProperty(BACKDROP_COLOR)
      writtenStyle = host.getAttribute('style')
    }
    const previousWatched = watched
    watched = projection.watched
    for (const dialog of nativeOrder.keys()) {
      if (!dialog.isConnected || !dialog.matches(':modal')) nativeOrder.delete(dialog)
    }
    const animating = [...watched].some((element) =>
      element.getAnimations().some((animation) => animation.playState === 'running' || animation.pending),
    )
    // No RAF polling, scroll/animation listeners or ResizeObserver while idle.
    // The lightweight discovery observer/subscription must remain to detect the
    // next unregistered media scrim or native showModal().
    if (!projection.layers.length && !animating) {
      removeActive?.()
      removeActive = undefined
      resized = undefined
    } else if (!removeActive) {
      resized = new ResizeObserver(schedule)
      for (const element of watched) resized.observe(element)
      const animationChanged = (event: Event) => {
        if (event.target instanceof HTMLElement && watched.has(event.target)) schedule()
      }
      view.addEventListener('resize', schedule)
      document.addEventListener('scroll', schedule, true)
      for (const name of activeEvents) document.addEventListener(name, animationChanged, true)
      removeActive = () => {
        resized?.disconnect()
        view.removeEventListener('resize', schedule)
        document.removeEventListener('scroll', schedule, true)
        for (const name of activeEvents) document.removeEventListener(name, animationChanged, true)
      }
    } else {
      for (const element of previousWatched) if (!watched.has(element)) resized?.unobserve(element)
      for (const element of watched) if (!previousWatched.has(element)) resized?.observe(element)
    }
    if (animating) schedule()
  }
  const unsubscribe = subscribeModalRoot(document, schedule)
  function dispose(): void {
    if (disposed) return
    disposed = true
    if (pending) view.cancelAnimationFrame(pending)
    discovery.disconnect()
    unsubscribe()
    removeActive?.()
    document.removeEventListener('beforetoggle', modalToggle, true)
    document.removeEventListener('toggle', modalToggle, true)
    document.removeEventListener('close', schedule, true)
    document.removeEventListener('fullscreenchange', schedule)
    host.style.removeProperty(BACKDROP_COLOR)
    nativeOrder.clear()
    if (sent !== '[]') frame.setBackdrop?.([])
  }
  discovery.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'hidden', 'open', 'data-theme'],
  })
  document.addEventListener('beforetoggle', modalToggle, true)
  document.addEventListener('toggle', modalToggle, true)
  document.addEventListener('close', schedule, true)
  document.addEventListener('fullscreenchange', schedule)
  synchronize()
  return dispose
}

export function useWindowBackdrop(frame: WindowFrame | undefined, host: RefObject<HTMLDivElement | null>): void {
  useLayoutEffect(() => {
    if (frame?.titleBarOverlay && host.current) return observeWindowBackdrop(host.current, frame)
  }, [frame, host])
}
