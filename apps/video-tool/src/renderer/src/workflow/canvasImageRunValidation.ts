import type { ImageProviderProfilePublicDto } from '@hoodmagic/image-core'
import {
  validateWorkflowConnection,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowImageArtifactPublicSnapshot,
  type WorkflowImageNodeRun,
  type WorkflowNodeRun,
} from '@hoodmagic/video-core'

import type { ImageGenerationNodeViewDto } from '../../../shared/video'
import { safeCanvasImageSnapshot } from './canvasModelInternals'
import { hasAvailableV2ImageSelection } from './imageGenerationState'

export type ImageGenerationDraftIssueCode =
  | 'image_profile_missing'
  | 'image_profile_disabled'
  | 'image_profile_unconfigured'
  | 'image_model_missing'
  | 'image_model_disabled'
  | 'image_prompt_required'
  | 'image_reference_invalid'
  | 'image_reference_unsupported'
  | 'image_reference_limit'
  | 'image_size_unsupported'
  | 'image_quality_unsupported'
  | 'image_format_unsupported'
  | 'image_count_unsupported'
  | 'image_active_run'

export type ImageGenerationDraftValidation = Readonly<{
  ok: boolean
  issues: readonly Readonly<{
    code: ImageGenerationDraftIssueCode
    current?: number
    maximum?: number
  }>[]
  orderedReferenceEdgeIds: readonly string[]
}>

export type ImageRunRetryIssueCode = Exclude<
  ImageGenerationDraftIssueCode,
  'image_reference_invalid' | 'image_active_run'
>

export type ImageRunRetryValidation = Readonly<{
  ok: boolean
  issues: readonly Readonly<{
    code: ImageRunRetryIssueCode
    current?: number
    maximum?: number
  }>[]
}>

const terminalRunStatuses = new Set<WorkflowNodeRun['status']>([
  'succeeded',
  'failed',
  'cancelled',
  'expired',
  'interrupted',
])

const hasSafeImageSnapshot = (artifact: WorkflowImageArtifactPublicSnapshot): boolean => {
  try {
    safeCanvasImageSnapshot(artifact)
    return true
  } catch {
    return false
  }
}

const exactImageRunOutput = (
  workflow: WorkflowDocument,
  runs: readonly WorkflowNodeRun[],
  runId: string,
  outputId: string,
  artifactId?: string,
):
  | Readonly<{
      run: WorkflowImageNodeRun
      output: NonNullable<WorkflowImageNodeRun['output']>['artifacts'][number]
    }>
  | undefined => {
  const run = runs.find(
    (candidate): candidate is WorkflowImageNodeRun =>
      candidate.mediaKind === 'image' &&
      candidate.workflowId === workflow.id &&
      candidate.id === runId &&
      candidate.status === 'succeeded' &&
      candidate.output !== undefined,
  )
  const outputs =
    run?.output?.artifacts.filter(
      (output) =>
        output.source.workflowId === workflow.id &&
        output.source.runId === runId &&
        output.source.outputId === outputId &&
        (artifactId === undefined || output.source.artifactId === artifactId),
    ) ?? []
  const output = outputs.length === 1 ? outputs[0] : undefined
  if (
    !run ||
    !output ||
    workflow.nodes.find((node) => node.id === run.nodeId)?.type !== 'image_generation' ||
    output.source.artifactId !== output.snapshot.id ||
    output.source.outputId !== output.snapshot.outputId ||
    output.contentHash !== output.snapshot.contentHash ||
    output.snapshot.taskId !== run.taskId ||
    !hasSafeImageSnapshot(output.snapshot)
  ) {
    return undefined
  }
  return { run, output }
}

