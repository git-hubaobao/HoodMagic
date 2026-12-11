import { describe, expect, it } from 'vitest'
import { portablePortraitReferences } from './PortablePortraitReferences'
describe('portable portrait selections', () => {
  it('retains roles and source hints but strips Main proof and prevents same-machine reuse', () => {
    const original = { officialRegistrations: [{kind:'official_registration',registrationId:'registration-original',mediaKind:'image',role:'reference_image'}], officialAssetReferences:[{assetId:'private-asset',scope:{managementScope:'private-account'}}] }
    const exported = portablePortraitReferences(original)
    expect(exported.officialRegistrations[0]).toMatchObject({kind:'official_registration',mediaKind:'image',role:'reference_image'})
    expect(exported.officialRegistrations[0]!.registrationId).toMatch(/^unbound:[a-f0-9]{64}$/)
    expect(exported).not.toHaveProperty('officialAssetReferences')
    expect(JSON.stringify(exported)).not.toMatch(/registration-original|private-account|private-asset/)
    expect(portablePortraitReferences(exported)).toEqual(exported)
    expect(original.officialRegistrations[0]!.registrationId).toBe('registration-original')
  })
})
