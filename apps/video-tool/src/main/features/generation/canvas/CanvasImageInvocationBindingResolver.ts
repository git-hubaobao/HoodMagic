import {
  generationArtifactOrigin,
  generationRunPurpose,
  type GenerationArtifact,
  type GenerationQueryService,
} from '@hoodmagic/generation-core'
import { resolveCanvasInputBinding } from '@hoodmagic/video-core'
import type { ImageArtifact } from '@hoodmagic/image-core'
import type {
  GenerationInvocationInputSnapshot,
  WorkflowDocument,
  WorkflowImageGenerationNode,
  WorkflowImageInvocationInput,
  WorkflowNodeRun,
} from '@hoodmagic/video-core'

import type { AuthoritativeImageAssetInput } from '../image/ImageGenerationRequestPreparer'
import type { ManagedImageInputContent } from '../image/ManagedImageInputStore'
import { type CanvasGenerationDiagnostic, canvasGenerationDiagnostic } from './CanvasGenerationDiagnostics'

type ImageEditorNode = Extract<WorkflowImageGenerationNode, { type: 'image_generation' }>

export type CanvasImageInvocationBindingResolverDependencies = Readonly<{
  queries: Pick<GenerationQueryService, 'getRun' | 'getArtifacts' | 'getSelection'>
  resolveAsset(assetId: string): Promise<AuthoritativeImageAssetInput | undefined>
  resolveManagedInput(contentHash: string): Promise<ManagedImageInputContent>
  getLegacyArtifact(artifactId: string): Promise<ImageArtifact | undefined>
  getLegacyRun(workflowId: string, runId: string): Promise<WorkflowNodeRun>
}>

export type CanvasImageInvocationBindingResolution =
  | Readonly<{ ok: true; inputs: readonly GenerationInvocationInputSnapshot[] }>
  | Readonly<{ ok: false; diagnostic: CanvasGenerationDiagnostic }>

const SHA256 = /^[a-f0-9]{64}$/u

const contentHashFor = (value: unknown): string | undefined =>
  typeof value === 'string' && SHA256.test(value) ? value : undefined

const diagnostic = (
  node: ImageEditorNode,
  code: CanvasGenerationDiagnostic['code'],
  message: string,
): CanvasImageInvocationBindingResolution =>
  Object.freeze({
    ok: false,
    diagnostic: canvasGenerationDiagnostic({
      code,
      message,
      nodeId: node.id,
      portId: 'referenceImages',
      path: `nodes.${node.id}.data.invocationInputs`,
      retryable: false,
    }),
  })

const canonicalAsset = (
  input: Extract<WorkflowImageInvocationInput, { kind: 'asset' }>,
  asset: AuthoritativeImageAssetInput | undefined,
): GenerationInvocationInputSnapshot | undefined => {
  if (
    !asset ||
    asset.id !== input.assetId ||
    asset.assetType !== 'Image' ||
    asset.status !== 'Active' ||
    !SHA256.test(asset.contentHash) ||
    asset.contentIdentity !== `sha256:${asset.contentHash}`
  ) {
    return undefined
  }
  return Object.freeze({
    kind: 'asset',
    origin: 'uploaded_asset',
    assetId: asset.id,
    contentIdentity: asset.contentIdentity,
    contentHash: asset.contentHash,
    role: input.role,
    order: input.order,
  })
}

const canonicalManagedInput = (
  input: Extract<WorkflowImageInvocationInput, { kind: 'managed_input' }>,
  content: ManagedImageInputContent,
): GenerationInvocationInputSnapshot | undefined => {
  const descriptor = content.descriptor
  if (
    descriptor.inputId !== input.inputId ||
    descriptor.contentHash !== input.inputId ||
    descriptor.contentIdentity !== `sha256:${input.inputId}`
  ) {
    return undefined
  }
  return Object.freeze({
    kind: 'managed_input',
    inputId: descriptor.inputId,
    contentIdentity: descriptor.contentIdentity,
    contentHash: descriptor.contentHash,
    mimeType: descriptor.mimeType,
    width: descriptor.width,
    height: descriptor.height,
    sizeBytes: descriptor.sizeBytes,
    role: input.role,
    order: input.order,
  })
}

