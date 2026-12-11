import { useEffect, useRef, useSyncExternalStore, type RefObject } from 'react'
import type { ChatTextApi, ChatTextMessage } from '../../../../shared/workbench/chatText'
import { creativeChatTextReveal, focusCreativeChatTextTarget, readCreativeChatTextReveal } from './CreativeNativeTargetReveal'

export function useCreativeChatTextTargetReveal(options: Readonly<{ workspaceItemId: string; ready: boolean; api: Pick<ChatTextApi, 'getChatTextMessage'>; root: RefObject<HTMLElement | null>; onLoaded: (message: ChatTextMessage) => void; onError: (error: unknown) => void }>): void {
  const request = useSyncExternalStore(creativeChatTextReveal.subscribe, creativeChatTextReveal.snapshot, creativeChatTextReveal.snapshot)
  const latest = useRef(options); latest.current = options
  useEffect(() => {
    // The initial page can otherwise insert a hundred rows above the exact
    // target after focus succeeded, moving it out of view and losing the
    // consumed request. Let the native page finish before revealing the row.
    if (!options.ready || !request || !creativeChatTextReveal.matches(request, options.workspaceItemId)) return
    let live = true, frame = 0, timeout: ReturnType<typeof setTimeout> | undefined, observer: MutationObserver | undefined
    const active = () => live && creativeChatTextReveal.matches(request, options.workspaceItemId)
    const fail = (error: unknown) => { if (active()) { creativeChatTextReveal.consume(request.sequence); latest.current.onError(error) } }
    void readCreativeChatTextReveal(request, options.workspaceItemId, options.api).then(message => {
      if (!message || !active()) return
      latest.current.onLoaded(message)
      const schedule = () => {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => {
          const root = latest.current.root.current
          if (!active()) { observer?.disconnect(); return }
          if (root && focusCreativeChatTextTarget(root, request)) { creativeChatTextReveal.consume(request.sequence); observer?.disconnect(); if (timeout) clearTimeout(timeout) }
        })
      }
      const root = latest.current.root.current
      if (root) { observer = new MutationObserver(schedule); observer.observe(root.ownerDocument.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['inert', 'hidden', 'aria-hidden'] }) }
      timeout = setTimeout(() => { observer?.disconnect(); fail(new Error('The original Chat text message could not receive focus.')) }, 5000)
      schedule()
    }).catch(fail)
    return () => { live = false; observer?.disconnect(); cancelAnimationFrame(frame); if (timeout) clearTimeout(timeout) }
  }, [request, options.workspaceItemId, options.ready, options.api])
}
