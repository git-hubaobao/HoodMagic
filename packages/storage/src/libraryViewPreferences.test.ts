import { describe, expect, it } from 'vitest'
import { parseLibraryViewPreferences, sanitizeLibraryViewPreferences } from './libraryViewPreferences'
import { applyUserPreferencesPatch, sanitizeUserPreferenceMutationState } from './userPreferences'
import { createDefaultVideoToolData, sanitizeVideoToolSettings } from './videoToolDataDefaults'

const preferences = { version: 1 as const, activeTab: 'portrait' as const, filters: { local: { category: 'text' as const, search: 'notes' }, portrait: { category: 'image' as const, search: 'portrait-65', folderId: 'folder-1' } } }
describe('Main library view preference persistence', () => {
  it('retains isolated filters through settings sanitization and bounded preference receipts', () => {
    const first = applyUserPreferencesPatch(createDefaultVideoToolData(), { clientId: 'library', operationId: 'library:1', sequence: 1, patch: { libraryViewPreferences: preferences } })
    expect(sanitizeVideoToolSettings(first.settings).libraryViewPreferences).toEqual(preferences)
    expect(sanitizeUserPreferenceMutationState(first.userPreferenceMutationState)).toEqual(first.userPreferenceMutationState)
    const newer = applyUserPreferencesPatch(first, { clientId: 'library', operationId: 'library:3', sequence: 3, patch: { libraryViewPreferences: { ...preferences, activeTab: 'local' } } })
    const old = applyUserPreferencesPatch(newer, { clientId: 'library', operationId: 'library:2', sequence: 2, patch: { libraryViewPreferences: preferences } })
    expect(old.settings.libraryViewPreferences?.activeTab).toBe('local')
  })
  it('rejects executable state, cursors, foreign pointers and unbounded input without rejecting old settings', () => {
    for (const filter of [{ category: 'image', search: '', cursor: 'opaque' }, { category: 'portrait', search: '' }, { category: 'image', search: 'a'.repeat(501) }, { category: 'image', search: '', folderId: 'C:/private' }, { category: 'image', search: '', connectionId: 'foreign' }]) {
      expect(() => parseLibraryViewPreferences({ ...preferences, filters: { portrait: filter } })).toThrow()
    }
    expect(sanitizeLibraryViewPreferences({ ...preferences, token: 'secret' })).toBeUndefined()
    expect(sanitizeVideoToolSettings({ libraryViewPreferences: { malicious: true } }).libraryViewPreferences).toBeUndefined()
    expect(sanitizeVideoToolSettings({}).libraryViewPreferences).toBeUndefined()
  })
  it('preserves old theme operation fingerprint identity after adding a preference field', () => {
    const request = { clientId: 'theme', operationId: 'theme:1', sequence: 1, patch: { appearanceTheme: 'light' as const } }
    const data = applyUserPreferencesPatch(createDefaultVideoToolData(), request)
    expect(data.userPreferenceMutationState?.receipts[0]?.fingerprint).toBe(JSON.stringify(['theme', 1, [['appearanceTheme', 'light'], ['interfaceLanguage', null]]]))
    expect(applyUserPreferencesPatch(data, request)).toBe(data)
  })
})