const authoritativeGenerationArtifact = async (
  dependencies: CanvasImageInvocationBindingResolverDependencies,
  workflow: WorkflowDocument,
  node: ImageEditorNode,
  input: Extract<WorkflowImageInvocationInput, { kind: 'generation_artifact' }>,
): Promise<GenerationArtifact | undefined> => {
  const source = node.data.imageEditorSource
  if (input.role !== 'image' || !source || source.runId !== input.runId || source.artifactId !== input.artifactId) {
    return undefined
  }
  const [run, artifacts, selection] = await Promise.all([
    dependencies.queries.getRun(input.runId),
    dependencies.queries.getArtifacts(input.runId),
    dependencies.queries.getSelection(workflow.id, source.sourceNodeId),
  ])
  const artifact = artifacts.find((candidate) => candidate.id === input.artifactId)
  const edge = workflow.edges.find(edge => edge.id === source.edgeId && edge.targetNodeId === node.id)
  const resolved = edge ? resolveCanvasInputBinding(workflow, edge) : undefined
  const fixed = resolved?.ok && resolved.binding.mode === 'pinned' ? resolved.binding : undefined
  const selectionMatches = fixed ? fixed.sourceNodeId === source.sourceNodeId && fixed.runId === input.runId && fixed.artifactId === input.artifactId : selection?.availability === 'available' && selection.workflowId === workflow.id && selection.nodeId === source.sourceNodeId && selection.runId === input.runId && selection.artifactId === input.artifactId
  const contentHash = artifact ? contentHashFor(artifact.metadata.contentHash ?? artifact.metadata.sha256) : undefined
  return run &&
    run.id === input.runId &&
    run.status === 'succeeded' &&
    run.workflowId === workflow.id &&
    run.nodeId === source.sourceNodeId &&
    run.mediaKind === 'image' &&
    run.artifactIds.includes(input.artifactId) &&
    selectionMatches &&
    artifact?.runId === input.runId &&
    artifact.workflowId === workflow.id &&
    artifact.nodeId === source.sourceNodeId &&
    artifact.mediaKind === 'image' &&
    artifact.availability === 'available' &&
    (generationArtifactOrigin(artifact) === 'uploaded_asset' ||
      generationRunPurpose(run) === (generationArtifactOrigin(artifact) === 'transferred_generation' ? 'result_transfer' : 'generation')) &&
    contentHash &&
    artifact.contentIdentity === `sha256:${contentHash}`
    ? artifact
    : undefined
}

const canonicalGenerationArtifact = (
  input: Extract<WorkflowImageInvocationInput, { kind: 'generation_artifact' }>,
  artifact: GenerationArtifact,
): GenerationInvocationInputSnapshot | undefined => {
  const contentHash = contentHashFor(artifact.metadata.contentHash ?? artifact.metadata.sha256)
  if (!contentHash || artifact.contentIdentity !== `sha256:${contentHash}`) return undefined
  const origin = generationArtifactOrigin(artifact)
  if (origin === 'uploaded_asset') {
    const assetId = artifact.metadata.assetId
    return typeof assetId === 'string' && assetId.trim()
      ? Object.freeze({
          kind: 'asset',
          origin: 'uploaded_asset',
          assetId,
          contentIdentity: artifact.contentIdentity,
          contentHash,
          role: input.role,
          order: input.order,
        })
      : undefined
  }
  return Object.freeze({
    kind: 'generation_artifact',
    origin,
    artifactId: artifact.id,
    runId: artifact.runId,
    contentIdentity: artifact.contentIdentity,
    contentHash,
    role: input.role,
    order: input.order,
  })
}

const authoritativeLegacyArtifact = async (
  dependencies: CanvasImageInvocationBindingResolverDependencies,
  workflow: WorkflowDocument,
  node: ImageEditorNode,
  input: Extract<WorkflowImageInvocationInput, { kind: 'legacy_artifact' }>,
): Promise<ImageArtifact | undefined> => {
  const artifact = await dependencies.getLegacyArtifact(input.legacyArtifactId)
  if (
    !artifact ||
    artifact.id !== input.legacyArtifactId ||
    !SHA256.test(artifact.contentHash) ||
    artifact.contentIdentity !== `sha256:${artifact.contentHash}`
  ) {
    return undefined
  }
  if (input.role !== 'image') return artifact
  const source = node.data.imageEditorSource
  if (!source?.runId || source.artifactId !== input.legacyArtifactId) return undefined
  const run = await dependencies.getLegacyRun(workflow.id, source.runId).catch(() => undefined)
  if (
    !run ||
    run.mediaKind !== 'image' ||
    run.status !== 'succeeded' ||
    run.workflowId !== workflow.id ||
    run.nodeId !== source.sourceNodeId
  ) {
    return undefined
  }
  const output = run.output?.artifacts.find((candidate) => candidate.source.artifactId === input.legacyArtifactId)
  return output &&
    output.source.workflowId === workflow.id &&
    output.source.runId === run.id &&
    output.contentHash === artifact.contentHash &&
    output.snapshot.contentIdentity === artifact.contentIdentity
    ? artifact
    : undefined
}

