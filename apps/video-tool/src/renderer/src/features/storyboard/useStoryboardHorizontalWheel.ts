import { type RefObject, useEffect } from 'react'

/** Keep the sheet and its read-only Canvas projection on the same wheel gesture. */
export function useStoryboardHorizontalWheel(ref: RefObject<HTMLElement | null>, enabled: boolean): void {
  useEffect(() => {
    const element = ref.current
    if (!element || !enabled) return
    const wheel = (event: WheelEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || !event.deltaY) return
      event.preventDefault()
      event.stopPropagation()
      const unit = event.deltaMode === 1 ? 22 : event.deltaMode === 2 ? element.clientWidth : 1
      element.scrollLeft += (event.deltaY + event.deltaX) * unit
    }
    element.addEventListener('wheel', wheel, { passive: false, capture: true })
    return () => element.removeEventListener('wheel', wheel, { capture: true })
  }, [ref, enabled])
}
