import {
  type AssetItem,
  type AssetType,
  getWorkflowInputFingerprint,
  isWorkflowAssetInputReference,
  isWorkflowGeneratedImageInputReference,
  isWorkflowRunInputReference,
  type VideoGenerationRequest,
  type VideoProviderConfig,
  type WorkflowNodeRun,
  type WorkflowRunInputReferenceSnapshot,
} from '@hoodmagic/video-core'
import type { WorkflowRunnerContext } from './workflowRunnerContext'
import {
  type GenerationArtifactTransportTarget,
  getProviderProfileFingerprintFromConfig,
  getWorkflowGeneratedReferenceKey,
  type ResolvedWorkflowInput,
  resolveGeneratedAudioTransportEntry,
  resolveGeneratedVideoTransportEntry,
} from './workflowRunnerRuntime'
import { validateProviderConfiguration } from './workflowRunnerVideoValidation'

const clone = <T>(value: T): T => structuredClone(value)

export async function resolveAssetsByStableId(
  context: WorkflowRunnerContext,
  assetIds: readonly string[],
): Promise<Map<string, AssetItem>> {
  const uniqueAssetIds = [...new Set(assetIds)]
  if (uniqueAssetIds.length === 0) {
    return new Map()
  }


  const resolvedEntries = await Promise.all(
    uniqueAssetIds.map(async (assetId) => {
      let asset: AssetItem
      try {
        asset = await context.getAsset(assetId)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(`Workflow asset ${assetId} is unavailable: ${message}`)
      }
      if (asset.id !== assetId) {
        throw new Error(`Workflow asset ${assetId} could not be resolved by stable identity.`)
      }
      return [assetId, asset] as const
    }),
  )
  return new Map(resolvedEntries)
}

export function requireActiveReference(
  _context: WorkflowRunnerContext,
  asset: AssetItem | undefined,
  assetId: string,
  expectedMediaType: AssetType,
): { contentIdentity: string; resolvedUrl: string } {
  if (!asset || asset.id !== assetId) {
    throw new Error(`Workflow asset ${assetId} could not be resolved by stable identity.`)
  }
  if (asset.assetType !== expectedMediaType) {
    const article = expectedMediaType === 'Video' ? 'a' : 'an'
    throw new Error(`Workflow asset ${assetId} is ${asset.assetType}; ${article} ${expectedMediaType} is required.`)
  }
  if (asset.status !== 'Active') {
    throw new Error(`Workflow asset ${assetId} is ${asset.status}; an Active asset is required.`)
  }
  const contentIdentity = asset.assetUrl.trim()
  if (!contentIdentity) {
    throw new Error(`Workflow asset ${assetId} has no current content identity.`)
  }
  const resolvedUrl = asset.url?.trim() || contentIdentity
  if (!resolvedUrl) {
    throw new Error(`Workflow asset ${assetId} has no current provider-resolvable URL.`)
  }

  return {
    contentIdentity,
    resolvedUrl,
  }
}

export function rebuildResolvedInput(
  context: WorkflowRunnerContext,
  input: ResolvedWorkflowInput,
  assets: ReadonlyMap<string, AssetItem>,
  generatedUrls: ReadonlyMap<string, string>,
  providerConfig?: VideoProviderConfig,
): ResolvedWorkflowInput {
  const references = input.inputSnapshot.references.map((reference) => {
    if (isWorkflowRunInputReference(reference)) {
      const resolvedUrl = generatedUrls.get(getWorkflowGeneratedReferenceKey(reference))
      if (!resolvedUrl)
        throw new Error(`Workflow generated run ${reference.source.runId} could not be resolved by stable identity.`)
      return { ...clone(reference), resolvedUrl }
    }
    if (isWorkflowGeneratedImageInputReference(reference)) {
      return clone(reference)
    }
    const current = requireActiveReference(
      context,
      assets.get(reference.assetId),
      reference.assetId,
      reference.mediaType,
    )
    return { ...clone(reference), ...current }
  })

  const queues = {
    Image: references.filter((reference) => {
      if (reference.mediaType === 'Image' && reference.role !== 'reference_image') {
        throw new Error('Workflow snapshot/request reference alignment mismatch: invalid Image role.')
      }
      return reference.mediaType === 'Image' && !isWorkflowGeneratedImageInputReference(reference)
    }),
    Video: references.filter((reference) => {
      if (reference.mediaType === 'Video' && reference.role !== 'reference_video') {
        throw new Error('Workflow snapshot/request reference alignment mismatch: invalid Video role.')
      }
      return reference.mediaType === 'Video'
    }),
    Audio: references.filter((reference) => {
      if (reference.mediaType === 'Audio' && reference.role !== 'reference_audio') {
        throw new Error('Workflow snapshot/request reference alignment mismatch: invalid Audio role.')
      }
      return reference.mediaType === 'Audio'
    }),
  }
  const cursors: Record<AssetType, number> = { Image: 0, Video: 0, Audio: 0 }
  const consumeReference = (mediaType: AssetType, requestAssetType: AssetType | undefined) => {
    const reference = queues[mediaType][cursors[mediaType]++]
    if (!reference || (requestAssetType !== undefined && requestAssetType !== mediaType)) {
      throw new Error(`Workflow snapshot/request reference alignment mismatch: invalid ${mediaType} request item.`)
    }
    return reference
  }
  const request: VideoGenerationRequest = {
    ...clone(input.request),
    content: input.request.content.map((item) => {
      if (item.type === 'text') {
        return clone(item)
      }
      if (item.type === 'image_url' && item.role === 'reference_image') {
        const reference = consumeReference('Image', item.assetType)
        if (!('resolvedUrl' in reference)) throw new Error('Workflow generated image transport is unavailable.')
        return {
          ...clone(item),
          image_url: { ...item.image_url, url: reference.resolvedUrl },
        }
      }
      if (item.type === 'video_url' && item.role === 'reference_video') {
        const reference = consumeReference('Video', item.assetType)
        if (!('resolvedUrl' in reference)) throw new Error('Workflow generated video transport is unavailable.')
        return {
          ...clone(item),
          video_url: { ...item.video_url, url: reference.resolvedUrl },
        }
      }
      if (item.type === 'audio_url' && item.role === 'reference_audio') {
        const reference = consumeReference('Audio', item.assetType)
        if (!('resolvedUrl' in reference)) throw new Error('Workflow generated audio transport is unavailable.')
        return {
          ...clone(item),
          audio_url: { ...item.audio_url, url: reference.resolvedUrl },
        }
      }
      throw new Error(`Workflow snapshot/request reference alignment mismatch: invalid ${item.type} role.`)
    }),
  }
  for (const mediaType of ['Image', 'Video', 'Audio'] as const) {
    if (cursors[mediaType] !== queues[mediaType].length) {
      throw new Error(
        `Workflow snapshot/request reference alignment mismatch: unmatched ${mediaType} snapshot reference.`,
      )
    }
  }

  const inputSnapshot = {
    ...clone(input.inputSnapshot),
    ...(providerConfig ? { providerProfileFingerprint: getProviderProfileFingerprintFromConfig(providerConfig) } : {}),
    references,
  }
  return {
    inputSnapshot,
    inputFingerprint: getWorkflowInputFingerprint(inputSnapshot),
    request,
  }
}

