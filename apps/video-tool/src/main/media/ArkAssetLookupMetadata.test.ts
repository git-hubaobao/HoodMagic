import { describe, expect, it } from 'vitest'
import { normalizeArkAssetLookupMetadata } from './ArkAssetLookupMetadata'
const expected = { assetId: 'asset-synthetic', projectName: 'default' }
const response = (patch: Record<string, unknown> = {}) => ({
  ResponseMetadata: { RequestId: 'synthetic-request', Action: 'GetAsset', Version: '2024-01-01', Service: 'ark', Region: 'cn-beijing' },
  Result: { Id: expected.assetId, GroupId: 'group-synthetic', ProjectName: 'default', AssetType: 'Image', Status: 'Active', ...patch },
})
describe('official Ark lookup metadata is not an authorization receipt', () => {
  it.each(['Image', 'Video', 'Audio'])('decodes %s and Active without promoting it to execution', AssetType => {
    expect(normalizeArkAssetLookupMetadata(response({ AssetType }), expected)).toMatchObject({
      mediaKind: AssetType.toLowerCase(), processingStatus: 'Active', evidence: 'metadata_only',
      inferenceAccountBinding: 'unproven', portraitAuthorization: 'unproven', mediaFacts: 'unknown', executionEligible: false,
    })
  })
  it.each(['Processing', 'Failed'])('retains HTTP-200 %s as non-ready metadata', Status => {
    expect(normalizeArkAssetLookupMetadata(response({ Status }), expected)).toMatchObject({ processingStatus: Status, executionEligible: false })
  })
  it('never treats pasted ownership, consent, dimensions or signed-receipt claims as proof', () => {
    const value = normalizeArkAssetLookupMetadata(response({
      AccountId: 'claimed-account', Consent: true, AgreementAccepted: true, Width: 1920, Duration: 5,
      verified: true, executionEligible: true, Receipt: { signature: 'fabricated' },
    }), expected)
    expect(value).toMatchObject({ inferenceAccountBinding: 'unproven', portraitAuthorization: 'unproven', mediaFacts: 'unknown', executionEligible: false })
    expect(JSON.stringify(value)).not.toContain('claimed-account')
    expect(JSON.stringify(value)).not.toContain('fabricated')
  })
  it.each([
    { Id: 'asset-other' }, { ProjectName: 'other' }, { GroupId: '' },
    { Status: 'Expired' }, { AssetType: 'Face' },
  ])('rejects mismatched or invalid result %#', patch => {
    expect(() => normalizeArkAssetLookupMetadata(response(patch), expected)).toThrow()
  })
  it.each([
    { Action: 'ListAssets' }, { Version: '2025-01-01' }, { Region: 'other' },
    { Service: 'moyu' }, { Error: { Code: 'AccessDenied' } }, { RequestId: '' },
  ])('rejects wrong management response context %#', patch => {
    const input = response()
    Object.assign(input.ResponseMetadata, patch)
    expect(() => normalizeArkAssetLookupMetadata(input, expected)).toThrow()
  })
})
