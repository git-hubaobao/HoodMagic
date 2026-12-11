import type { GenerationRun } from '@hoodmagic/generation-core'
import type { WorkflowDocument, WorkflowImageGenerationNode, WorkflowImageInvocationInput } from '@hoodmagic/video-core'

import type { ImageGenerationArtifactBindingDto, VideoToolApi } from '../../../../../shared/video'
import type { ImageMaskEditorSubmission } from '../../../components/generation/ImageMaskEditor'
import { createCanvasRunCommandId } from '../../../workflow/canvasWorkflowLoader'
import type { ImageEditorSourceBinding } from '../../../components/workflow/imageEditorSourceBinding'
import { type CommitCanvasDocument, replaceCanvasNodeBatch } from '../application/canvasSemanticOperations'

type CanvasMaskedImageEditV2Api = Pick<
  VideoToolApi,
  'persistImageGenerationInput' | 'preflightCanvasNodeGeneration' | 'startCanvasNodeGeneration'
>

type CanvasMaskedImageEditV2SubmissionOptions = Readonly<{
  api: CanvasMaskedImageEditV2Api
  commitDocument: CommitCanvasDocument
  flushCanvasWorkflow: () => Promise<WorkflowDocument>
  maskedEditFailed: string
  nodeId: string
  readWorkflow: () => WorkflowDocument
  sourceBinding: ImageEditorSourceBinding
  submission: ImageMaskEditorSubmission
}>

const canvasInvocationInput = (
  binding: ImageGenerationArtifactBindingDto,
  role: WorkflowImageInvocationInput['role'],
  order: number,
): WorkflowImageInvocationInput => {
  if (binding.kind === 'managed_input') {
    return {
      kind: 'managed_input',
      role,
      order,
      inputId: binding.inputId,
      contentHash: binding.contentHash,
      contentIdentity: binding.contentIdentity,
      mimeType: binding.mimeType,
      width: binding.width,
      height: binding.height,
      sizeBytes: binding.sizeBytes,
    }
  }
  if (binding.kind === 'asset') {
    return {
      kind: 'asset',
      role,
      order,
      assetId: binding.assetId,
      contentIdentity: binding.contentIdentity,
    }
  }
  if (binding.kind === 'legacy_artifact') {
    return {
      kind: 'legacy_artifact',
      role,
      order,
      legacyArtifactId: binding.legacyArtifactId,
      contentIdentity: binding.contentIdentity,
      contentHash: binding.contentHash,
    }
  }
  return {
    kind: 'generation_artifact',
    role,
    order,
    artifactId: binding.artifactId,
    runId: binding.runId,
    contentIdentity: binding.contentIdentity,
    contentHash: binding.contentHash,
  }
}

/** Persists a Canvas image-editor invocation before submitting its identity-only generation command. */
export const submitCanvasMaskedImageEditV2 = async ({
  api,
  commitDocument,
  flushCanvasWorkflow,
  maskedEditFailed,
  nodeId,
  readWorkflow,
  sourceBinding,
  submission,
}: CanvasMaskedImageEditV2SubmissionOptions): Promise<GenerationRun> => {
  const source = sourceBinding.maskSource
  const [imageBinding, maskBinding] = await Promise.all([
    source.kind === 'binding'
      ? Promise.resolve(source.binding)
      : api.persistImageGenerationInput({ kind: 'asset', assetId: source.assetId }),
    api.persistImageGenerationInput({
      kind: 'bytes',
      bytes: submission.maskBytes,
      expectedMimeType: 'image/png',
    }),
  ])
  const current = readWorkflow()
  const currentNode = current.nodes.find(
    (candidate): candidate is WorkflowImageGenerationNode =>
      candidate.id === nodeId && candidate.type === 'image_generation',
  )
  if (!currentNode) throw new Error(maskedEditFailed)
  const { editSizeOverride: _previousEditSizeOverride, ...imageData } = currentNode.data
  const submittedParameters = submission.parameters
  const finalEditSizeOverride = submission.sizeOverride ?? submittedParameters?.editSizeOverride
  const replacement: WorkflowImageGenerationNode = {
    ...currentNode,
    data: {
      ...imageData,
      ...(submittedParameters
        ? {
            providerProfileId: submittedParameters.providerProfileId,
            modelConfigId: submittedParameters.modelConfigId,
            size: submittedParameters.size,
            quality: submittedParameters.quality,
            outputFormat: submittedParameters.outputFormat,
            ...(submittedParameters.aspectRatio ? { aspectRatio: submittedParameters.aspectRatio } : {}),
            ...(submittedParameters.resolutionTier ? { resolutionTier: submittedParameters.resolutionTier } : {}),
          }
        : {}),
      prompt: submission.prompt,
      count: 1,
      functionMode: 'image_editor',
      invocationInputs: [
        // Main stages uploaded bytes to prove their content identity. Keep the
        // original asset identity so Main can verify it again against the frozen source.
        source.kind === 'local_asset'
          ? {
              kind: 'asset',
              role: 'image',
              order: 0,
              assetId: source.assetId,
              contentIdentity: imageBinding.contentIdentity,
            }
          : canvasInvocationInput(imageBinding, 'image', 0),
        canvasInvocationInput(maskBinding, 'mask', 1),
      ],
      imageEditorSource: {
        sourceNodeId: sourceBinding.sourceNodeId,
        ...(sourceBinding.edgeId ? { edgeId: sourceBinding.edgeId } : {}),
        ...(sourceBinding.runId ? { runId: sourceBinding.runId } : {}),
        ...(sourceBinding.artifactId ? { artifactId: sourceBinding.artifactId } : {}),
        ...(sourceBinding.assetId ? { assetId: sourceBinding.assetId } : {}),
      },
      ...(finalEditSizeOverride ? { editSizeOverride: finalEditSizeOverride } : {}),
    },
  }
  const next = {
    ...current,
    nodes: current.nodes.map((candidate) => (candidate.id === nodeId ? replacement : candidate)),
  }
  if (!commitDocument(next, replaceCanvasNodeBatch(current, next, [nodeId]))) {
    throw new Error(maskedEditFailed)
  }

  const acknowledged = await flushCanvasWorkflow()
  const identity = {
    workflowId: acknowledged.id,
    nodeId,
    expectedWorkflowRevision: acknowledged.revision,
  } as const
  const preflight = await api.preflightCanvasNodeGeneration(identity)
  if (!preflight.ok) {
    const diagnostic = preflight.diagnostics[0]
    throw Object.assign(new Error(diagnostic?.message ?? maskedEditFailed), {
      code: diagnostic?.code ?? 'canvas_generation_preflight_failed',
    })
  }
  return api.startCanvasNodeGeneration({
    commandId: createCanvasRunCommandId(),
    ...identity,
  })
}