export async function resolveGeneratedRunUrls(
  context: WorkflowRunnerContext,
  references: readonly WorkflowRunInputReferenceSnapshot[],
  target: GenerationArtifactTransportTarget,
): Promise<Map<string, string>> {
  const entries = await Promise.all(
    references.map(async (reference) => {
      if (reference.mediaType === 'Audio')
        return resolveGeneratedAudioTransportEntry(
          context.generationAudioQueries,
          reference,
          context.generationArtifactTransport,
          target,
        )
      const markMissing = () =>
        context.repository.markSelectionArtifactMissing({
          workflowId: reference.source.workflowId,
          nodeId: reference.nodeId,
          artifactId: `video:${reference.source.runId}`,
        })
      let run: WorkflowNodeRun
      try {
        run = await context.repository.getRun(reference.source.workflowId, reference.source.runId)
      } catch (error) {
        await markMissing()
        throw error
      }
      return resolveGeneratedVideoTransportEntry(
        run,
        reference,
        context.generationArtifactTransport,
        target,
        markMissing,
      )
    }),
  )
  return new Map(entries)
}

export async function resolveStableInputs(
  context: WorkflowRunnerContext,
  expectedWorkflowId: string,
  input: ResolvedWorkflowInput,
): Promise<ResolvedWorkflowInput> {
  const assetReferences = input.inputSnapshot.references.filter(isWorkflowAssetInputReference)
  const runReferences = input.inputSnapshot.references.filter(isWorkflowRunInputReference)
  const crossWorkflowReference = runReferences.find((reference) => reference.source.workflowId !== expectedWorkflowId)
  if (crossWorkflowReference) {
    throw new Error(`Workflow generated run ${crossWorkflowReference.source.runId} belongs to another workflow.`)
  }

  const currentData = await context.dataStore.read()
  const legacyProvider = input.request.provider
  if (!input.request.modelConfigId && legacyProvider === 'minimax') {
    throw new Error('MiniMax workflow runs require a V5 model configuration.')
  }
  const providerConfig =
    (legacyProvider && legacyProvider !== 'minimax' ? currentData.settings.providers?.[legacyProvider] : undefined) ??
    (!input.request.modelConfigId && legacyProvider && legacyProvider !== 'minimax'
      ? await context.resolveLegacyVideoConfig?.(legacyProvider, input.request.model)
      : undefined)
  const transportTarget: GenerationArtifactTransportTarget = 'public_url'
  const [assets, generatedUrls] = await Promise.all([
    resolveAssetsByStableId(
      context,
      assetReferences.map((reference) => reference.assetId),
    ),
    resolveGeneratedRunUrls(context, runReferences, transportTarget),
  ])
  const hasPendingGeneratedImages = input.inputSnapshot.references.some(isWorkflowGeneratedImageInputReference)
  if (!input.request.modelConfigId && !hasPendingGeneratedImages) {
    if (!legacyProvider) throw new Error('Workflow run requires a legacy provider configuration.')
    if (!providerConfig) throw new Error('Workflow run requires a legacy provider configuration.')
    validateProviderConfiguration(context, input.request, providerConfig)
  }
  const resolved = rebuildResolvedInput(context, input, assets, generatedUrls, providerConfig)
  if (!resolved.request.modelConfigId && !hasPendingGeneratedImages) {
    if (!providerConfig) throw new Error('Workflow run requires a legacy provider configuration.')
    validateProviderConfiguration(context, resolved.request, providerConfig)
  }
  await Promise.all(
    resolved.inputSnapshot.references
      .filter((reference) => isWorkflowRunInputReference(reference) && reference.mediaType === 'Video')
      .map((reference) =>
        reference.resolvedUrl.startsWith('asset://')
          ? Promise.resolve()
          : context.remoteVideoReferenceProbe(reference.resolvedUrl),
      ),
  )
  return resolved
}
