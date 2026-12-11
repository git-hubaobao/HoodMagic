import { describe, it, expect } from 'vitest'
import { thirdPartyModelPresets } from './thirdPartyProviderContract'
import { legacyThirdPartyModelPresets } from './thirdPartyLegacyModelPresets'

describe('frozen legacy third-party contracts', () => {
  it('does not inherit added or modified official capabilities', () => {
    const unexpected = { ...legacyThirdPartyModelPresets[0]!, upstreamModel: 'new-official-model', capabilityValues: { supportsVideoInput: true } }
    expect(thirdPartyModelPresets([unexpected])).toEqual(legacyThirdPartyModelPresets)
    expect(thirdPartyModelPresets([])).toEqual(legacyThirdPartyModelPresets)
  })
  it('returns detached values without widening other connections', () => {
    const values = thirdPartyModelPresets()
    ;(values[0]!.capabilityValues as Record<string, unknown>).injected = true
    expect(thirdPartyModelPresets()[0]!.capabilityValues).not.toHaveProperty('injected')
  })
})
