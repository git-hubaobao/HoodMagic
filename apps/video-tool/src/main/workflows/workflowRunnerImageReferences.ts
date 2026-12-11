import { createHash } from 'node:crypto'
import type { ImageArtifact } from '@hoodmagic/image-core'
import {
  compareWorkflowReferenceEdges,
  type WorkflowDocument,
  type WorkflowEmbeddedAsset,
  type WorkflowImageArtifactSource,
  type WorkflowImageInputReferenceSnapshot,
  type WorkflowImageInputSnapshot,
  type WorkflowImageNodeRun,
} from '@hoodmagic/video-core'
import type { WorkflowRunnerContext } from './workflowRunnerContext'
import type { RequiredImageDependencies } from './workflowRunnerContracts'
import {
  isControlledImageArtifactUrl,
  type ResolvedImageReference,
  type ResolvedImageWorkflowInput,
} from './workflowRunnerRuntime'

const clone = <T>(value: T): T => structuredClone(value)

export function requireImageDependencies(context: WorkflowRunnerContext): RequiredImageDependencies {
  if (
    !context.imageCoordinator ||
    !context.imageStagingService ||
    !context.getImageArtifact ||
    !context.imageDownload ||
    !context.imageValidate
  ) {
    throw new Error('Image workflow dependencies are unavailable.')
  }
  return {
    coordinator: context.imageCoordinator,
    stagingService: context.imageStagingService,
    getArtifact: context.getImageArtifact,
    download: context.imageDownload,
    validate: context.imageValidate,
  }
}

export function imageFingerprint(_context: WorkflowRunnerContext, snapshot: WorkflowImageInputSnapshot): string {
  return `workflow-image-v1-${createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')}`
}

export function assetContentIdentity(_context: WorkflowRunnerContext, value: string): string {
  return `sha256:${createHash('sha256').update(value).digest('hex')}`
}

export async function lookupImageArtifact(context: WorkflowRunnerContext, artifactId: string): Promise<ImageArtifact> {
  const { getArtifact } = requireImageDependencies(context)
  const artifact = await getArtifact(artifactId)
  if (!artifact || artifact.id !== artifactId) {
    throw new Error('Workflow image artifact could not be resolved by exact identity.')
  }
  return clone(artifact)
}

export async function resolveImageArtifactReference(
  context: WorkflowRunnerContext,
  workflow: WorkflowDocument,
  nodeId: string,
  source: WorkflowImageArtifactSource,
  order: number,
  expectedRunNodeId?: string,
): Promise<ResolvedImageReference> {
  if (source.kind === 'image_node_run') {
    if (source.workflowId !== workflow.id) {
      throw new Error('Workflow image source belongs to another workflow.')
    }
    const sourceRun = await context.repository.getRun(source.workflowId, source.runId)
    if (
      sourceRun.mediaKind !== 'image' ||
      sourceRun.id !== source.runId ||
      sourceRun.workflowId !== source.workflowId ||
      sourceRun.status !== 'succeeded' ||
      !sourceRun.taskId ||
      !sourceRun.output ||
      (expectedRunNodeId !== undefined && sourceRun.nodeId !== expectedRunNodeId) ||
      !workflow.nodes.some((candidate) => candidate.id === sourceRun.nodeId && candidate.type === 'image_generation')
    ) {
      throw new Error('Workflow image source run ownership is invalid.')
    }
    const outputs = sourceRun.output.artifacts.filter((candidate) => candidate.source.outputId === source.outputId)
    const output = outputs.at(0)
    if (outputs.length !== 1 || !output) {
      throw new Error('Workflow image source output is unavailable.')
    }
    if (
      output.source.workflowId !== source.workflowId ||
      output.source.runId !== source.runId ||
      output.source.outputId !== source.outputId ||
      output.source.artifactId !== source.artifactId ||
      output.snapshot.id !== source.artifactId ||
      output.snapshot.taskId !== sourceRun.taskId ||
      output.snapshot.outputId !== source.outputId ||
      output.snapshot.outputIndex !== output.outputIndex ||
      output.snapshot.contentHash !== output.contentHash
    ) {
      throw new Error('Workflow image source output ownership is invalid.')
    }
    const artifact = await lookupImageArtifact(context, source.artifactId)
    if (
      artifact.taskId !== sourceRun.taskId ||
      artifact.outputId !== source.outputId ||
      artifact.outputIndex !== output.outputIndex ||
      artifact.contentHash !== output.contentHash ||
      artifact.contentIdentity !== output.snapshot.contentIdentity
    ) {
      throw new Error('Workflow image artifact ownership is invalid.')
    }
    return { kind: 'artifact', nodeId, source: clone(source), artifact, order }
  }

  const artifact = await lookupImageArtifact(context, source.artifactId)
  return { kind: 'artifact', nodeId, source: clone(source), artifact, order }
}

