import {
  type GenerationArtifact,
  type GenerationSelection,
  generationArtifactOrigin,
  generationRunPurpose,
} from '@hoodmagic/generation-core'
import { compareWorkflowReferenceEdges, type WorkflowDocument, type WorkflowNodeRun } from '@hoodmagic/video-core'

import type { AuthoritativeImageAssetInput } from './ImageGenerationRequestPreparer'
import type { DurableImageArtifactBinding } from './ImageGenerationRequestPreparerSnapshot'

export type CompiledImageGenerationInput = Readonly<{
  prompt: string
  mode:
    | Readonly<{ type: 'text_to_image' }>
    | Readonly<{ type: 'video_to_image'; videoInputReceipt: string }>
    | Readonly<{
        type: 'image_to_image'
        input: DurableImageArtifactBinding
        additionalInputs?: readonly DurableImageArtifactBinding[]
      }>
}>

export type ImageGenerationInputCompilerDependencies = Readonly<{
  generation: Readonly<{
    getRun(runId: string): Promise<import('@hoodmagic/generation-core').GenerationRun | undefined>
    getSelection(workflowId: string, nodeId: string): Promise<GenerationSelection | undefined>
    getArtifacts(runId: string): Promise<readonly GenerationArtifact[]>
  }>
  legacyRuns: Readonly<{
    getRun(workflowId: string, runId: string): Promise<WorkflowNodeRun>
  }>
  resolveAsset(assetId: string): Promise<AuthoritativeImageAssetInput | undefined>
  resolveActiveText(workflowId: string, nodeId: string): Promise<string | undefined>
}>

const requireHash = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) {
    throw new TypeError(`${label} content hash is invalid.`)
  }
  return value
}

const requireContentIdentity = (contentIdentity: string, contentHash: string, label: string): string => {
  if (contentIdentity !== `sha256:${contentHash}`) {
    throw new TypeError(`${label} content identity is invalid.`)
  }
  return contentIdentity
}

const generationBinding = (artifact: GenerationArtifact): DurableImageArtifactBinding => {
  const origin = generationArtifactOrigin(artifact)
  if (origin !== 'provider_generation' && origin !== 'transferred_generation') {
    throw new TypeError(`Generation artifact ${artifact.id} is not generated material.`)
  }
  const contentHash = requireHash(
    artifact.metadata.contentHash ?? artifact.metadata.sha256,
    `Generation artifact ${artifact.id}`,
  )
  return Object.freeze({
    kind: 'generation_artifact',
    origin,
    artifactId: artifact.id,
    runId: artifact.runId,
    contentIdentity: requireContentIdentity(
      artifact.contentIdentity,
      contentHash,
      `Generation artifact ${artifact.id}`,
    ),
    contentHash,
  })
}

const assetBindingFromUploadedArtifact = (artifact: GenerationArtifact): DurableImageArtifactBinding => {
  const assetId = artifact.metadata.assetId
  const contentHash = requireHash(artifact.metadata.contentHash, `Uploaded image artifact ${artifact.id}`)
  if (typeof assetId !== 'string' || !assetId.trim()) {
    throw new TypeError(`Uploaded image artifact ${artifact.id} has no asset identity.`)
  }
  return Object.freeze({
    kind: 'asset',
    origin: 'uploaded_asset',
    assetId,
    contentIdentity: requireContentIdentity(
      artifact.contentIdentity,
      contentHash,
      `Uploaded image artifact ${artifact.id}`,
    ),
    contentHash,
  })
}

const bindingForArtifact = (artifact: GenerationArtifact): DurableImageArtifactBinding =>
  generationArtifactOrigin(artifact) === 'uploaded_asset'
    ? assetBindingFromUploadedArtifact(artifact)
    : generationBinding(artifact)

export class ImageGenerationInputCompiler {
  constructor(private readonly dependencies: ImageGenerationInputCompilerDependencies) {}

