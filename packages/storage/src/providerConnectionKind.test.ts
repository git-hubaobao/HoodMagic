import { describe, expect, it } from 'vitest'
import { assertV5Catalog } from './providerConfigurationV5Validation'

describe('persisted connection kind', () => {
  it('retains explicit official/custom classification across JSON persistence without rewriting legacy entries', () => {
    const catalog = {
      version: 5,
      providerProfiles: [
        {
          id: 'official',
          providerDefinitionId: 'openai-compatible',
          name: 'Official',
          enabled: true,
          connectionKind: 'official',
        },
        {
          id: 'custom',
          providerDefinitionId: 'openai-compatible',
          name: 'Relay',
          enabled: true,
          connectionKind: 'custom',
        },
        { id: 'legacy', providerDefinitionId: 'minimax', name: 'Legacy', enabled: true },
      ],
      providerConnections: [],
      mediaModelConfigs: [],
      retiredModelBindings: [],
      defaults: {},
    }
    const reopened = JSON.parse(JSON.stringify(catalog))
    assertV5Catalog(reopened)
    expect(reopened).toEqual(catalog)
    expect(() =>
      assertV5Catalog({ ...catalog, providerProfiles: [{ ...catalog.providerProfiles[0], connectionKind: 'guess' }] }),
    ).toThrow()
  })
})
