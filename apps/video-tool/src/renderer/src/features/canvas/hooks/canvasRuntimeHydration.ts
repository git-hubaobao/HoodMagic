const initialRuntimeHydrationNodeLimit = 64

export type CanvasRuntimeHydrationFrameScheduler = Readonly<{
  requestAnimationFrame: (callback: FrameRequestCallback) => number
  cancelAnimationFrame: (handle: number) => void
}>

const browserAnimationFrames = (): CanvasRuntimeHydrationFrameScheduler => ({
  requestAnimationFrame: (callback) => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      return window.requestAnimationFrame(callback)
    }
    return globalThis.setTimeout(() => callback(Date.now()), 0) as unknown as number
  },
  cancelAnimationFrame: (handle) => {
    if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(handle)
      return
    }
    globalThis.clearTimeout(handle)
  },
})

/**
 * Keeps large Canvas runtime projections out of the first paint while retaining
 * immediate hydration for ordinary workflows. The returned cleanup is safe to
 * call during unmount or before either animation frame has run.
 */
export const deferInitialCanvasRuntimeLoad = (
  nodeCount: number,
  load: () => void,
  animationFrames: CanvasRuntimeHydrationFrameScheduler = browserAnimationFrames(),
): (() => void) => {
  if (nodeCount <= initialRuntimeHydrationNodeLimit) {
    load()
    return () => undefined
  }

  let cancelled = false
  let secondFrame: number | undefined
  const firstFrame = animationFrames.requestAnimationFrame(() => {
    if (cancelled) return
    secondFrame = animationFrames.requestAnimationFrame(() => {
      if (!cancelled) load()
    })
  })

  return () => {
    if (cancelled) return
    cancelled = true
    animationFrames.cancelAnimationFrame(firstFrame)
    if (secondFrame !== undefined) animationFrames.cancelAnimationFrame(secondFrame)
  }
}
