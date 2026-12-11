import { afterEach, describe, expect, it, vi } from 'vitest'
import { LatestNotificationChannel } from './LatestNotificationChannel'

describe('notification timer ownership', () => {
  afterEach(() => vi.useRealTimers())

  it('does not reopen a dismissed event, but accepts a new failure with the same text', () => {
    const publish = vi.fn()
    const channel = new LatestNotificationChannel(publish)
    channel.show('Save failed', 0, 'save-1')
    channel.dismiss()
    channel.show('Save failed', 0, 'save-1')
    expect(publish).toHaveBeenLastCalledWith('')
    channel.show('Save failed', 0, 'save-2')
    expect(publish).toHaveBeenLastCalledWith('Save failed')
    expect(publish).toHaveBeenCalledTimes(3)
  })

  it('does not let the previous timer erase a newer notification', () => {
    vi.useFakeTimers()
    const publish = vi.fn()
    const channel = new LatestNotificationChannel(publish)
    channel.show('old', 2600)
    vi.advanceTimersByTime(2500)
    channel.show('new', 2600)
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(100)
    expect(publish).toHaveBeenLastCalledWith('new')
    vi.advanceTimersByTime(2500)
    expect(publish).toHaveBeenLastCalledWith('')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps an actionable error until dismissal', () => {
    vi.useFakeTimers()
    const publish = vi.fn()
    const channel = new LatestNotificationChannel(publish)
    channel.show('Save failed; retry or retain the recovery copy')
    vi.advanceTimersByTime(60_000)
    expect(publish).toHaveBeenCalledTimes(1)
    channel.dismiss()
    expect(publish).toHaveBeenLastCalledWith('')
  })

  it('cancels owned timers without publishing state after disposal', () => {
    vi.useFakeTimers()
    const publish = vi.fn()
    const channel = new LatestNotificationChannel(publish)
    channel.show('pending', 2600)
    channel.dispose()
    vi.runAllTimers()
    expect(publish).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})
