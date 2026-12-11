import type { ArkAssetMediaKind } from '../../shared/ipc/arkAssetDrafts'
import { arkDraftText, arkDraftUri } from './ArkAssetDraftRequest'

export type ArkAssetLookupMetadata = Readonly<{
  assetId: string
  groupId: string
  projectName: string
  mediaKind: ArkAssetMediaKind
  processingStatus: 'Active' | 'Processing' | 'Failed'
  /** Parsing a response is not proof that it came from an authenticated management request. */
  evidence: 'metadata_only'
  inferenceAccountBinding: 'unproven'
  portraitAuthorization: 'unproven'
  mediaFacts: 'unknown'
  executionEligible: false
}>
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

/**
 * Contract decoder only, not a receipt issuer. GetAsset uses a distinct AK/SK
 * management account and contains neither inference-account proof, portrait
 * permission/expiry nor dimensions/duration. A real authenticated transport and
 * separate trustworthy evidence would still be required before any consumption.
 * Source: https://docs.volcengine.com/docs/ark/get-asset-api?lang=zh
 */
export const normalizeArkAssetLookupMetadata = (
  value: unknown,
  expected: Readonly<{ assetId: string; projectName: string }>,
): ArkAssetLookupMetadata => {
  const assetId = arkDraftUri('asset://' + expected.assetId).slice(8)
  const projectName = arkDraftText(expected.projectName)
  if (!record(value) || !record(value.Result) || !record(value.ResponseMetadata))
    throw new Error('ark_asset_lookup_metadata_invalid')
  const result = value.Result, metadata = value.ResponseMetadata
  if (metadata.Error || metadata.Action !== 'GetAsset' || metadata.Version !== '2024-01-01' ||
      metadata.Service !== 'ark' || metadata.Region !== 'cn-beijing' ||
      typeof metadata.RequestId !== 'string' || !metadata.RequestId.trim() ||
      result.Id !== assetId || result.ProjectName !== projectName ||
      !['Image', 'Video', 'Audio'].includes(String(result.AssetType)) ||
      !['Active', 'Processing', 'Failed'].includes(String(result.Status)))
    throw new Error('ark_asset_lookup_metadata_invalid')
  return Object.freeze({
    assetId, groupId: arkDraftText(result.GroupId), projectName,
    mediaKind: String(result.AssetType).toLowerCase() as ArkAssetMediaKind,
    processingStatus: result.Status as ArkAssetLookupMetadata['processingStatus'],
    evidence: 'metadata_only', inferenceAccountBinding: 'unproven',
    portraitAuthorization: 'unproven', mediaFacts: 'unknown', executionEligible: false,
  })
}
