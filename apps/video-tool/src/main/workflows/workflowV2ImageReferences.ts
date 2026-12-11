import type { GenerationArtifact, GenerationRun, GenerationSelection } from '@hoodmagic/generation-core'
import type { ImageArtifact } from '@hoodmagic/image-core'
import type {
  ObjectStorageConfig,
  ResolvedWorkflowGeneratedImageReference,
  ResolvedWorkflowTransportReference,
  VideoProviderType,
  WorkflowDocument,
  WorkflowGeneratedImageInputReferenceSnapshot,
  WorkflowNodeRun,
} from '@hoodmagic/video-core'

import type { ImageArtifactReferenceResolver } from './imageArtifactReferenceResolver'
import { BoundUnavailableWorkflowReferenceError, type GenerationArtifactTransportPort } from './workflowRunnerRuntime'

export type GenerationImageQueries = Readonly<{
  getRun(runId: string): Promise<GenerationRun | undefined>
  getArtifacts(runId: string): Promise<readonly GenerationArtifact[]>
  getSelection(workflowId: string, nodeId: string): Promise<GenerationSelection | undefined>
}>

type ImageReferenceBinding =
  | Readonly<{ mode: 'asset'; sourceNodeId: string; assetId: string; outputRole?: string }>
  | Readonly<{ mode: 'follow_active'; sourceNodeId: string; outputRole?: string }>
  | Readonly<{
      mode: 'pinned'
      sourceNodeId: string
      runId: string
      artifactId: string
      outputRole?: string
    }>

export const resolveV2WorkflowImageReference = async (
  queries: GenerationImageQueries | undefined,
  workflow: WorkflowDocument,
  sourceNodeId: string,
  binding: ImageReferenceBinding,
): Promise<ResolvedWorkflowGeneratedImageReference | undefined> => {
  const sourceNode = workflow.nodes.find((candidate) => candidate.id === sourceNodeId)
  if (
    !queries ||
    (sourceNode?.type !== 'image_generation' && sourceNode?.type !== 'image_result' && !(sourceNode?.type === 'image_asset' && binding.mode === 'pinned')) ||
    binding.sourceNodeId !== sourceNodeId
  ) {
    return undefined
  }
  const resultBinding =
    sourceNode.type === 'image_result' && 'binding' in sourceNode.data ? sourceNode.data.binding : undefined
  if (
    resultBinding &&
    binding.mode === 'pinned' &&
    (binding.runId !== resultBinding.runId || binding.artifactId !== resultBinding.artifactId)
  ) {
    throw new BoundUnavailableWorkflowReferenceError(
      'upstream_image_identity_mismatch',
      sourceNodeId,
      binding.artifactId,
    )
  }
  const ownerNodeId = resultBinding?.sourceNodeId ?? sourceNodeId
  const selection =
    sourceNode.type === 'image_generation' && binding.mode === 'follow_active'
      ? await queries.getSelection(workflow.id, sourceNodeId)
      : undefined
  const identity = resultBinding
    ? { runId: resultBinding.runId, artifactId: resultBinding.artifactId }
    : binding.mode === 'pinned'
      ? { runId: binding.runId, artifactId: binding.artifactId }
      : selection?.availability === 'available' && selection.runId && selection.artifactId
        ? { runId: selection.runId, artifactId: selection.artifactId }
        : undefined
  if (!identity) return undefined
  const run = await queries.getRun(identity.runId)
  const artifact = (await queries.getArtifacts(identity.runId)).find(
    (candidate) => candidate.id === identity.artifactId,
  )
  const outputId = artifact?.metadata.outputId
  const contentHash = artifact?.metadata.contentHash
  if (
    !run ||
    run.mediaKind !== 'image' ||
    run.status !== 'succeeded' ||
    run.workflowId !== workflow.id ||
    run.nodeId !== ownerNodeId ||
    !run.artifactIds.includes(identity.artifactId) ||
    !artifact ||
    artifact.workflowId !== workflow.id ||
    artifact.nodeId !== ownerNodeId ||
    artifact.mediaKind !== 'image' ||
    artifact.availability !== 'available' ||
    typeof outputId !== 'string' ||
    !outputId.trim() ||
    typeof contentHash !== 'string' ||
    !/^[a-f0-9]{64}$/.test(contentHash) ||
    (binding.outputRole !== undefined && artifact.role !== binding.outputRole)
  ) {
    throw new BoundUnavailableWorkflowReferenceError(
      'upstream_image_output_unavailable',
      sourceNodeId,
      identity.artifactId,
    )
  }
  return Object.freeze({
    sourceNodeId,
    source: Object.freeze({
      kind: 'image_node_run' as const,
      workflowId: workflow.id,
      runId: run.id,
      outputId,
      artifactId: artifact.id,
    }),
    contentHash,
  })
}

