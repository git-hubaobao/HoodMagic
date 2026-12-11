import { afterEach, describe, expect, it, vi } from 'vitest'
import { OwnedNotificationChannels } from '../../app/NotificationOwnership'
import { SETTINGS_NOTIFICATION_TIMEOUT_MS, SettingsNotificationScope } from './useSettingsNotifications'

describe('Settings failure-only notification ownership', () => {
  afterEach(() => vi.useRealTimers())

  it('suppresses successes for every settings owner without suppressing other feature successes', () => {
    vi.useFakeTimers()
    const channels = new OwnedNotificationChannels()
    const scope = new SettingsNotificationScope()
    for (const page of ['general', 'providers', 'models', 'storage', 'network', 'diagnostics', 'tasks', 'nested']) {
      const callbacks = scope.bind(channels.bind({ kind: 'modal', instanceId: page }))
      callbacks.showToast(`Saved ${page}`)
      callbacks.showError(`Failed ${page}`, `failure-${page}`)
    }
    channels.bind({ kind: 'canvas', itemId: 'canvas', sessionId: 'visit' }).showToast('Canvas saved')
    channels.bind({ kind: 'app' }).showToast('Copied')
    expect(channels.getSnapshot().filter((notice) => !notice.error).map((notice) => notice.message))
      .toEqual(['Canvas saved', 'Copied'])
    expect(channels.getSnapshot().filter((notice) => notice.error)).toHaveLength(8)
    scope.dispose()
    channels.dispose()
  })

  it('keeps captured parent and nested failures with their original owners and retains errors on success', () => {
    const channels = new OwnedNotificationChannels()
    const scope = new SettingsNotificationScope()
    const parent = scope.bind(channels.bind({ kind: 'modal', instanceId: 'settings' }, 'parent-save'))
    const nested = scope.bind(channels.bind({ kind: 'modal', instanceId: 'nested-model' }, 'model-add'))
    nested.showError('Model rejected')
    parent.showError('Save rejected')
    parent.showToast('Saved')
    nested.showToast('Added')
    expect(channels.getSnapshot().map(({ source, operationId, message }) => ({ source, operationId, message })))
      .toEqual([
        { source: { kind: 'modal', instanceId: 'nested-model' }, operationId: 'model-add', message: 'Model rejected' },
        { source: { kind: 'modal', instanceId: 'settings' }, operationId: 'parent-save', message: 'Save rejected' },
      ])
    scope.dispose()
    channels.dispose()
  })

  it('rejects late feedback and dismissals after close while allowing a new settings session', () => {
    const channels = new OwnedNotificationChannels()
    const oldScope = new SettingsNotificationScope()
    const old = oldScope.bind(channels.bind({ kind: 'modal', instanceId: 'old-settings' }))
    old.showError('Original error')
    const dismissOld = old.captureErrorDismissal()
    oldScope.dispose()
    const currentScope = new SettingsNotificationScope()
    const current = currentScope.bind(channels.bind({ kind: 'modal', instanceId: 'new-settings' }))
    current.showError('New session error')
    old.showError('Late failure')
    old.showToast('Late success')
    dismissOld()
    expect(channels.getSnapshot().map((notice) => notice.message)).toEqual(['New session error'])
    currentScope.dispose()
    expect(channels.getSnapshot()).toEqual([])
    channels.dispose()
  })

  it('retains failures until actual display without dismissing newer feedback', () => {
    vi.useFakeTimers()
    const channels = new OwnedNotificationChannels()
    const scope = new SettingsNotificationScope()
    const settings = scope.bind(channels.bind({ kind: 'modal', instanceId: 'settings' }))
    channels.bind({ kind: 'app' }).showError('Keep the application failure')
    settings.showError('Save rejected')
    vi.advanceTimersByTime(SETTINGS_NOTIFICATION_TIMEOUT_MS - 1000)
    settings.showError('Save rejected')
    vi.advanceTimersByTime(1000)
    expect(channels.getSnapshot().map((notice) => notice.message)).toEqual(['Keep the application failure', 'Save rejected'])
    vi.advanceTimersByTime(SETTINGS_NOTIFICATION_TIMEOUT_MS - 1000)
    expect(channels.getSnapshot().map((notice) => notice.message)).toEqual(['Keep the application failure', 'Save rejected'])
    scope.dispose()
    channels.dispose()
  })

  it('clears captured nested feedback and timers when settings closes', () => {
    vi.useFakeTimers()
    const channels = new OwnedNotificationChannels()
    const scope = new SettingsNotificationScope()
    scope.bind(channels.bind({ kind: 'modal', instanceId: 'settings' })).showError('Parent failure')
    scope.bind(channels.bind({ kind: 'modal', instanceId: 'nested' })).showError('Nested failure')
    scope.dispose()
    expect(channels.getSnapshot()).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
    channels.dispose()
  })
})
