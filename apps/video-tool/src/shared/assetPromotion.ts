import type { AssetItem, AssetLibraryKind } from '@hoodmagic/video-core'

export const ASSET_PROMOTION_IPC_CHANNEL = 'video-tool:promote-generation-artifact'
export const ASSET_PROMOTION_SOURCE_IPC_CHANNEL = 'video-tool:resolve-generation-artifact-promotion-source'

export type PromotableArtifactMediaKind = 'image' | 'video' | 'audio'

export type PromoteGenerationArtifactRequest = Readonly<{
  workflowId: string
  runId: string
  nodeId: string
  artifactId: string
  mediaKind: PromotableArtifactMediaKind
  contentIdentity: string
  targetLibrary: AssetLibraryKind
  groupId?: number
  name: string
}>

export type ResolveGenerationArtifactPromotionSourceRequest = Readonly<{
  workflowId: string
  runId: string
  nodeId: string
  mediaKind: PromotableArtifactMediaKind
}>

export type GenerationArtifactPromotionSource = Readonly<
  Pick<
    PromoteGenerationArtifactRequest,
    'workflowId' | 'runId' | 'nodeId' | 'artifactId' | 'mediaKind' | 'contentIdentity'
  >
>

export type PromoteGenerationArtifactResult = Readonly<{
  workflowId: string
  runId: string
  nodeId: string
  artifactId: string
  mediaKind: PromotableArtifactMediaKind
  contentIdentity: string
  targetLibrary: AssetLibraryKind
  status: 'ready'
  asset?: AssetItem
  remoteAssetId?: string
}>

export type AssetPromotionIpcApi = Readonly<{
  promoteGenerationArtifact(request: PromoteGenerationArtifactRequest): Promise<PromoteGenerationArtifactResult>
  resolveGenerationArtifactPromotionSource(
    request: ResolveGenerationArtifactPromotionSourceRequest,
  ): Promise<GenerationArtifactPromotionSource>
}>
