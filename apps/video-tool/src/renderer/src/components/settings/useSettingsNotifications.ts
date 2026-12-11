import { useLayoutEffect, useMemo } from 'react'
import type { NotificationCallbacks } from '../../app/NotificationOwnership'

export const ignoreSettingsSuccess = (): void => undefined
export const SETTINGS_NOTIFICATION_TIMEOUT_MS = 3000

/** Settings feedback is failure-only, including captured nested-modal owners.
 * Each session keeps its original callbacks; closed sessions cannot report into
 * a later Settings visit or dismiss a later visit's failure. */
export class SettingsNotificationScope {
  private active = true
  private readonly cleanups = new Set<() => void>()

  activate(): void { this.active = true }
  dispose(): void {
    this.active = false
    for (const cleanup of this.cleanups) cleanup()
    this.cleanups.clear()
  }

  bind(owner: NotificationCallbacks): NotificationCallbacks {
    return {
      showToast: ignoreSettingsSuccess,
      showError: (message, eventId) => {
        if (!this.active) return
        owner.showError(message, eventId)
        // Capture this exact notice: an older timer must never dismiss a newer
        // failure from the same owner, even when the message text is identical.
        const dismiss = owner.captureErrorDismissal([message])
        const cleanup = () => {
          dismiss()
          this.cleanups.delete(cleanup)
        }
        this.cleanups.add(cleanup)
      },
      captureErrorDismissal: (messages) => {
        const dismiss = owner.captureErrorDismissal(messages)
        return () => { if (this.active) dismiss() }
      },
    }
  }
}

export function useSettingsNotifications(
  owner: NotificationCallbacks,
  captureOperation?: () => NotificationCallbacks,
  enabled = true,
) {
  // A close/reopen transition creates a new scope even if the owner is reused.
  // biome-ignore lint/correctness/useExhaustiveDependencies: enabled defines the Settings session lifetime.
  const scope = useMemo(() => new SettingsNotificationScope(), [owner, enabled])
  useLayoutEffect(() => {
    if (enabled) scope.activate()
    else scope.dispose()
    return () => scope.dispose()
  }, [enabled, scope])
  return useMemo(() => ({
    ...scope.bind(owner),
    captureNotificationOperation: () => scope.bind(captureOperation?.() ?? owner),
  }), [scope, owner, captureOperation])
}