export async function resolveImageAssetReference(
  context: WorkflowRunnerContext,
  nodeId: string,
  assetId: string,
  order: number,
): Promise<ResolvedImageReference> {
  const asset = await context.getAsset(assetId)
  if (asset.id !== assetId) {
    throw new Error('Workflow image asset could not be resolved by exact identity.')
  }
  if (asset.assetType !== 'Image') {
    throw new Error('Workflow image asset must have Image type.')
  }
  if (asset.status !== 'Active') {
    throw new Error('Workflow image asset must be Active.')
  }
  if (!asset.assetUrl?.trim()) {
    throw new Error('Workflow image asset has no stable content identity.')
  }
  let parsed: URL
  try {
    parsed = new URL(asset.url?.trim() ?? '')
  } catch {
    throw new Error('Workflow image asset has no current HTTP(S) URL.')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Workflow image asset has no current HTTP(S) URL.')
  }
  return {
    kind: 'asset',
    nodeId,
    assetId,
    name: asset.name,
    url: parsed.toString(),
    contentIdentity: assetContentIdentity(context, asset.assetUrl),
    order,
  }
}

export async function resolveEmbeddedImageAssetReference(
  context: WorkflowRunnerContext,
  workflow: WorkflowDocument,
  nodeId: string,
  asset: WorkflowEmbeddedAsset,
  order: number,
): Promise<ResolvedImageReference> {
  if (isControlledImageArtifactUrl(asset.assetId, asset.assetUrl)) {
    return resolveImageArtifactReference(
      context,
      workflow,
      nodeId,
      { kind: 'image_artifact', artifactId: asset.assetId },
      order,
    )
  }
  return resolveImageAssetReference(context, nodeId, asset.assetId, order)
}

