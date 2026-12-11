import { useEffect, useSyncExternalStore } from 'react'
import type { GenerateViewController } from '../../views/generation/useGenerateViewController'
import { generationSourceFocus } from './GenerationSourceFocus'

export function useChatGenerationSourceFocus(controller: GenerateViewController): void {
  const request = useSyncExternalStore(
    generationSourceFocus.subscribe,
    generationSourceFocus.snapshot,
    generationSourceFocus.snapshot,
  )
  const { workspaceItemId, messageAreaRef, pinnedToBottomRef, updateMessageScrollState, onError, language } = controller
  useEffect(() => {
    if (!request || request.owner.kind !== 'chat' || !generationSourceFocus.matches(workspaceItemId, 'chat')) return
    const container = messageAreaRef.current
    if (!container) return
    pinnedToBottomRef.current = false
    const messageId = request.legacyTaskId ?? request.owner.messageId
    let live = true
    const focus = (): boolean => {
      if (!live || generationSourceFocus.snapshot()?.sequence !== request.sequence) return true
      const target = container.querySelector<HTMLElement>(`[data-generation-source-id="${CSS.escape(messageId)}"]`)
      // Settings may still own modal focus when the navigation request arrives.
      // Do not consume a request until its exact target can receive focus.
      if (!target || target.closest('[inert], [hidden], [aria-hidden="true"]')) return false
      target.scrollIntoView({ block: 'center', behavior: 'instant' })
      target.focus({ preventScroll: true })
      if (target.ownerDocument.activeElement !== target) return false
      updateMessageScrollState()
      generationSourceFocus.consume(request.sequence)
      return true
    }
    let frame = 0
    const scheduleFocus = () => {
      cancelAnimationFrame(frame)
      // Modal cleanup schedules its opener restoration first. The source owns
      // the following focus handoff after background inertness is released.
      frame = requestAnimationFrame(() => {
        if (focus()) observer.disconnect()
      })
    }
    const observer = new MutationObserver(scheduleFocus)
    observer.observe(container.ownerDocument.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['inert', 'aria-hidden', 'hidden'],
    })
    scheduleFocus()
    const timeout = setTimeout(() => {
      observer.disconnect()
      if (live && generationSourceFocus.snapshot()?.sequence === request.sequence) {
        generationSourceFocus.consume(request.sequence)
        onError(
          language === 'zh'
            ? '原始消息暂时无法显示，未定位到其他消息。'
            : 'The original message could not be displayed. No different message was selected.',
        )
      }
    }, 5000)
    return () => {
      live = false
      observer.disconnect()
      cancelAnimationFrame(frame)
      clearTimeout(timeout)
    }
  }, [language, messageAreaRef, onError, pinnedToBottomRef, request, updateMessageScrollState, workspaceItemId])
}
