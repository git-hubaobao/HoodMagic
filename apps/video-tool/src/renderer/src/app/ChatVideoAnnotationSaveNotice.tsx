import { X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatVideoOperationDraftChanged } from '../../../shared/ipc/videoAnnotation'
import type { VideoToolApi, VideoToolSessionState } from '../../../shared/video'
import { loadChatVideoOperation, queueChatVideoOperation } from '../views/generation/ChatVideoComposerController'
import { navigateWorkspace } from './workspaceNavigation'
import './chat-video-annotation-save-notice.css'

type SavedEvent = ChatVideoOperationDraftChanged & { receipt: NonNullable<ChatVideoOperationDraftChanged['receipt']> }
type Notice = { event: SavedEvent; failed: boolean }
const sourceKey = (event: SavedEvent) => JSON.stringify([event.workspaceItemId, event.source])
const requestFor = (event: SavedEvent, chinese: boolean) => ({
  context: { surface: 'chat' as const, conversationId: event.workspaceItemId },
  operation: 'edit' as const,
  primarySource: event.source,
  chinese,
})

/** Lives above keyed Chat pages: a durable save never navigates a different page by itself. */
export function ChatVideoAnnotationSaveNotice(
  props: Readonly<{
    api: Pick<VideoToolApi, 'onChatVideoOperationDraftChanged' | 'getSessionState' | 'setActiveWorkspaceItem'>
    language: 'zh' | 'en'
    visibleConversationId?: string | undefined
    navigationKey: string
    onSession(session: VideoToolSessionState): void
    onWorkspace(): void
  }>,
) {
  const latest = useRef(props)
  latest.current = props
  const alive = useRef(true)
  const seen = useRef(new Set<string>())
  const [notices, setNotices] = useState<Notice[]>([])
  const [opening, setOpening] = useState<string>()
  const openingRef = useRef(false)
  const put = useCallback((event: SavedEvent, failed = false) => {
    if (alive.current)
      setNotices((previous) => [
        ...previous.filter((item) => sourceKey(item.event) !== sourceKey(event)),
        { event, failed },
      ])
  }, [])
  const dismiss = useCallback((event: SavedEvent) => {
    if (alive.current)
      setNotices((previous) => previous.filter((item) => item.event.receipt.operationId !== event.receipt.operationId))
  }, [])
  useEffect(() => {
    alive.current = true
    const off = props.api.onChatVideoOperationDraftChanged?.((event) => {
      if (!event.receipt) return
      const saved = event as SavedEvent
      const receiptKey = JSON.stringify([event.workspaceItemId, event.receipt.operationId])
      if (seen.current.has(receiptKey)) return
      seen.current.add(receiptKey)
      const owner = latest.current
      const request = requestFor(saved, owner.language === 'zh')
      if (owner.visibleConversationId !== event.workspaceItemId) {
        queueChatVideoOperation(request)
        put(saved)
        return
      }
      // Wait for the existing source's writes before changing its composer key.
      void navigateWorkspace(() => {
        if (!alive.current) return
        if (
          latest.current.navigationKey !== owner.navigationKey ||
          latest.current.visibleConversationId !== event.workspaceItemId
        ) {
          queueChatVideoOperation(request)
          put(saved)
          return
        }
        loadChatVideoOperation(request)
        dismiss(saved)
      }).catch(() => put(saved, true))
    })
    return () => {
      alive.current = false
      off?.()
    }
  }, [props.api, put, dismiss])

  const open = async (event: SavedEvent) => {
    if (openingRef.current) return
    openingRef.current = true
    setOpening(event.receipt.operationId)
    try {
      await navigateWorkspace(async () => {
        const current = latest.current
        // Check before changing Main's active item. Deleted origins are never recreated.
        const snapshot = await current.api.getSessionState()
        if (!snapshot.workspaceItems.some((item) => item.id === event.workspaceItemId && item.kind === 'chat'))
          throw new Error('Original conversation unavailable')
        if (!alive.current || latest.current.navigationKey !== current.navigationKey)
          throw new Error('Navigation changed')
        const session = await current.api.setActiveWorkspaceItem(event.workspaceItemId)
        if (
          session.activeWorkspaceItem?.kind !== 'chat' ||
          session.activeWorkspaceItem.id !== event.workspaceItemId ||
          !session.workspaceItems.some((item) => item.id === event.workspaceItemId && item.kind === 'chat')
        )
          throw new Error('Original conversation unavailable')
        if (!alive.current || latest.current.navigationKey !== current.navigationKey)
          throw new Error('Navigation changed')
        // Queue before mounting; the exact owner consumes once even if no listener exists yet.
        loadChatVideoOperation(requestFor(event, current.language === 'zh'))
        current.onSession(session)
        current.onWorkspace()
      })
      dismiss(event)
    } catch {
      put(event, true)
    } finally {
      openingRef.current = false
      if (alive.current) setOpening(undefined)
    }
  }
  if (!notices.length) return null
  const zh = props.language === 'zh'
  return (
    <section className="chat-video-save-notices" aria-label={zh ? '视频编辑保存反馈' : 'Saved video edits'}>
      {notices.map(({ event, failed }) => (
        <aside className="chat-video-save-notice" key={sourceKey(event)}>
          <div className="chat-video-save-notice__message">
            <output>{zh ? '视频编辑已保存至原对话。' : 'Video edits were saved to the original conversation.'}</output>
            {failed ? (
              <span className="chat-video-save-notice__error" role="alert">
                {zh
                  ? '暂时无法返回原对话。请确认对话仍存在并重试；当前页面与输入已保留。'
                  : 'Could not return to the original conversation. Check that it still exists and retry. Your current page and input are preserved.'}
              </span>
            ) : null}
          </div>
          <div className="chat-video-save-notice__actions">
            <button className="secondary-button" type="button" disabled={!!opening} onClick={() => void open(event)}>
              {opening === event.receipt.operationId
                ? zh
                  ? '正在返回…'
                  : 'Opening…'
                : zh
                  ? '返回原对话'
                  : 'Return to original conversation'}
            </button>
            <button
              className="icon-button"
              type="button"
              disabled={!!opening}
              aria-label={zh ? '关闭视频编辑保存反馈' : 'Dismiss saved video edits'}
              onClick={() => dismiss(event)}
            >
              <X aria-hidden="true" size={16} />
            </button>
          </div>
        </aside>
      ))}
    </section>
  )
}