export async function resolveImageWorkflowInput(
  context: WorkflowRunnerContext,
  workflow: WorkflowDocument,
  nodeId: string,
): Promise<ResolvedImageWorkflowInput> {
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
  if (!node || node.type !== 'image_generation') {
    throw new Error(`Workflow image generation node not found: ${nodeId}`)
  }
  const promptEdge = workflow.edges.find((edge) => edge.targetNodeId === nodeId && edge.targetHandle === 'prompt')
  const promptNode = promptEdge
    ? workflow.nodes.find((candidate) => candidate.id === promptEdge.sourceNodeId)
    : undefined
  const inlinePrompt = node.data.prompt?.trim() ?? ''
  const connectedPrompt =
    promptNode?.type === 'prompt'
      ? promptNode.data.text
      : promptNode?.type === 'text_generation'
        ? (promptNode.data.documentText ?? promptNode.data.output ?? '')
        : ''
  if (!connectedPrompt.trim() && !inlinePrompt) {
    throw new Error('Workflow image generation requires one prompt node.')
  }
  const prompt = connectedPrompt.trim() || inlinePrompt
  const promptNodeId = connectedPrompt.trim() && promptNode ? promptNode.id : node.id
  const edges = workflow.edges
    .filter((edge) => edge.targetNodeId === nodeId && edge.targetHandle === 'referenceImages')
    .sort(compareWorkflowReferenceEdges)
  const sourceReference = node.data.sourceAsset
    ? await resolveEmbeddedImageAssetReference(context, workflow, node.id, node.data.sourceAsset, 0)
    : undefined
  const edgeReferences = await Promise.all(
    edges.map(async (edge, order) => {
      const sourceNode = workflow.nodes.find((candidate) => candidate.id === edge.sourceNodeId)
      if (!sourceNode) {
        throw new Error('Workflow image reference source is missing.')
      }
      if (sourceNode.type === 'image_asset') {
        return resolveEmbeddedImageAssetReference(
          context,
          workflow,
          sourceNode.id,
          sourceNode.data,
          order + (sourceReference ? 1 : 0),
        )
      }
      if (sourceNode.type === 'image_result') {
        if (!('source' in sourceNode.data)) {
          throw new Error('Workflow V2 image result must be compiled by the generation runtime.')
        }
        return resolveImageArtifactReference(
          context,
          workflow,
          sourceNode.id,
          sourceNode.data.source,
          order + (sourceReference ? 1 : 0),
        )
      }
      if (sourceNode.type === 'image_generation') {
        if (!sourceNode.data.selectedRunId || !sourceNode.data.selectedOutputId) {
          if (sourceNode.data.sourceAsset) {
            return resolveEmbeddedImageAssetReference(
              context,
              workflow,
              sourceNode.id,
              sourceNode.data.sourceAsset,
              order + (sourceReference ? 1 : 0),
            )
          }
          throw new Error('Workflow upstream image node has no selected output.')
        }
        const sourceRun = await context.repository.getRun(workflow.id, sourceNode.data.selectedRunId)
        if (sourceRun.mediaKind !== 'image' || !sourceRun.output) {
          throw new Error('Workflow upstream image run is unavailable.')
        }
        const output = sourceRun.output.artifacts.find(
          (candidate) => candidate.source.outputId === sourceNode.data.selectedOutputId,
        )
        if (!output) {
          throw new Error('Workflow upstream image output is unavailable.')
        }
        return resolveImageArtifactReference(
          context,
          workflow,
          sourceNode.id,
          clone(output.source),
          order + (sourceReference ? 1 : 0),
          sourceNode.id,
        )
      }
      throw new Error('Workflow image reference source is not executable.')
    }),
  )
  const references = sourceReference ? [sourceReference, ...edgeReferences] : edgeReferences
  const snapshotReferences: WorkflowImageInputReferenceSnapshot[] = references.map((reference) =>
    reference.kind === 'artifact'
      ? {
          nodeId: reference.nodeId,
          source: clone(reference.source),
          contentHash: reference.artifact.contentHash,
          order: reference.order,
        }
      : {
          nodeId: reference.nodeId,
          source: { kind: 'asset', assetId: reference.assetId },
          contentIdentity: reference.contentIdentity,
          order: reference.order,
        },
  )
  const inputSnapshot: WorkflowImageInputSnapshot = {
    promptNodeId,
    prompt,
    references: snapshotReferences,
    providerProfileId: node.data.providerProfileId,
    modelConfigId: node.data.modelConfigId,
    size: node.data.size,
    quality: node.data.quality,
    outputFormat: node.data.outputFormat,
    count: node.data.count,
  }
  return {
    inputSnapshot,
    inputFingerprint: imageFingerprint(context, inputSnapshot),
    references,
  }
}

export async function resolveImageRetryInput(
  context: WorkflowRunnerContext,
  workflow: WorkflowDocument,
  source: WorkflowImageNodeRun,
): Promise<ResolvedImageWorkflowInput> {
  const references = await Promise.all(
    source.inputSnapshot.references.map((reference) =>
      reference.source.kind === 'asset'
        ? resolveImageAssetReference(context, reference.nodeId, reference.source.assetId, reference.order)
        : resolveImageArtifactReference(context, workflow, reference.nodeId, reference.source, reference.order),
    ),
  )
  for (const [index, reference] of references.entries()) {
    const expected = source.inputSnapshot.references.at(index)
    if (!expected) throw new Error('Workflow image retry reference snapshot is unavailable.')
    if (reference.kind === 'asset') {
      if (!('contentIdentity' in expected) || reference.contentIdentity !== expected.contentIdentity) {
        throw new Error('Workflow image retry asset content identity changed.')
      }
    } else if (!('contentHash' in expected) || reference.artifact.contentHash !== expected.contentHash) {
      throw new Error('Workflow image retry artifact content hash changed.')
    }
  }
  const inputSnapshot = clone(source.inputSnapshot)
  return {
    inputSnapshot,
    inputFingerprint: imageFingerprint(context, inputSnapshot),
    references,
  }
}