  async compile(workflow: WorkflowDocument, nodeId: string, promptPolicy: 'required' | 'optional' | 'none' = 'required'): Promise<CompiledImageGenerationInput> {
    const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
    if (!node || node.type !== 'image_generation') {
      throw new TypeError(`Image generation node not found: ${nodeId}`)
    }
    const promptEdge = workflow.edges.find((edge) => edge.targetNodeId === nodeId && edge.targetHandle === 'prompt')
    const promptNode = promptEdge
      ? workflow.nodes.find((candidate) => candidate.id === promptEdge.sourceNodeId)
      : undefined
    const connectedPrompt =
      promptNode?.type === 'prompt'
        ? promptNode.data.text
        : promptNode?.type === 'text_generation'
          ? await this.dependencies.resolveActiveText(workflow.id, promptNode.id)
          : undefined
    const prompt = connectedPrompt?.trim() || node.data.prompt?.trim() || ''

    const references: DurableImageArtifactBinding[] = []
    if (node.data.sourceAsset) {
      references.push(await this.compileEmbeddedAsset(node.data.sourceAsset.assetId))
    }
    const referenceEdges = workflow.edges
      .filter((edge) => edge.targetNodeId === nodeId && edge.targetHandle === 'referenceImages')
      .sort(compareWorkflowReferenceEdges)
    for (const edge of referenceEdges) {
      const source = workflow.nodes.find((candidate) => candidate.id === edge.sourceNodeId)
      if (!source) throw new TypeError(`Image reference source ${edge.sourceNodeId} is missing.`)
      if (source.type === 'image_asset') {
        references.push(await this.compileEmbeddedAsset(source.data.assetId))
      } else if (source.type === 'image_result') {
        if ('binding' in source.data) {
          references.push(
            await this.compilePinnedGenerationArtifact(
              workflow,
              source.data.binding.sourceNodeId,
              source.data.binding.runId,
              source.data.binding.artifactId,
            ),
          )
        } else {
          const snapshotContentHash = source.data.snapshot.contentHash
          const snapshotContentIdentity = source.data.snapshot.contentIdentity
          const contentHash = requireHash(snapshotContentHash, `Image result ${source.id}`)
          references.push({
            kind: 'legacy_artifact',
            legacyArtifactId: source.data.snapshot.id,
            contentIdentity: requireContentIdentity(
              snapshotContentIdentity as string,
              contentHash,
              `Image result ${source.id}`,
            ),
            contentHash,
          })
        }
      } else if (source.type === 'image_generation') {
        const binding = edge.binding
        if (binding?.mode === 'pinned') {
          if (binding.sourceNodeId !== source.id) {
            throw new TypeError(`Pinned image reference ${edge.id} belongs to a different source node.`)
          }
          const pinned = await this.compilePinnedGenerationArtifact(
            workflow,
            source.id,
            binding.runId,
            binding.artifactId,
          )
          if (binding.contentIdentity !== undefined && binding.contentIdentity !== pinned.contentIdentity) {
            throw new TypeError(`Pinned image reference ${edge.id} has a changed content identity.`)
          }
          references.push(pinned)
        } else {
          references.push(await this.compileGeneratedNode(workflow, source.id))
        }
      } else {
        throw new TypeError(`Node ${source.id} cannot provide an image generation reference.`)
      }
    }

    if (promptPolicy === 'none' && prompt) throw new TypeError('This image service does not accept a prompt.')
    if (promptPolicy !== 'required' && references.length !== 1) throw new TypeError('This image operation requires exactly one reference.')
    if (!prompt && promptPolicy === 'required') throw new TypeError('Workflow image generation requires one non-empty prompt.')
    const videoInputReceipt = node.data.advancedOptions?.videoInputReceipt
    if(videoInputReceipt){
      if(references.length || node.data.functionMode === 'image_editor')throw new TypeError('Video-to-image cannot mix image references or editor inputs.')
      return Object.freeze({prompt,mode:Object.freeze({type:'video_to_image',videoInputReceipt})})
    }
    if (references.length === 0) return Object.freeze({ prompt, mode: Object.freeze({ type: 'text_to_image' }) })
    const [input, ...additionalInputs] = references
    if (!input) throw new TypeError('Image generation reference compilation produced no primary input.')
    return Object.freeze({
      prompt,
      mode: Object.freeze({
        type: 'image_to_image',
        input,
        ...(additionalInputs.length > 0 ? { additionalInputs: Object.freeze(additionalInputs) } : {}),
      }),
    })
  }