const isValidImageDraftReference = (
  workflow: WorkflowDocument,
  edge: WorkflowEdge,
  runs: readonly WorkflowNodeRun[],
  imageGenerationViews?: ReadonlyMap<string, ImageGenerationNodeViewDto>,
): boolean => {
  if (!validateWorkflowConnection(workflow, edge).ok) {
    return false
  }
  const source = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
  if (source?.type === 'image_asset') {
    return source.data.status === 'Active' && Boolean(source.data.assetId?.trim())
  }
  if (source?.type === 'image_generation') {
    if (hasAvailableV2ImageSelection(imageGenerationViews?.get(source.id), source.id)) {
      return true
    }
    const { selectedRunId, selectedOutputId, sourceAsset } = source.data
    if (!selectedRunId?.trim() || !selectedOutputId?.trim()) {
      return Boolean(sourceAsset?.assetId.trim() && sourceAsset.status === 'Active')
    }
    const selected = exactImageRunOutput(workflow, runs, selectedRunId, selectedOutputId)
    return selected?.run.nodeId === source.id
  }
  if (source?.type !== 'image_result') {
    return false
  }
  if ('binding' in source.data) {
    const binding = source.data.binding
    const view = imageGenerationViews?.get(binding.sourceNodeId)
    const ownerRun = view?.runs.find(
      (run) =>
        run.id === binding.runId &&
        run.nodeId === binding.sourceNodeId &&
        run.mediaKind === 'image' &&
        run.status === 'succeeded',
    )
    return Boolean(
      ownerRun?.artifactIds.includes(binding.artifactId) &&
        view?.artifacts.some(
          (artifact) =>
            artifact.id === binding.artifactId &&
            artifact.runId === binding.runId &&
            artifact.nodeId === binding.sourceNodeId &&
            artifact.mediaKind === 'image' &&
            artifact.availability === 'available',
        ),
    )
  }
  if (!hasSafeImageSnapshot(source.data.snapshot) || source.data.source.artifactId !== source.data.snapshot.id) {
    return false
  }
  if (source.data.source.kind === 'image_artifact') {
    return true
  }
  const pinned = exactImageRunOutput(
    workflow,
    runs,
    source.data.source.runId,
    source.data.source.outputId,
    source.data.source.artifactId,
  )
  return Boolean(
    pinned &&
      source.data.source.workflowId === workflow.id &&
      pinned.output.snapshot.contentHash === source.data.snapshot.contentHash,
  )
}

export const validateImageGenerationDraft = (
  workflow: WorkflowDocument,
  nodeId: string,
  runs: readonly WorkflowNodeRun[],
  profiles: readonly ImageProviderProfilePublicDto[],
  imageGenerationViews?: ReadonlyMap<string, ImageGenerationNodeViewDto>,
): ImageGenerationDraftValidation => {
  const issues: Array<ImageGenerationDraftValidation['issues'][number]> = []
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
  const imageNode = node?.type === 'image_generation' ? node : undefined
  const profile = imageNode
    ? profiles.find((candidate) => candidate.id === imageNode.data.providerProfileId)
    : undefined
  if (!profile) {
    issues.push({ code: 'image_profile_missing' })
  } else {
    if (!profile.enabled) {
      issues.push({ code: 'image_profile_disabled' })
    }
    if (!profile.hasApiKey) {
      issues.push({ code: 'image_profile_unconfigured' })
    }
  }
  const model =
    profile && imageNode
      ? profile.modelConfigs.find((candidate) => candidate.id === imageNode.data.modelConfigId)
      : undefined
  if (profile && !model) {
    issues.push({ code: 'image_model_missing' })
  } else if (model && !model.enabled) {
    issues.push({ code: 'image_model_disabled' })
  }

  const promptEdges = workflow.edges.filter((edge) => edge.targetNodeId === nodeId && edge.targetHandle === 'prompt')
  const promptNode = workflow.nodes.find((candidate) => candidate.id === promptEdges[0]?.sourceNodeId)
  const connectedPrompt =
    promptNode?.type === 'prompt'
      ? promptNode.data.text.trim()
      : promptNode?.type === 'text_generation'
        ? (promptNode.data.documentText ?? promptNode.data.output ?? '').trim()
        : ''
  const layerPromptOptional = profile?.adapterKind === 'volcengine-ark-images' && ['doubao-seedream-5-0-pro-260628','doubao-seedream-5-0-flash-260915'].includes(model?.upstreamModel ?? '') && imageNode?.data.advancedOptions?.layerDecomposition === true && workflow.edges.filter(edge => edge.targetNodeId === nodeId && edge.targetHandle === 'referenceImages').length + (imageNode.data.sourceAsset ? 1 : 0) === 1
  const servicePromptOptional = profile?.adapterKind === 'kling-images' && ['image-expand', 'subject-completion'].includes(model?.upstreamModel ?? '') && workflow.edges.filter(edge => edge.targetNodeId === nodeId && edge.targetHandle === 'referenceImages').length + (imageNode?.data.sourceAsset ? 1 : 0) === 1
  const forbidsPrompt = profile?.adapterKind === 'kling-images' && model?.upstreamModel === 'subject-completion'
  if (forbidsPrompt && (connectedPrompt || imageNode?.data.prompt?.trim())) issues.push({ code: 'image_prompt_required' })
  if (!layerPromptOptional && !servicePromptOptional && (
    !imageNode ||
    (promptEdges.length === 0
      ? !imageNode.data.prompt?.trim()
      : promptEdges.length !== 1 || promptEdges[0]?.sourceHandle !== 'text' || !connectedPrompt)
  )) {
    issues.push({ code: 'image_prompt_required' })
  }

  const referenceEdges = workflow.edges
    .filter((edge) => edge.targetNodeId === nodeId && edge.targetHandle === 'referenceImages')
    .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))
  if (referenceEdges.some((edge) => !isValidImageDraftReference(workflow, edge, runs, imageGenerationViews))) {
    issues.push({ code: 'image_reference_invalid' })
  }
  const referenceCount = referenceEdges.length + (imageNode?.data.sourceAsset ? 1 : 0)
  if (model && referenceCount > 0 && !model.capabilities.referenceImage) {
    issues.push({ code: 'image_reference_unsupported' })
  }
  if (model && referenceCount > model.maxReferenceImages) {
    issues.push({
      code: 'image_reference_limit',
      current: referenceCount,
      maximum: model.maxReferenceImages,
    })
  }
  if (imageNode && model) {
    if (!model.supportedSizes.includes(imageNode.data.size)) {
      issues.push({ code: 'image_size_unsupported' })
    }
    if (model.supportedQualities.length > 0 && !model.supportedQualities.includes(imageNode.data.quality)) {
      issues.push({ code: 'image_quality_unsupported' })
    }
    if (model.supportedFormats.length > 0 && !model.supportedFormats.includes(imageNode.data.outputFormat)) {
      issues.push({ code: 'image_format_unsupported' })
    }
    if (
      !Number.isSafeInteger(imageNode.data.count) ||
      imageNode.data.count < 1 ||
      imageNode.data.count > model.maxOutputCount
    ) {
      issues.push({
        code: 'image_count_unsupported',
        current: imageNode.data.count,
        maximum: model.maxOutputCount,
      })
    }
  }
  if (
    runs.some((run) => run.workflowId === workflow.id && run.nodeId === nodeId && !terminalRunStatuses.has(run.status))
  ) {
    issues.push({ code: 'image_active_run' })
  }

  return {
    ok: issues.length === 0,
    issues,
    orderedReferenceEdgeIds: referenceEdges.map((edge) => edge.id),
  }
}

