import { describe, expect, it } from 'vitest'
import { assertProviderOrderMembership, parseProviderOrderPreferences, projectProviderOrder } from './providerOrderPreferences'
import { applyUserPreferencesPatch } from './userPreferences'
import { createDefaultVideoToolData, sanitizeVideoToolSettings } from './videoToolDataDefaults'

const installations = [{ id: 'oa1', providerDefinitionId: 'openai-compatible', connectionKind: 'official' }, { id: 'oa2', providerDefinitionId: 'openai-compatible', connectionKind: 'official' }, { id: 'ark', providerDefinitionId: 'volcengine', connectionKind: 'official' }, { id: 'third-a', providerDefinitionId: 'openai-compatible', connectionKind: 'custom' }, { id: 'third-b', providerDefinitionId: 'third-party-compatible', connectionKind: 'custom' }] as const
const definitions = ['openai-compatible', 'volcengine']
const order = projectProviderOrder(undefined, definitions, installations)
describe('provider order preferences', () => {
  it('persists independent order and sequence without altering provider configuration or model defaults', () => {
    const initial = createDefaultVideoToolData()
    initial.settings.defaultTextModelId = 'chosen-model'
    const reordered = { ...order, officialDefinitionIds: [...definitions].reverse(), customInstallationIds: ['third-b', 'third-a'] }
    const next = applyUserPreferencesPatch(initial, { operationId: 'order:2', clientId: 'order', sequence: 2, patch: { providerOrderPreferences: reordered } })
    expect(sanitizeVideoToolSettings(JSON.parse(JSON.stringify(next.settings))).providerOrderPreferences).toEqual(reordered)
    expect(next.settings.defaultTextModelId).toBe('chosen-model')
    expect(next.providerConfigurationV5).toBe(initial.providerConfigurationV5)
    const stale = applyUserPreferencesPatch(next, { operationId: 'order:1', clientId: 'order', sequence: 1, patch: { providerOrderPreferences: order } })
    expect(stale.settings.providerOrderPreferences).toEqual(reordered)
  })
  it('filters deleted IDs and appends new installations within their original group', () => {
    const next = projectProviderOrder({ ...order, customInstallationIds: ['third-b', 'third-a'] }, definitions, [...installations.filter(item => item.id !== 'third-a'), { id: 'third-c', providerDefinitionId: 'volcengine', connectionKind: 'custom' }])
    expect(next.customInstallationIds).toEqual(['third-b', 'third-c'])
    expect(next.officialInstallationIds['openai-compatible']).toEqual(['oa1', 'oa2'])
  })
  it.each([
    { ...order, customInstallationIds: ['oa1'] },
    { ...order, officialInstallationIds: { volcengine: ['oa1'] } },
    { ...order, officialInstallationIds: { 'openai-compatible': ['third-a'] } },
    { ...order, customInstallationIds: ['unknown'] },
    { ...order, officialDefinitionIds: ['third-party-compatible'] },
  ])('rejects unknown identities and every cross-group move at the Main contract %j', invalid => {
    expect(() => assertProviderOrderMembership(parseProviderOrderPreferences(invalid), definitions, installations)).toThrow()
  })
  it('rejects duplicate identities and malformed persisted preference values', () => {
    expect(() => parseProviderOrderPreferences({ ...order, customInstallationIds: ['third-a', 'third-a'] })).toThrow()
    expect(() => parseProviderOrderPreferences({ ...order, customInstallationIds: ['oa1'] })).toThrow()
    expect(sanitizeVideoToolSettings({ providerOrderPreferences: { arbitrary: true } }).providerOrderPreferences).toBeUndefined()
  })
})