  private async compileEmbeddedAsset(assetId: string): Promise<DurableImageArtifactBinding> {
    const asset = await this.dependencies.resolveAsset(assetId)
    if (
      !asset ||
      asset.id !== assetId ||
      asset.assetType !== 'Image' ||
      asset.status !== 'Active' ||
      !asset.contentIdentity.trim()
    ) {
      throw new TypeError(`Image asset ${assetId} is stale or unavailable.`)
    }
    const contentHash = requireHash(asset.contentHash, `Image asset ${assetId}`)
    return Object.freeze({
      kind: 'asset',
      origin: 'uploaded_asset',
      assetId,
      contentIdentity: requireContentIdentity(asset.contentIdentity, contentHash, `Image asset ${assetId}`),
      contentHash,
    })
  }

  private async compileGeneratedNode(workflow: WorkflowDocument, nodeId: string): Promise<DurableImageArtifactBinding> {
    const selection = await this.dependencies.generation.getSelection(workflow.id, nodeId)
    if (selection?.availability === 'available' && selection.runId && selection.artifactId) {
      return this.compilePinnedGenerationArtifact(workflow, nodeId, selection.runId, selection.artifactId)
    }

    const source = workflow.nodes.find((candidate) => candidate.id === nodeId)
    if (source?.type !== 'image_generation' || !source.data.selectedRunId || !source.data.selectedOutputId) {
      throw new TypeError(`Image generation node ${nodeId} has no active artifact.`)
    }
    const run = await this.dependencies.legacyRuns.getRun(workflow.id, source.data.selectedRunId)
    if (run.mediaKind !== 'image') {
      throw new TypeError(`Legacy image output for node ${nodeId} is stale or unavailable.`)
    }
    const output = run.output?.artifacts.find((candidate) => candidate.source.outputId === source.data.selectedOutputId)
    if (
      run.status !== 'succeeded' ||
      run.nodeId !== nodeId ||
      !output ||
      output.source.workflowId !== workflow.id ||
      output.source.runId !== run.id
    ) {
      throw new TypeError(`Legacy image output for node ${nodeId} is stale or unavailable.`)
    }
    const contentHash = requireHash(output.contentHash, `Legacy image output ${output.source.outputId}`)
    const contentIdentity = output.snapshot.contentIdentity
    return Object.freeze({
      kind: 'legacy_artifact',
      legacyArtifactId: output.source.artifactId,
      contentIdentity: requireContentIdentity(
        contentIdentity as string,
        contentHash,
        `Legacy image output ${output.source.outputId}`,
      ),
      contentHash,
    })
  }

  private async compilePinnedGenerationArtifact(
    workflow: WorkflowDocument,
    sourceNodeId: string,
    runId: string,
    artifactId: string,
  ): Promise<DurableImageArtifactBinding> {
    const run = await this.dependencies.generation.getRun(runId)
    const artifact = (await this.dependencies.generation.getArtifacts(runId)).find(
      (candidate) => candidate.id === artifactId,
    )
    if (
      !run ||
      run.id !== runId ||
      run.mediaKind !== 'image' ||
      run.status !== 'succeeded' ||
      run.workflowId !== workflow.id ||
      run.nodeId !== sourceNodeId ||
      !run.artifactIds.includes(artifactId) ||
      !artifact ||
      artifact.runId !== runId ||
      artifact.workflowId !== workflow.id ||
      artifact.nodeId !== sourceNodeId ||
      artifact.mediaKind !== 'image' ||
      artifact.availability !== 'available' ||
      (generationArtifactOrigin(artifact) !== 'uploaded_asset' &&
        generationRunPurpose(run) !==
          (generationArtifactOrigin(artifact) === 'transferred_generation' ? 'result_transfer' : 'generation'))
    ) {
      throw new TypeError(`Active image artifact for node ${sourceNodeId} is stale or unavailable.`)
    }
    return bindingForArtifact(artifact)
  }
}
