import { generationArtifactOrigin, generationRunPurpose, type GenerationArtifact, type GenerationRun } from '@hoodmagic/generation-core'
import { type AssetItem, getAssetLibraryKind } from '@hoodmagic/video-core'

import { isCanonicalVideoContentIdentity } from './VideoGenerationContentIdentity'
import type {
  CanonicalVideoGenerationReference,
  ResolvedVideoGenerationReference,
  VideoGenerationReferenceResolver,
  VideoReferenceMediaKind,
} from './VideoGenerationReferences'
import { safeVideoGenerationTransportUrl, safeVideoInlineImageTransport, safeVideoInlineMediaTransport } from './VideoGenerationReferenceTransport'

type GenerationQueries = Readonly<{
  getRun(runId: string): Promise<GenerationRun | undefined>
  getArtifacts(runId: string): Promise<readonly GenerationArtifact[]>
}>

type PromoteLocalAsset = (
  input: Readonly<{
    asset: AssetItem
    expectedContentIdentity: string
    signal?: AbortSignal
  }>,
) => Promise<string | undefined>

type ResolvePublicAsset = (
  input: Readonly<{
    asset: AssetItem
    expectedContentIdentity: string
    signal?: AbortSignal
  }>,
) => Promise<string | undefined>

type PromoteGenerationArtifact = (
  input: Readonly<{
    workflowId: string
    runId: string
    nodeId: string
    artifactId: string
    mediaKind: VideoReferenceMediaKind
    contentIdentity: string
    signal?: AbortSignal
  }>,
) => Promise<string | undefined>

export type AuthoritativeVideoReferenceResolverOptions = Readonly<{
  queries: GenerationQueries
  resolveWorkbenchContent?(input: { workflowId: string; modelConfigId: string; reference: Extract<CanonicalVideoGenerationReference, {kind: 'workbench_content'}>; signal?: AbortSignal }): Promise<ResolvedVideoGenerationReference | undefined>
  resolveStoryboardCellContent?(input: { workflowId: string; runId: string; modelConfigId: string; reference: Extract<CanonicalVideoGenerationReference, {kind: 'storyboard_cell_content'}>; signal?: AbortSignal }): Promise<ResolvedVideoGenerationReference | undefined>
  readAsset(assetId: string): Promise<AssetItem | undefined>
  inlineGenerationArtifact?(input: Readonly<{artifact:GenerationArtifact; expectedContentIdentity:string; modelConfigId:string; signal?:AbortSignal}>):Promise<string|undefined>
  inlineLocalMedia?(input: Readonly<{ asset: AssetItem; expectedContentIdentity: string; modelConfigId: string; signal?: AbortSignal }>): Promise<string | undefined>
  inlineLocalImage?(input: Readonly<{ asset: AssetItem; expectedContentIdentity: string; modelConfigId: string; signal?: AbortSignal }>): Promise<string | undefined>
  promoteLocalAsset: PromoteLocalAsset
  resolvePublicAsset: ResolvePublicAsset
  promoteGenerationArtifact: PromoteGenerationArtifact
  resolveGenerationArtifactMediaFacts?(artifact: GenerationArtifact): Promise<import('../../../assets/VideoInputMediaFacts').VideoInputMediaFacts | undefined>
}>

const mediaAssetType = (mediaKind: VideoReferenceMediaKind): AssetItem['assetType'] =>
  mediaKind === 'image' ? 'Image' : mediaKind === 'video' ? 'Video' : 'Audio'

const expectedMimePrefix = (mediaKind: VideoReferenceMediaKind): string =>
  mediaKind === 'image' ? 'image/' : mediaKind === 'video' ? 'video/' : 'audio/'

const canonicalAssetIdentity = (asset: AssetItem): string | undefined =>
  typeof asset.contentHash === 'string' && /^[a-f0-9]{64}$/u.test(asset.contentHash)
    ? `sha256:${asset.contentHash}`
    : undefined

const artifactContentHash = (artifact: GenerationArtifact): string | undefined => {
  const contentHash = artifact.metadata.contentHash ?? artifact.metadata.sha256
  return typeof contentHash === 'string' && /^[a-f0-9]{64}$/u.test(contentHash) ? contentHash : undefined
}

