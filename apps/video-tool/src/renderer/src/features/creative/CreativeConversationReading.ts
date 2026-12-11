import type { CreativeMessage } from '../../../../shared/creative/contracts'

export type CreativeConversationReading = Readonly<{
  items: readonly CreativeMessage[]
  follow: boolean
  newActivity: boolean
  anchorId?: string
  anchorOffset: number
  scrollTop: number
}>

/** A stable message anchor survives a different conversation's DOM and changes
 * to message heights while this conversation is in the background. */
export function captureCreativeConversationReading(element: HTMLDivElement | null, items: readonly CreativeMessage[], follow: boolean, newActivity: boolean): CreativeConversationReading {
  const bounds = element?.getBoundingClientRect()
  const anchor = element && Array.from(element.querySelectorAll<HTMLElement>('.creative-message')).find(row => row.getBoundingClientRect().bottom > (bounds?.top ?? 0) + 1)
  return {
    items, follow, newActivity,
    ...(anchor?.dataset.messageId ? { anchorId: anchor.dataset.messageId } : {}),
    anchorOffset: anchor && bounds ? anchor.getBoundingClientRect().top - bounds.top : 0,
    scrollTop: element?.scrollTop ?? 0,
  }
}

export function restoreCreativeConversationReading(element: HTMLDivElement, saved: CreativeConversationReading): void {
  if (saved.follow) { element.scrollTop = element.scrollHeight; return }
  const anchor = Array.from(element.querySelectorAll<HTMLElement>('.creative-message')).find(row => row.dataset.messageId === saved.anchorId)
  element.scrollTop = anchor ? element.scrollTop + anchor.getBoundingClientRect().top - element.getBoundingClientRect().top - saved.anchorOffset : saved.scrollTop
}
