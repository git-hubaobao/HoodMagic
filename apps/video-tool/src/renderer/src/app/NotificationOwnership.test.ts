import { afterEach, describe, expect, it, vi } from 'vitest'
import { type NotificationSource, OwnedNotificationChannels } from './NotificationOwnership'

const canvas = (itemId: string, sessionId = 'visit-1'): NotificationSource => ({ kind: 'canvas', itemId, sessionId })
const noticeAt = (store: OwnedNotificationChannels, index = 0) => {
  const value = store.getSnapshot()[index]
  if (!value) throw new Error(`Expected notification at index ${index}`)
  return value
}

describe('notification ownership', () => {
  afterEach(() => vi.useRealTimers())

  it('retains separate canvas and modal failures and only dismisses the selected notice', () => {
    const store = new OwnedNotificationChannels()
    store.bind(canvas('A')).showError('Canvas failed', 'event-1')
    store.bind({ kind: 'modal', instanceId: 'create-1' }, 'create-op').showError('Create failed', 'event-1')
    const notices = store.getSnapshot()
    expect(notices).toHaveLength(2)
    expect(notices[1]).toMatchObject({ operationId: 'create-op', source: { kind: 'modal', instanceId: 'create-1' } })
    store.dismiss(noticeAt(store, 1))
    expect(store.getSnapshot()).toEqual([notices[0]])
  })

  it('keeps a late failure bound to its initiating task and visit', () => {
    const store = new OwnedNotificationChannels()
    const old = store.bind(canvas('A'))
    const current = store.bind(canvas('B'))
    current.showError('B failed')
    old.showError('Late A failed')
    expect(store.getSnapshot().map((notice) => notice.source)).toEqual([canvas('B'), canvas('A')])
    store.bind(canvas('A', 'visit-2')).showError('New visit A failed')
    expect(store.getSnapshot()).toHaveLength(3)
  })

  it('does not let a successful reload dismiss a newer failure', () => {
    const store = new OwnedNotificationChannels()
    const callbacks = store.bind(canvas('A'))
    callbacks.showError('Original failure')
    const finishReload = callbacks.captureErrorDismissal()
    callbacks.showError('New failure during reload')
    finishReload()
    expect(store.getSnapshot().map((notice) => notice.message)).toEqual(['New failure during reload'])
    const nextReload = callbacks.captureErrorDismissal()
    nextReload()
    expect(store.getSnapshot()).toEqual([])
  })

  it('only resolves reloadable read errors and retains genuine missing-original or save failures', () => {
    const store = new OwnedNotificationChannels()
    const callbacks = store.bind(canvas('A'))
    for (const message of ['Original material is missing', 'Canvas save was rejected']) {
      callbacks.showError(message)
      callbacks.captureErrorDismissal(['Canvas read failed'])()
      expect(store.getSnapshot().map((notice) => notice.message)).toEqual([message])
    }
    callbacks.showError('Canvas read failed')
    callbacks.captureErrorDismissal(['Canvas read failed'])()
    expect(store.getSnapshot()).toEqual([])
  })

  it('deduplicates the same event per source while showing a real retry failure', () => {
    const store = new OwnedNotificationChannels()
    const a = store.bind(canvas('A'))
    a.showError('Save failed', 'save-1')
    store.dismiss(noticeAt(store))
    a.showError('Save failed', 'save-1')
    expect(store.getSnapshot()).toHaveLength(0)
    a.showError('Save failed', 'save-2')
    store.bind(canvas('B')).showError('Save failed', 'save-2')
    expect(store.getSnapshot()).toHaveLength(2)
  })

  it('retains hidden notices until actual display and keeps stale dismissals local to their notice id', () => {
    vi.useFakeTimers()
    const store = new OwnedNotificationChannels()
    const a = store.bind(canvas('A'))
    const b = store.bind(canvas('B'))
    a.showToast('A saved')
    const stale = noticeAt(store)
    vi.advanceTimersByTime(2500)
    a.showToast('A saved again')
    b.showError('B failed')
    store.dismiss(stale)
    vi.advanceTimersByTime(100)
    expect(store.getSnapshot().map((notice) => notice.message)).toEqual(['A saved again', 'B failed'])
    vi.advanceTimersByTime(2500)
    expect(store.getSnapshot().map((notice) => notice.message)).toEqual(['A saved again', 'B failed'])
  })
})