const isExactAvailableArtifact = (
  run: GenerationRun | undefined,
  artifact: GenerationArtifact | undefined,
  workflowId: string,
  reference: Extract<CanonicalVideoGenerationReference, { kind: 'generation_artifact' }>,
): artifact is GenerationArtifact =>
  Boolean(
    run &&
      artifact &&
      run.id === reference.runId &&
      run.workflowId === workflowId &&
      run.nodeId === artifact.nodeId &&
      (reference.ownerNodeId === undefined || run.nodeId === reference.ownerNodeId) &&
      run.mediaKind === reference.mediaKind &&
      run.status === 'succeeded' &&
      run.artifactIds.includes(reference.artifactId) &&
      artifact.id === reference.artifactId &&
      artifact.runId === reference.runId &&
      artifact.workflowId === workflowId &&
      artifact.mediaKind === reference.mediaKind &&
      artifact.contentIdentity === reference.contentIdentity &&
      artifactContentHash(artifact) === reference.contentHash &&
      reference.contentIdentity === `sha256:${reference.contentHash}` &&
      generationArtifactOrigin(artifact) === reference.origin &&
      generationRunPurpose(run) === (reference.origin === 'transferred_generation' ? 'result_transfer' : 'generation') &&
      artifact.availability === 'available' &&
      artifact.locator.kind === 'controlled_local',
  )

const resolveUrl = (value: string | undefined): string | undefined =>
  value === undefined ? undefined : safeVideoGenerationTransportUrl(value)

const resolveAssetReference = async (
  options: AuthoritativeVideoReferenceResolverOptions,
  reference: Extract<CanonicalVideoGenerationReference, { kind: 'asset' }>,
  modelConfigId: string,
  signal?: AbortSignal,
): Promise<ResolvedVideoGenerationReference | undefined> => {
  if (
    signal?.aborted ||
    (reference.origin !== 'uploaded_asset' && reference.origin !== 'legacy_static_asset') ||
    !isCanonicalVideoContentIdentity(reference.contentIdentity) ||
    reference.contentIdentity !== `sha256:${reference.contentHash}`
  ) {
    return undefined
  }
  const asset = await options.readAsset(reference.assetId)
  const local = asset ? getAssetLibraryKind(asset) === 'local' : false
  const publicAsset = asset ? getAssetLibraryKind(asset) === 'public_url' : false
  if (
    signal?.aborted ||
    !asset ||
    asset.id !== reference.assetId ||
    asset.assetType !== mediaAssetType(reference.mediaKind) ||
    asset.status !== 'Active' ||
    (!local && !publicAsset) ||
    !asset.mimeType?.startsWith(expectedMimePrefix(reference.mediaKind)) ||
    !Number.isSafeInteger(asset.sizeBytes) ||
    (asset.sizeBytes ?? 0) <= 0 ||
    canonicalAssetIdentity(asset) !== reference.contentIdentity
  ) {
    return undefined
  }
  const nativeInline = local && options.inlineLocalMedia ? safeVideoInlineMediaTransport(await options.inlineLocalMedia({asset,expectedContentIdentity:reference.contentIdentity,modelConfigId,...(signal?{signal}:{})})) : undefined
  const inline = nativeInline ?? (local && reference.mediaKind === 'image' && options.inlineLocalImage
    ? safeVideoInlineImageTransport(await options.inlineLocalImage({ asset, expectedContentIdentity: reference.contentIdentity, modelConfigId, ...(signal ? { signal } : {}) }))
    : undefined)
  const url = inline ?? resolveUrl(
    local
      ? !asset.localFilePath
        ? undefined
        : await options.promoteLocalAsset({
            asset,
            expectedContentIdentity: reference.contentIdentity,
            ...(signal ? { signal } : {}),
          })
      : asset.sourceType !== 'remote'
        ? undefined
        : await options.resolvePublicAsset({
            asset,
            expectedContentIdentity: reference.contentIdentity,
            ...(signal ? { signal } : {}),
          }),
  )
  if (!url || signal?.aborted) return undefined
  return Object.freeze({
    kind: 'asset' as const,
    origin: reference.origin,
    assetId: reference.assetId,
    contentIdentity: reference.contentIdentity,
    contentHash: reference.contentHash,
    mediaKind: reference.mediaKind,
    ...(asset.videoInputMediaFacts
      ? { mediaFacts: asset.videoInputMediaFacts }
      : asset.width && asset.height && asset.mimeType && asset.sizeBytes
        ? {
            mediaFacts: {
              width: asset.width,
              height: asset.height,
              mimeType: asset.mimeType,
              sizeBytes: asset.sizeBytes,
            },
          }
        : {}),
    availability: 'available' as const,
    url,
  })
}