export const validateImageRunRetryConfiguration = (
  run: WorkflowImageNodeRun,
  profiles: readonly ImageProviderProfilePublicDto[],
): ImageRunRetryValidation => {
  const issues: Array<ImageRunRetryValidation['issues'][number]> = []
  const snapshot = run.inputSnapshot
  const profile = profiles.find((candidate) => candidate.id === snapshot.providerProfileId)
  if (!profile) {
    issues.push({ code: 'image_profile_missing' })
  } else {
    if (!profile.enabled) {
      issues.push({ code: 'image_profile_disabled' })
    }
    if (!profile.hasApiKey) {
      issues.push({ code: 'image_profile_unconfigured' })
    }
  }
  const model = profile?.modelConfigs.find((candidate) => candidate.id === snapshot.modelConfigId)
  if (profile && !model) {
    issues.push({ code: 'image_model_missing' })
  } else if (model && !model.enabled) {
    issues.push({ code: 'image_model_disabled' })
  }
  const servicePromptOptional = profile?.adapterKind === 'kling-images' && ['image-expand', 'subject-completion'].includes(model?.upstreamModel ?? '') && snapshot.references.length === 1
  if ((!snapshot.prompt.trim() && !servicePromptOptional) || (model?.upstreamModel === 'subject-completion' && profile?.adapterKind === 'kling-images' && snapshot.prompt.trim())) {
    issues.push({ code: 'image_prompt_required' })
  }
  if (model && snapshot.references.length > 0 && !model.capabilities.referenceImage) {
    issues.push({ code: 'image_reference_unsupported' })
  }
  if (model && snapshot.references.length > model.maxReferenceImages) {
    issues.push({
      code: 'image_reference_limit',
      current: snapshot.references.length,
      maximum: model.maxReferenceImages,
    })
  }
  if (model && !model.supportedSizes.includes(snapshot.size)) {
    issues.push({ code: 'image_size_unsupported' })
  }
  if (model && model.supportedQualities.length > 0 && !model.supportedQualities.includes(snapshot.quality)) {
    issues.push({ code: 'image_quality_unsupported' })
  }
  if (model && model.supportedFormats.length > 0 && !model.supportedFormats.includes(snapshot.outputFormat)) {
    issues.push({ code: 'image_format_unsupported' })
  }
  if (model && (!Number.isSafeInteger(snapshot.count) || snapshot.count < 1 || snapshot.count > model.maxOutputCount)) {
    issues.push({
      code: 'image_count_unsupported',
      current: snapshot.count,
      maximum: model.maxOutputCount,
    })
  }
  return { ok: issues.length === 0, issues }
}
