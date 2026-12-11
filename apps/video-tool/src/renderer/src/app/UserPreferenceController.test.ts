import { describe, expect, it } from 'vitest'
import type { PatchUserPreferencesRequest, UserPreferenceReceipt, UserPreferences } from '@hoodmagic/storage'
import { UserPreferenceController } from './UserPreferenceController'

function harness() {
  let current: UserPreferences = { appearanceTheme: 'dark', interfaceLanguage: 'zh' }
  const pending: { request: PatchUserPreferencesRequest; resolve(receipt: UserPreferenceReceipt): void; reject(reason: Error): void }[] = []
  const controller = new UserPreferenceController({
    clientId: 'fixture', read: () => current, update: (patch) => { current = { ...current, ...patch } },
    send: (request) => new Promise<UserPreferenceReceipt>((resolve, reject) => pending.push({ request, resolve, reject })),
  })
  return { controller, get current() { return current }, pending, accept(index: number, revision: number, preferences: UserPreferences) {
    const operation = pending[index]!
    operation.resolve({ operationId: operation.request.operationId, revision, preferences })
  } }
}

describe('latest preference field intent', () => {
  it('merges reversed theme/language replies instead of replacing a settings snapshot', async () => {
    const h = harness()
    const theme = h.controller.patch({ appearanceTheme: 'light' })
    const language = h.controller.patch({ interfaceLanguage: 'en' })
    expect(h.current).toEqual({ appearanceTheme: 'light', interfaceLanguage: 'en' })
    h.accept(1, 2, { appearanceTheme: 'light', interfaceLanguage: 'en' })
    await language
    h.accept(0, 1, { appearanceTheme: 'light', interfaceLanguage: 'zh' })
    await theme
    expect(h.current).toEqual({ appearanceTheme: 'light', interfaceLanguage: 'en' })
  })

  it('ignores an older same-field reply after the newer reply succeeds', async () => {
    const h = harness()
    const first = h.controller.patch({ appearanceTheme: 'light' })
    const second = h.controller.patch({ appearanceTheme: 'dark' })
    h.accept(1, 2, { appearanceTheme: 'dark', interfaceLanguage: 'zh' })
    await second
    h.accept(0, 1, { appearanceTheme: 'light', interfaceLanguage: 'zh' })
    await first
    expect(h.current.appearanceTheme).toBe('dark')
    expect(h.controller.pendingPatch()).toEqual({})
  })

  it('retains a failed latest intent across a delayed earlier success and retries only that field', async () => {
    const h = harness()
    const first = h.controller.patch({ appearanceTheme: 'light' })
    const second = h.controller.patch({ appearanceTheme: 'dark' })
    h.pending[1]!.reject(new Error('not saved'))
    await expect(second).rejects.toThrow('not saved')
    h.accept(0, 1, { appearanceTheme: 'light', interfaceLanguage: 'zh' })
    await first
    expect(h.current.appearanceTheme).toBe('dark')
    expect(h.controller.pendingPatch()).toEqual({ appearanceTheme: 'dark' })
    expect(h.controller.failedPatch()).toEqual({ appearanceTheme: 'dark' })
    const retry = h.controller.retryFailed()
    expect(h.pending[2]!.request.patch).toEqual({ appearanceTheme: 'dark' })
    h.accept(2, 2, { appearanceTheme: 'dark', interfaceLanguage: 'zh' })
    await retry
    expect(h.controller.failedPatch()).toEqual({})
    expect(h.controller.pendingPatch()).toEqual({})
  })

  it('does not roll back a newer pending value when an older save fails', async () => {
    const h = harness()
    const first = h.controller.patch({ interfaceLanguage: 'en' })
    const second = h.controller.patch({ interfaceLanguage: 'zh' })
    h.pending[0]!.reject(new Error('old failure'))
    await expect(first).rejects.toThrow('old failure')
    expect(h.current.interfaceLanguage).toBe('zh')
    h.accept(1, 1, { appearanceTheme: 'dark', interfaceLanguage: 'zh' })
    await second
    expect(h.current.interfaceLanguage).toBe('zh')
  })
})