type PromotionRepository = Readonly<{
  getRun(workflowId: string, runId: string): Promise<WorkflowNodeRun>
  markSelectionArtifactMissing(request: { workflowId: string; nodeId: string; artifactId: string }): Promise<unknown>
}>

export type ImageArtifactReferenceResolverPort = Pick<ImageArtifactReferenceResolver, 'resolveImageArtifactReference'>

type ResolveGeneratedImageTransportReferenceBaseInput = Readonly<{
  workflow: WorkflowDocument
  reference: WorkflowGeneratedImageInputReferenceSnapshot
  generationQueries?: GenerationImageQueries
  imageArtifacts: readonly ImageArtifact[]
  objectStorageConfig: ObjectStorageConfig
  repository: PromotionRepository
  resolver: ImageArtifactReferenceResolverPort
  artifactTransport?: GenerationArtifactTransportPort
}>

export type ResolveGeneratedImageTransportReferenceInput =
  | (ResolveGeneratedImageTransportReferenceBaseInput &
      Readonly<{
        videoProvider: 'hoodmagic'
        referenceTransport: 'hoodmagic_asset' | 'public_url'
      }>)
  | (ResolveGeneratedImageTransportReferenceBaseInput &
      Readonly<{
        videoProvider: Exclude<VideoProviderType, 'hoodmagic'>
        referenceTransport: 'public_url'
      }>)

