import { describe, expect, it } from 'vitest'
import { parseDesktopPreferences } from './desktopPreferences'
import { createDefaultVideoToolData } from './videoToolDataDefaults'
import { sanitizeVideoToolData } from './videoToolData'
import { applyUserPreferencesPatch, parsePatchUserPreferencesRequest, userPreferenceReceipt, type UserPreferencePatch } from './userPreferences'

const request = (sequence: number, patch: UserPreferencePatch) => ({ operationId: `client:${sequence}`, clientId: 'client', sequence, patch })

describe('atomic preference patches', () => {
  it('restores the agent send shortcut across restarts and rejects unsafe or conflicting bindings', () => {
    expect(parseDesktopPreferences({}).agentSendKey).toBe('EnterOrCtrlEnter')
    for (const agentSendKey of ['Enter','Ctrl+Enter','Ctrl+Shift+Enter','Alt+G','Ctrl+Alt+2']) {
      const desktopPreferences = parseDesktopPreferences({agentSendKey})
      const changed = applyUserPreferencesPatch(createDefaultVideoToolData(),request(1,{desktopPreferences}))
      expect(sanitizeVideoToolData(JSON.parse(JSON.stringify(changed))).settings.desktopPreferences?.agentSendKey).toBe(agentSendKey)
    }
    for (const agentSendKey of ['Ctrl+Shift+T','Ctrl+Shift+J','Shift+Enter','Ctrl+V','g','Enter+Enter']) {
      expect(()=>parseDesktopPreferences({agentSendKey})).toThrow(TypeError)
    }
  })
  it('preserves old send bindings and validates workspace shortcuts across reloads', () => {
    const legacy = parseDesktopPreferences({agentSendKey:'Ctrl+1',zoom:125})
    expect(legacy).toMatchObject({assistantKey:'None',agentSendKey:'Ctrl+1',zoom:125})
    const desktopPreferences = parseDesktopPreferences({...legacy,tasksKey:'None',modelsKey:'Alt+M',assetsKey:'Ctrl+Shift+3'})
    const saved = applyUserPreferencesPatch(createDefaultVideoToolData(), request(1,{desktopPreferences}))
    expect(sanitizeVideoToolData(JSON.parse(JSON.stringify(saved))).settings.desktopPreferences).toEqual(desktopPreferences)
    for (const canvasKey of ['Ctrl+1','Alt+M','Ctrl+C','Shift+Enter','Enter','A']) {
      expect(() => parseDesktopPreferences({...desktopPreferences,canvasKey})).toThrow(TypeError)
    }
  })
  it('upgrades old defaults and persists independent image and video selections', () => {
    const legacy = parseDesktopPreferences({ aspect: '9:16', resolution: 720 })
    expect(legacy).toMatchObject({ imageAspect: 'smart', imageResolution: '2k' })
    const desktopPreferences = parseDesktopPreferences({ ...legacy, imageAspect: '4:3', imageResolution: '4k' })
    const changed = applyUserPreferencesPatch(createDefaultVideoToolData(), request(1, { desktopPreferences }))
    const reopened = sanitizeVideoToolData(JSON.parse(JSON.stringify(changed)))
    expect(reopened.settings.desktopPreferences).toMatchObject({ aspect: '9:16', resolution: 720, imageAspect: '4:3', imageResolution: '4k' })
    expect(() => parseDesktopPreferences({ imageAspect: '0:1' })).toThrow(TypeError)
    expect(() => parseDesktopPreferences({ imageResolution: '32k' })).toThrow(TypeError)
  })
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
