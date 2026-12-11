/** Local notes only. This contract cannot express a provider receipt or executable input. */
export const ARK_ASSET_DRAFT_CHANNEL = 'ark-asset-drafts:operation'
export type ArkAssetMediaKind = 'image' | 'video' | 'audio'
export type ArkAssetDraftDto = Readonly<{
  draftId: string
  label: string
  assetUri: string
  mediaKind: ArkAssetMediaKind
  status: 'unverified' | 'stale'
  reason: 'official_verifier_unavailable' | 'account_changed' | 'imported'
  executionEligible: false
}>
export type ArkAssetDraftSnapshot = Readonly<{
  models: readonly Readonly<{ id: string; label: string }>[]
  drafts: readonly ArkAssetDraftDto[]
  selectedDraftId: string | null
}>
export type ArkAssetDraftRequest =
  | Readonly<{ operation: 'availableModels' }>
  | Readonly<{ operation: 'list'; modelConfigId: string }>
  | Readonly<{ operation: 'addLocal'; modelConfigId: string; label: string; assetUri: string; mediaKind: ArkAssetMediaKind }>
  | Readonly<{ operation: 'selectLocal'; modelConfigId: string; draftId: string | null }>
  | Readonly<{ operation: 'removeLocal'; modelConfigId: string; draftId: string }>
export type ArkAssetDraftApi = Readonly<{
  arkAssetDraftOperation(request: ArkAssetDraftRequest): Promise<ArkAssetDraftSnapshot>
}>