/** Reconstructs image-editor execution bindings from Main-owned stores. */
export class CanvasImageInvocationBindingResolver {
  constructor(private readonly dependencies: CanvasImageInvocationBindingResolverDependencies) {}

  async resolve(workflow: WorkflowDocument, node: ImageEditorNode): Promise<CanvasImageInvocationBindingResolution> {
    const inputs = node.data.invocationInputs ?? []
    const [image, mask] = inputs
    if (
      inputs.length !== 2 ||
      image?.role !== 'image' ||
      image.order !== 0 ||
      mask?.role !== 'mask' ||
      mask.order !== 1
    ) {
      return diagnostic(
        node,
        'image_editor_input_order_invalid',
        'Image editor inputs must contain exactly one image at order 0 and one mask at order 1.',
      )
    }

    const resolved: GenerationInvocationInputSnapshot[] = []
    for (const input of inputs) {
      try {
        if (input.kind === 'managed_input') {
          const canonical = canonicalManagedInput(input, await this.dependencies.resolveManagedInput(input.inputId))
          if (!canonical) return diagnostic(node, 'image_editor_source_stale', 'A managed image input is unavailable.')
          resolved.push(canonical)
          continue
        }
        if (input.kind === 'asset') {
          const source = node.data.imageEditorSource
          const sourceNode = source
            ? workflow.nodes.find((candidate) => candidate.id === source.sourceNodeId)
            : undefined
          if (
            input.role === 'image' &&
            (!source ||
              source.assetId !== input.assetId ||
              source.runId ||
              source.artifactId ||
              !(workflow.edges.some(edge => edge.id === source.edgeId && edge.targetNodeId === node.id && edge.sourceNodeId === source.sourceNodeId && edge.binding?.mode === 'asset' && edge.binding.sourceNodeId === source.sourceNodeId && edge.binding.assetId === input.assetId) || sourceNode?.type === 'image_generation' && sourceNode.data.sourceAsset?.assetId === input.assetId || sourceNode?.type === 'image_asset' && sourceNode.data.assetId === input.assetId))
          ) {
            return diagnostic(node, 'image_editor_source_cross_node', 'The uploaded source binding is inconsistent.')
          }
          const canonical = canonicalAsset(input, await this.dependencies.resolveAsset(input.assetId))
          if (!canonical) return diagnostic(node, 'image_editor_source_stale', 'An image asset is unavailable.')
          resolved.push(canonical)
          continue
        }
        if (input.kind === 'generation_artifact') {
          const artifact = await authoritativeGenerationArtifact(this.dependencies, workflow, node, input)
          const canonical = artifact ? canonicalGenerationArtifact(input, artifact) : undefined
          if (!canonical) {
            return diagnostic(node, 'image_editor_source_stale', 'The selected image artifact is stale or unavailable.')
          }
          if (canonical.kind === 'asset') {
            const asset = await this.dependencies.resolveAsset(canonical.assetId)
            if (
              !asset ||
              asset.contentHash !== canonical.contentHash ||
              asset.contentIdentity !== canonical.contentIdentity
            ) {
              return diagnostic(node, 'image_editor_source_stale', 'The adopted image asset is stale or unavailable.')
            }
          }
          resolved.push(canonical)
          continue
        }
        const artifact = await authoritativeLegacyArtifact(this.dependencies, workflow, node, input)
        if (!artifact) {
          return diagnostic(node, 'image_editor_source_stale', 'The legacy image artifact is stale or unavailable.')
        }
        resolved.push(
          Object.freeze({
            kind: 'legacy_artifact',
            legacyArtifactId: artifact.id,
            contentIdentity: artifact.contentIdentity,
            contentHash: artifact.contentHash,
            role: input.role,
            order: input.order,
          }),
        )
      } catch {
        return diagnostic(node, 'image_editor_source_stale', 'An image editor input is stale or unavailable.')
      }
    }
    return Object.freeze({ ok: true, inputs: Object.freeze(resolved) })
  }
}