export const resolveGeneratedImageTransportReference = async (
  input: ResolveGeneratedImageTransportReferenceInput,
): Promise<ResolvedWorkflowTransportReference> => {
  const {
    workflow,
    reference,
    generationQueries,
    imageArtifacts,
    objectStorageConfig,
    repository,
    resolver,
    videoProvider,
    referenceTransport,
    artifactTransport,
  } = input
  if (referenceTransport === 'hoodmagic_asset') throw new Error('model_protocol_retired')
  if (videoProvider !== 'hoodmagic' && referenceTransport !== 'public_url') {
    throw new Error('promotion_transport_invalid')
  }
  const resolverTransport =
    videoProvider === 'hoodmagic'
      ? { videoProvider, referenceTransport }
      : { videoProvider, referenceTransport: 'public_url' as const }
  const generationRun = await generationQueries?.getRun(reference.source.runId)
  if (generationRun && generationQueries) {
    const generationArtifact = (await generationQueries.getArtifacts(reference.source.runId)).find(
      (candidate) => candidate.id === reference.source.artifactId,
    )
    const referenceNode = workflow.nodes.find((node) => node.id === reference.nodeId)
    const legacyArtifact = imageArtifacts.find((item) => item.id === reference.source.artifactId)
    if (
      (referenceNode?.type !== 'image_generation' && referenceNode?.type !== 'image_result') ||
      generationRun.mediaKind !== 'image' ||
      generationRun.status !== 'succeeded' ||
      generationRun.workflowId !== workflow.id ||
      generationRun.nodeId !==
        (referenceNode.type === 'image_result' && 'binding' in referenceNode.data
          ? referenceNode.data.binding.sourceNodeId
          : reference.nodeId) ||
      !generationRun.artifactIds.includes(reference.source.artifactId) ||
      !generationArtifact ||
      generationArtifact.workflowId !== workflow.id ||
      generationArtifact.nodeId !== generationRun.nodeId ||
      generationArtifact.mediaKind !== 'image' ||
      generationArtifact.availability !== 'available' ||
      generationArtifact.metadata.outputId !== reference.source.outputId ||
      generationArtifact.metadata.contentHash !== reference.contentHash ||
      generationArtifact.metadata.legacyArtifactId !== reference.source.artifactId ||
      !legacyArtifact ||
      legacyArtifact.outputId !== reference.source.outputId ||
      legacyArtifact.contentHash !== reference.contentHash ||
      legacyArtifact.contentIdentity !== generationArtifact.contentIdentity
    ) {
      throw new Error('promotion_source_invalid')
    }
    if (!artifactTransport) throw new Error('promotion_configuration_unavailable')
    const resolvedUrl = await artifactTransport.promote({
      source: {
        workflowId: generationArtifact.workflowId,
        runId: generationArtifact.runId,
        nodeId: generationArtifact.nodeId,
        artifactId: generationArtifact.id,
        mediaKind: 'image',
        contentIdentity: generationArtifact.contentIdentity,
      },
      target: 'public_url',
      name: `Generated image ${generationArtifact.id}`.slice(0, 255),
    })
    return Object.freeze({
      source: reference.source,
      contentHash: reference.contentHash,
      resolvedUrl,
    })
  }

  const sourceRun = await repository.getRun(reference.source.workflowId, reference.source.runId)
  const referenceNode = workflow.nodes.find((node) => node.id === reference.nodeId)
  const sourceNode = workflow.nodes.find((node) => node.id === sourceRun.nodeId)
  const ownsReferenceNode =
    referenceNode?.type === 'image_generation'
      ? sourceRun.nodeId === reference.nodeId
      : referenceNode?.type === 'image_result' &&
        'source' in referenceNode.data &&
        referenceNode.data.source.kind === 'image_node_run' &&
        JSON.stringify(referenceNode.data.source) === JSON.stringify(reference.source) &&
        sourceNode?.type === 'image_generation'
  if (
    sourceRun.mediaKind !== 'image' ||
    !ownsReferenceNode ||
    sourceRun.status !== 'succeeded' ||
    sourceRun.taskId === undefined
  ) {
    throw new Error('promotion_source_invalid')
  }
  const output = sourceRun.output?.artifacts.find(
    (item) =>
      item.source.outputId === reference.source.outputId && item.source.artifactId === reference.source.artifactId,
  )
  const artifact = imageArtifacts.find((item) => item.id === reference.source.artifactId)
  if (
    !output ||
    output.contentHash !== reference.contentHash ||
    !artifact ||
    artifact.taskId !== sourceRun.taskId ||
    artifact.outputId !== reference.source.outputId ||
    artifact.contentHash !== reference.contentHash ||
    output.outputIndex !== artifact.outputIndex ||
    output.snapshot.id !== artifact.id ||
    output.snapshot.taskId !== artifact.taskId ||
    output.snapshot.outputId !== artifact.outputId ||
    output.snapshot.outputIndex !== artifact.outputIndex ||
    output.snapshot.contentHash !== artifact.contentHash ||
    output.snapshot.contentIdentity !== artifact.contentIdentity
  ) {
    await repository.markSelectionArtifactMissing({
      workflowId: workflow.id,
      nodeId: sourceRun.nodeId,
      artifactId: reference.source.artifactId,
    })
    throw new Error('promotion_source_invalid')
  }
  return resolver.resolveImageArtifactReference({
    artifact,
    source: reference.source,
    expectedContentHash: reference.contentHash,
    ...resolverTransport,
    objectStorageConfig,
  })
}
