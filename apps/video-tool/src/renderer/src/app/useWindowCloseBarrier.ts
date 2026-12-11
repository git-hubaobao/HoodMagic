import { useEffect } from 'react'
import type { WindowLifecycleApi } from '../../../shared/ipc/windowLifecycle'
import { lockWindowCloseBackground } from '../hooks/modalBackground'
import { workspaceLeaveBarrier } from './WorkspaceLeaveBarrier'
import { flushWorkspaceNavigation } from './workspaceNavigation'

export function useWindowCloseBarrier(
  api: WindowLifecycleApi | undefined,
  onError: (message: string) => void,
  language: 'zh' | 'en',
): void {
  useEffect(() => {
    if (!api) return
    let activeRequest: string | undefined
    let unlock: (() => void) | undefined
    let decisionPending = false
    const updateDecision = () => {
      if (!activeRequest || !api.setWindowCloseDecisionPending) return
      const visible = [...document.querySelectorAll<HTMLElement>('[data-window-close-decision]')]
        .some(element => element.getClientRects().length > 0 && !element.closest('[hidden], [inert]'))
      if (decisionPending === visible) return
      decisionPending = visible
      api.setWindowCloseDecisionPending({ requestId: activeRequest, pending: visible })
    }
    const observer = api.setWindowCloseDecisionPending && typeof MutationObserver !== 'undefined'
      ? new MutationObserver(updateDecision) : undefined
    observer?.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'inert'] })
    const resume = () => {
      if (activeRequest && decisionPending) api.setWindowCloseDecisionPending?.({ requestId: activeRequest, pending: false })
      decisionPending = false
      activeRequest = undefined
      unlock?.()
      unlock = undefined
    }
    const removeAbort = api.onWindowCloseAborted((request) => {
      if (request && request.requestId !== activeRequest) return
      resume()
    })
    const removeRequest = api.onWindowCloseRequested((request) => {
      if (request.requestId === activeRequest) return
      resume()
      activeRequest = request.requestId
      unlock = lockWindowCloseBackground(document)
      updateDecision()
      void flushWorkspaceNavigation()
        .then(() => workspaceLeaveBarrier.prepare('window-close'))
        .then(() => {
          if (activeRequest !== request.requestId) return
          if (decisionPending) api.setWindowCloseDecisionPending?.({ requestId: request.requestId, pending: false })
          decisionPending = false
          api.completeWindowClose({ requestId: request.requestId, allowed: true })
        })
        .catch(() => {
          if (activeRequest !== request.requestId) return
          resume()
          onError(
            language === 'zh'
              ? '仍有内容未确认保存，已保留当前窗口。请完成保存或处理恢复草稿后再关闭。'
              : 'Some edits are not confirmed saved. The window remains open; save or resolve the recovery draft before closing.',
          )
          try {
            api.completeWindowClose({ requestId: request.requestId, allowed: false })
          } catch {
            /* Keep the window and edits. Main's timeout also aborts this request. */
          }
        })
    })
    return () => {
      removeRequest()
      removeAbort()
      observer?.disconnect()
      resume()
    }
  }, [api, onError, language])
}
