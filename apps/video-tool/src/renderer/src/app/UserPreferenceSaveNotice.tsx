import type { UserPreferencePatch } from '@hoodmagic/storage'
import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { NOTIFICATION_TIMEOUT_MS } from './NotificationHost'
import { restoreNotificationFocus } from './NotificationLayout'
import { userPreferenceFailureFingerprint } from './UserPreferenceController'

export function UserPreferenceSaveNotice({
  failed,
  retrying,
  language,
  onRetry,
  dismissedFingerprint,
  onDismiss,
}: Readonly<{
  failed: UserPreferencePatch
  retrying: boolean
  language: 'zh' | 'en'
  onRetry(): Promise<void>
  dismissedFingerprint?: string | undefined
  onDismiss?: (fingerprint: string) => void
}>) {
  const [dismissed, setDismissed] = useState<string>()
  const fingerprint = userPreferenceFailureFingerprint(failed)
  const dismissRef = useRef(onDismiss)
  dismissRef.current = onDismiss
  useEffect(() => {
    if (fingerprint === '[]' || retrying) return
    const timer = setTimeout(() => {
      setDismissed(fingerprint)
      dismissRef.current?.(fingerprint)
    }, NOTIFICATION_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [fingerprint, retrying])
  useEffect(() => {
    if (retrying || fingerprint === '[]') setDismissed(undefined)
  }, [retrying, fingerprint])
  const keys = Object.keys(failed)
  if (!keys.length || (onDismiss ? dismissedFingerprint : dismissed) === fingerprint) return null
  const zh = language === 'zh'
  return (
    <aside className="toast error-toast notification-card" data-notification-kind="error" role="alert">
      <span>
        {zh ? '设置未保存，已保留当前选择：' : 'Unsaved settings; your choices are preserved: '}
        {keys
          .map((key) => (key === 'appearanceTheme' ? (zh ? '主题' : 'Theme') : zh ? '语言' : 'Language'))
          .join(zh ? '、' : ', ')}
      </span>
      <span className="notification-card__actions">
        <button className="secondary-button" type="button" disabled={retrying} onClick={() => void onRetry()}>
          {zh ? '重试保存' : 'Retry saving'}
        </button>
        <button
          className="icon-button notification-dismiss"
          type="button"
          aria-label={zh ? '关闭' : 'Close'}
          onClick={(event) => {
            const card = event.currentTarget.closest<HTMLElement>('.notification-card')
            if (card) restoreNotificationFocus(card)
            if (onDismiss) onDismiss(fingerprint)
            else setDismissed(fingerprint)
          }}
        >
          <X aria-hidden="true" size={16} />
        </button>
      </span>
    </aside>
  )
}
