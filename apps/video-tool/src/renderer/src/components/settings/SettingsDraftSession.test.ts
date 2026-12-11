import { describe, expect, it, vi } from 'vitest'
import { SettingsDraftSession } from './SettingsDraftSession'

describe('ephemeral Settings draft ownership', () => {
  it('retains separate provider drafts across tab and provider changes', () => {
    const session = new SettingsDraftSession()
    const providerDrafts = session.cache('providers', () => new Map<string, string>())
    providerDrafts.set('provider-A', 'unsaved-url-A')
    session.setDirty('provider-A', true)
    session.cache('storage', () => ({ bucket: 'unsaved-bucket' }))
    expect(session.cache('providers', () => new Map())).toBe(providerDrafts)
    expect(session.hasChanges).toBe(true)
    session.setDirty('provider-A', false)
    expect(session.hasChanges).toBe(false)
  })
  it('drops all drafts on explicit close and ignores late callback writes', () => {
    const session = new SettingsDraftSession()
    const cache = session.cache('providers', () => new Map([['fixture', 'ephemeral-secret']]))
    const listener = vi.fn()
    session.subscribe(listener)
    session.setDirty('provider', true)
    session.dispose()
    session.put('late-secret', 'must-not-retain')
    session.setDirty('late', true)
    expect(cache.size).toBe(0)
    expect(session.hasChanges).toBe(false)
    expect(session.cache('late-secret', () => undefined)).toBeUndefined()
    expect(listener).toHaveBeenCalledTimes(1)
  })
  it('tracks pending writes separately from dirty input', () => {
    const session = new SettingsDraftSession()
    session.setBusy('provider', true)
    expect(session.hasChanges).toBe(false)
    expect(session.hasPendingSave).toBe(true)
    session.setBusy('provider', false)
    expect(session.hasPendingSave).toBe(false)
  })
})
