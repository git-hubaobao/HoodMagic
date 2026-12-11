import { describe, expect, it } from 'vitest'
import { createDefaultVideoToolData } from './videoToolDataDefaults'
import { sanitizeVideoToolData } from './videoToolData'
import { applyUserPreferencesPatch, parsePatchUserPreferencesRequest, userPreferenceReceipt, type UserPreferencePatch } from './userPreferences'

const request = (sequence: number, patch: UserPreferencePatch) => ({ operationId: `client:${sequence}`, clientId: 'client', sequence, patch })

describe('atomic preference patches', () => {
  it('merges disjoint fields against the latest data without overwriting unrelated settings', () => {
    const initial = createDefaultVideoToolData()
    initial.settings.downloadDirectory = 'C:/output/chosen'
    initial.settings.objectStorage.bucket = 'unchanged-bucket'
    const theme = applyUserPreferencesPatch(initial, request(1, { appearanceTheme: 'light' }))
    const both = applyUserPreferencesPatch(theme, request(2, { interfaceLanguage: 'en' }))
    expect(both.settings).toEqual({ ...initial.settings, appearanceTheme: 'light', interfaceLanguage: 'en' })
    expect(initial.settings.appearanceTheme).toBe('dark')
    expect(userPreferenceReceipt(both, 'client:2')).toEqual({ operationId: 'client:2', revision: 2, preferences: { appearanceTheme: 'light', interfaceLanguage: 'en' } })
  })

  it('keeps the newest intent for each field even when requests arrive out of order', () => {
    const initial = createDefaultVideoToolData()
    const laterTheme = applyUserPreferencesPatch(initial, request(3, { appearanceTheme: 'light' }))
    const olderLanguage = applyUserPreferencesPatch(laterTheme, request(1, { interfaceLanguage: 'en' }))
    const olderTheme = applyUserPreferencesPatch(olderLanguage, request(2, { appearanceTheme: 'dark' }))
    expect(olderTheme.settings).toMatchObject({ appearanceTheme: 'light', interfaceLanguage: 'en' })
  })

  it('deduplicates the operation and rejects the same identity with a different patch', () => {
    const operation = request(1, { appearanceTheme: 'light' })
    const changed = applyUserPreferencesPatch(createDefaultVideoToolData(), operation)
    expect(applyUserPreferencesPatch(changed, operation)).toBe(changed)
    expect(() => applyUserPreferencesPatch(changed, { ...operation, patch: { appearanceTheme: 'dark' } })).toThrow('reused')
  })

  it('retains intent revisions and receipts through actual data sanitization', () => {
    const operation = request(1, { interfaceLanguage: 'en' })
    const changed = applyUserPreferencesPatch(createDefaultVideoToolData(), operation)
    const reopened = sanitizeVideoToolData(JSON.parse(JSON.stringify(changed)))
    expect(reopened.userPreferenceMutationState).toEqual(changed.userPreferenceMutationState)
    expect(applyUserPreferencesPatch(reopened, operation)).toBe(reopened)
  })

  it.each([{ objectStorage: {} }, { downloadDirectory: 'C:/unsafe' }, { appearanceTheme: 'automatic' }, { interfaceLanguage: '' }, {}])('rejects non-whitelisted or invalid input %j', (patch) => {
    expect(() => parsePatchUserPreferencesRequest({ ...request(1, {}), patch })).toThrow(TypeError)
  })
})