const resolveGenerationArtifactReference = async (
  options: AuthoritativeVideoReferenceResolverOptions,
  workflowId: string,
  modelConfigId: string,
  reference: Extract<CanonicalVideoGenerationReference, { kind: 'generation_artifact' }>,
  signal?: AbortSignal,
): Promise<ResolvedVideoGenerationReference | undefined> => {
  if (
    signal?.aborted ||
    (reference.origin !== 'provider_generation' && reference.origin !== 'transferred_generation') ||
    !isCanonicalVideoContentIdentity(reference.contentIdentity) ||
    reference.contentIdentity !== `sha256:${reference.contentHash}`
  ) {
    return undefined
  }
  const [run, artifacts] = await Promise.all([
    options.queries.getRun(reference.runId),
    options.queries.getArtifacts(reference.runId),
  ])
  if (signal?.aborted) return undefined
  const artifact = artifacts.find((candidate) => candidate.id === reference.artifactId)
  if (!isExactAvailableArtifact(run, artifact, workflowId, reference)) return undefined
  const measuredFacts = await options.resolveGenerationArtifactMediaFacts?.(artifact)
  const nativeInline = options.inlineGenerationArtifact ? safeVideoInlineMediaTransport(await options.inlineGenerationArtifact({artifact,expectedContentIdentity:reference.contentIdentity,modelConfigId,...(signal?{signal}:{})})) : undefined
  const url = nativeInline ?? resolveUrl(
    await options.promoteGenerationArtifact({
      workflowId,
      runId: reference.runId,
      nodeId: artifact.nodeId,
      artifactId: reference.artifactId,
      mediaKind: reference.mediaKind,
      contentIdentity: reference.contentIdentity,
      ...(signal ? { signal } : {}),
    }),
  )
  if (!url || signal?.aborted) return undefined
  return Object.freeze({
    kind: 'generation_artifact' as const,
    ...(run?.providerBinding && typeof run.configurationSnapshot.modelId === 'string' ? {generatedBy:{provider:run.providerBinding.provider,model:run.configurationSnapshot.modelId,accountScope:run.providerBinding.accountScope,generatedAt:run.updatedAt}} : {}),
    origin: reference.origin,
    artifactId: reference.artifactId,
    runId: reference.runId,
    workflowId,
    nodeId: artifact.nodeId,
    contentIdentity: reference.contentIdentity,
    contentHash: reference.contentHash,
    mediaKind: reference.mediaKind,
    ...(measuredFacts ? { mediaFacts: measuredFacts } : artifact.metadata.videoInputMediaFacts
      ? {
          mediaFacts: artifact.metadata
            .videoInputMediaFacts as unknown as import('../../../assets/VideoInputMediaFacts').VideoInputMediaFacts,
        }
      : typeof artifact.metadata.sizeBytes === 'number' && typeof artifact.metadata.mimeType === 'string'
        ? {
            mediaFacts:
              artifact.metadata as unknown as import('../../../assets/VideoInputMediaFacts').VideoInputMediaFacts,
          }
        : {}),
    availability: 'available' as const,
    url,
  })
}

/**
 * Resolves video references only from Main-owned durable identities. It never
 * reads graph `resolvedUrl`, renderer locators, or persisted provider URLs.
 */
export const createAuthoritativeVideoReferenceResolver = (
  options: AuthoritativeVideoReferenceResolverOptions,
): VideoGenerationReferenceResolver =>
  Object.freeze({
    resolve: async ({ workflowId, modelConfigId, runId, reference, signal }) =>
      reference.kind === 'storyboard_cell_content'
        ? runId && !signal?.aborted ? options.resolveStoryboardCellContent?.({ workflowId, runId, modelConfigId, reference, ...(signal ? { signal } : {}) }) ?? Promise.resolve(undefined) : undefined
        : reference.kind === 'workbench_content' ? options.resolveWorkbenchContent?.({ workflowId, modelConfigId, reference, ...(signal ? { signal } : {}) }) ?? Promise.resolve(undefined) : reference.kind === 'asset'
        ? resolveAssetReference(options, reference, modelConfigId, signal)
        : resolveGenerationArtifactReference(options, workflowId, modelConfigId, reference, signal),
  })
