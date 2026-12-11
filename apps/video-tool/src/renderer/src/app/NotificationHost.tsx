import { X } from 'lucide-react'
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { activeModalRoot, notificationModalRoot, subscribeModalRoot } from '../hooks/modalBackground'
import { registerNotificationHost, restoreNotificationFocus } from './NotificationLayout'
import { appNotificationSource, type NotificationSource } from './NotificationOwnership'
import './notifications.css'

const announced = new WeakMap<Document, Set<string>>()
export const NOTIFICATION_TIMEOUT_MS = 3000

/** Physical ownership keeps modal inert, Tab and pointer handling consistent.
 * A notification never exempts unrelated background branches from modal locks. */
export function NotificationHost({
  children,
  source = appNotificationSource,
  visible = true,
}: Readonly<{ children: ReactNode; source?: NotificationSource; visible?: boolean }>) {
  const document = typeof window === 'undefined' ? null : window.document
  const activeRoot = useSyncExternalStore(
    (listener) => (document ? subscribeModalRoot(document, listener) : () => {}),
    () => (document ? activeModalRoot(document) : null),
    () => null,
  )
  const root = document && source.kind === 'modal' ? notificationModalRoot(document, source.instanceId) : null
  const shown = Boolean(
    document && visible && (source.kind === 'modal' ? root && root === activeRoot : activeRoot === null),
  )
  const hostRef = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (!shown || !hostRef.current || (root && !root.contains(hostRef.current))) return
    return registerNotificationHost(hostRef.current)
  }, [shown, root])
  // A background error never enters a newly opened dialog. Parent-modal feedback
  // also stays hidden while a nested decision owns the focus and inert boundary.
  if (!document || !shown) return null
  return createPortal(
    // biome-ignore lint/a11y/useKeyWithClickEvents: This boundary only stops pointer propagation; native actions retain keyboard behavior.
    <aside
      className="notification-host"
      data-notification-host="true"
      data-notification-source={source.kind}
      ref={hostRef}
      popover="manual"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      {children}
    </aside>,
    root ?? document.body,
  )
}

export function NotificationCard({
  message,
  error = false,
  closeLabel,
  onDismiss,
  announcementId,
  kind,
}: Readonly<{
  message: string
  error?: boolean
  closeLabel: string
  onDismiss?: (() => void) | undefined
  announcementId?: string
  kind?: 'info' | 'success' | 'error' | undefined
}>) {
  const identity = announcementId ?? message
  const [expired, setExpired] = useState<string>()
  const current = useRef({ identity, onDismiss })
  current.current = { identity, onDismiss }
  // Cards mount only when their Host is actually visible. Owner channels retain
  // pending feedback behind modals, and each newly displayed event gets 3s.
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => {
      if (current.current.identity !== identity) return
      setExpired(identity)
      current.current.onDismiss?.()
    }, NOTIFICATION_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [identity, message])
  const semanticKind = kind ?? (error ? 'error' : 'info')
  const isError = semanticKind === 'error'
  const [previouslyAnnounced] = useState(() =>
    Boolean(announcementId && typeof document !== 'undefined' && announced.get(document)?.has(announcementId)),
  )
  useLayoutEffect(() => {
    if (!announcementId || typeof document === 'undefined') return
    const ids = announced.get(document) ?? new Set<string>()
    ids.add(announcementId)
    if (ids.size > 512) {
      const oldest = ids.values().next().value
      if (oldest) ids.delete(oldest)
    }
    announced.set(document, ids)
  }, [announcementId])
  if (!message || expired === identity) return null
  return (
    <div
      className={`toast notification-card${isError ? ' error-toast' : ''}`}
      data-notification-kind={semanticKind}
      role={previouslyAnnounced ? undefined : isError ? 'alert' : 'status'}
      aria-live={previouslyAnnounced ? 'off' : isError ? 'assertive' : 'polite'}
    >
      <span className="notification-card__content">{message}</span>
      {onDismiss ? (
        <button
          type="button"
          className="icon-button notification-dismiss"
          aria-label={closeLabel}
          onClick={(event) => {
            const card = event.currentTarget.closest<HTMLElement>('.notification-card')
            if (card) restoreNotificationFocus(card)
            onDismiss()
          }}
        >
          <X aria-hidden="true" size={16} />
        </button>
      ) : null}
    </div>
  )
}
