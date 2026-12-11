import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { activeModalRoot, modalNotificationId } from '../hooks/modalBackground'
import { appNotificationSource, type NotificationSource, OwnedNotificationChannels } from './NotificationOwnership'

export function useAppNotifications() {
  const channels = useMemo(() => new OwnedNotificationChannels(), [])
  const notifications = useSyncExternalStore(channels.subscribe, channels.getSnapshot, channels.getSnapshot)
  const app = useMemo(() => channels.bind(appNotificationSource), [channels])
  useEffect(() => () => channels.dispose(), [channels])
  const bindNotifications = useCallback((source: NotificationSource) => channels.bind(source), [channels])
  /** Call at operation initiation, before await. A later opened modal is unrelated. */
  const captureNotificationOperation = useCallback(
    (fallback: NotificationSource = appNotificationSource) => {
      const root = typeof document === 'undefined' ? null : activeModalRoot(document)
      const source: NotificationSource = root ? { kind: 'modal', instanceId: modalNotificationId(root) } : fallback
      return channels.bind(source, crypto.randomUUID())
    },
    [channels],
  )
  const dismissNotification = useCallback(
    (notification: (typeof notifications)[number]) => channels.dismiss(notification),
    [channels],
  )
  const errorNotice = notifications.find((notice) => notice.error && notice.source.kind === 'app')
  const toastNotice = notifications.find((notice) => !notice.error && notice.source.kind === 'app')
  const dismissError = useCallback(() => {
    if (errorNotice) channels.dismiss(errorNotice)
  }, [channels, errorNotice])
  const dismissToast = useCallback(() => {
    if (toastNotice) channels.dismiss(toastNotice)
  }, [channels, toastNotice])
  return {
    toast: toastNotice?.message ?? '',
    error: errorNotice?.message ?? '',
    showToast: app.showToast,
    showError: app.showError,
    dismissError,
    dismissToast,
    notifications,
    bindNotifications,
    captureNotificationOperation,
    dismissNotification,
  }
}
