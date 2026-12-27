import { sanitizeWorkflowImageAdvancedOptions as sanitizeImageAdvancedOptions, type WorkflowImageAdvancedOptions as ImageAdvancedOptions } from './workflowImageAdvancedOptions'
import { isWorkflowPluginData } from './workflowCanvasPlugin'
import { sanitizeStoryboardSourceData, sanitizeStoryboardOverrides } from './workflowStoryboard'
import { isDocumentSourceType, sanitizeDocumentSourceData } from './workflowDocumentSource'
import { sanitizeEditSequence } from './editSequence'
import { sanitizeLocalMediaRecipe } from './localMediaRecipe'
import type { VideoGenerationMode } from './shared/types/videoGeneration'
import type {
  WorkflowEmbeddedAsset,
  WorkflowImageGenerationNode,
  WorkflowImageResultNode,
  WorkflowNode,
  WorkflowReferenceAssetNode,
  WorkflowVideoGenerationNode,
} from './shared/types/workflow'
import { parseVideoOperationParameters, VIDEO_OPERATION_PARAMETER_KEYS } from './videoOperationParameters'
import { sanitizeWorkflowCompatibilityNode } from './workflowArchiveNode'
import { sanitizeWorkflowAudioGenerationNode } from './workflowAudioGenerationNodeSanitizer'
import { sanitizeWorkflowAudioResultNode } from './workflowAudioResult'
import { MAX_WORKFLOW_IMAGE_GENERATION_REFERENCES } from './workflowDocument'
import { sanitizeWorkflowEdge } from './workflowEdge'
import { sanitizeWorkflowFrameInputs } from './workflowFrameInputs'
import { isWorkflowGenerationNodeLabelMode, normalizeWorkflowGenerationNodeLabel } from './workflowGenerationNodeLabel'
import { sanitizeImageEditorSource } from './workflowImageEditorSourceSanitizer'
import { sanitizeWorkflowImageInvocationInputs } from './workflowImageInvocationInputSanitizer'
import { sanitizeImportedResultNode, sanitizeImportedSelection } from './workflowImportedResult'
import { workflowLimits } from './workflowPolicy'
import { sanitizeWorkflowRecipeReferenceAssets } from './workflowRecipeReferenceAsset'
import {
  hasExactKeys,
  hasOwn,
  imageSourceMatchesSnapshot,
  isBoundedString,
  isNonBlankString,
  isRecord,
  isSafeImageStableValue,
  isSafeIntegerAtLeast,
  sanitizeEmbeddedAsset,
  sanitizeImageArtifactSnapshot,
  sanitizeImageArtifactSource,
  sanitizeLegacyImageArtifactSnapshot,
  sanitizePersistedSelection,
  sanitizePosition,
  sanitizeVideoRunOutput,
} from './workflowSanitizerPrimitives'
import { sanitizeWorkflowTextGenerationNode } from './workflowTextGenerationSanitizer'
import { sanitizeWorkflowTransferRecipe, type WorkflowTransferRecipeState } from './workflowTransferRecipe'
import { isVideoGenerationMode } from './workflowVideoGenerationMode'

const fixedImageSizePattern = /^[1-9]\d{0,4}x[1-9]\d{0,4}$/u
const validatedEmbeddedAsset = (value: unknown): WorkflowEmbeddedAsset =>
  sanitizeEmbeddedAsset(value) as WorkflowEmbeddedAsset
export type SanitizedWorkflowNode =
  | { node: WorkflowNode }
  | { code: 'invalid_node' | 'invalid_image_node' | 'invalid_image_artifact_source' }
export const sanitizeWorkflowNodeValue = (value: unknown): SanitizedWorkflowNode =>
  sanitizeWorkflowNodeWithTransferRecipe(value)

const sanitizeWorkflowNodeWithTransferRecipe = (
  value: unknown,
  acceptedTransferRecipe?: WorkflowTransferRecipeState,
): SanitizedWorkflowNode => {
  if (isRecord(value) && value.type === 'video_generation' && isRecord(value.data) && hasOwn(value.data, 'storyboardInput')) {
    const input = value.data.storyboardInput
    if (!isRecord(input) || !hasExactKeys(input, ['overrides'], ['localDraft', 'retainedSnapshotId', 'source', 'bindingPolicyVersion']) || input.bindingPolicyVersion !== undefined && input.bindingPolicyVersion !== 1) return { code: 'invalid_node' }
    const overrides = sanitizeStoryboardOverrides(input.overrides)
    if (!overrides || input.retainedSnapshotId !== undefined && !isNonBlankString(input.retainedSnapshotId, 256)) return { code: 'invalid_node' }
    if (input.source !== undefined && (!isRecord(input.source) || !hasExactKeys(input.source, ['bookId', 'rowId']) || !isNonBlankString(input.source.bookId, 256) || !isNonBlankString(input.source.rowId, 256))) return { code: 'invalid_node' }
    const source = isRecord(input.source) ? { bookId: input.source.bookId as string, rowId: input.source.rowId as string } : undefined
    let localDraft: WorkflowVideoGenerationNode['data'] | undefined
    if (input.localDraft !== undefined) {
      if (!isRecord(input.localDraft) || hasOwn(input.localDraft, 'storyboardInput')) return { code: 'invalid_node' }
      const original = sanitizeWorkflowNodeWithTransferRecipe({ ...value, data: input.localDraft })
      if (!('node' in original) || original.node.type !== 'video_generation') return { code: 'invalid_node' }
      localDraft = original.node.data
    }
    const { storyboardInput: _input, ...data } = value.data
    const parsed = sanitizeWorkflowNodeWithTransferRecipe({ ...value, data }, acceptedTransferRecipe)
    if (!('node' in parsed) || parsed.node.type !== 'video_generation') return parsed
    return { node: { ...parsed.node, data: { ...parsed.node.data, storyboardInput: { overrides, ...(input.bindingPolicyVersion === 1 ? { bindingPolicyVersion: 1 as const } : {}), ...(source ? { source } : {}), ...(localDraft ? { localDraft } : {}), ...(typeof input.retainedSnapshotId === 'string' ? { retainedSnapshotId: input.retainedSnapshotId } : {}) } } } }
  }
  if (isRecord(value) && value.type === 'compatibility') {
    const node = sanitizeWorkflowCompatibilityNode(value)
    return node ? { node } : { code: 'invalid_node' }
  }
  if (isRecord(value) && hasOwn(value, 'materialOrigin')) {
    const origin = value.materialOrigin
    if (
      !['image_asset', 'video_asset', 'audio_asset'].includes(String(value.type)) ||
      !isRecord(origin) ||
      !hasExactKeys(origin, ['node', 'incomingEdges']) ||
      !isRecord(origin.node) ||
      hasOwn(origin.node, 'materialOrigin') ||
      !Array.isArray(origin.incomingEdges)
    )
      return { code: 'invalid_node' }
    const original = sanitizeWorkflowNodeWithTransferRecipe(origin.node)
    const { materialOrigin: _origin, ...base } = value
    const asset = sanitizeWorkflowNodeWithTransferRecipe(base)
    const edges = origin.incomingEdges.map(sanitizeWorkflowEdge)
    if (
      !('node' in original) ||
      !('node' in asset) ||
      !['image_generation', 'video_generation', 'audio_generation'].includes(original.node.type) ||
      original.node.type.replace('_generation', '_asset') !== asset.node.type ||
      original.node.id !== asset.node.id ||
      edges.some((edge) => !edge || edge.targetNodeId !== asset.node.id)
    )
      return { code: 'invalid_node' }
    return { node: { ...asset.node, materialOrigin: { node: original.node, incomingEdges: edges } } as WorkflowNode }
  }
  if (isRecord(value) && isRecord(value.data) && hasOwn(value.data, 'transferRecipe')) {
    if (!['image_generation', 'video_generation', 'audio_generation'].includes(String(value.type)))
      return { code: 'invalid_node' }
    const transferRecipe = sanitizeWorkflowTransferRecipe(value.data.transferRecipe)
    if (!transferRecipe) return { code: 'invalid_node' }
    const { transferRecipe: _recipe, ...data } = value.data
    const parsed = sanitizeWorkflowNodeWithTransferRecipe({ ...value, data }, transferRecipe)
    if (!('node' in parsed) || !['image_generation', 'video_generation', 'audio_generation'].includes(parsed.node.type))
      return parsed
    return { node: { ...parsed.node, data: { ...parsed.node.data, transferRecipe } } as WorkflowNode }
  }
  if (isRecord(value) && value.type === 'imported_result') {
    const node = sanitizeImportedResultNode(value)
    return node ? { node } : { code: 'invalid_node' }
  }
  if (isRecord(value) && hasOwn(value, 'importedSelection')) {
    if (!['text_generation', 'image_generation', 'video_generation', 'audio_generation'].includes(String(value.type)))
      return { code: 'invalid_node' }
    const selection = sanitizeImportedSelection(value.importedSelection)
    if (!selection) return { code: 'invalid_node' }
    const { importedSelection: _importedSelection, ...original } = value
    const sanitized = sanitizeCoreWorkflowNodeValue(original, acceptedTransferRecipe)
    return 'node' in sanitized
      ? { node: { ...sanitized.node, importedSelection: selection } as WorkflowNode }
      : sanitized
  }
  return sanitizeCoreWorkflowNodeValue(value, acceptedTransferRecipe)
}

/** Existing node payloads keep their exact field allowlists and validation. */
const sanitizeCoreWorkflowNodeValue = (
  value: unknown,
  acceptedTransferRecipe?: WorkflowTransferRecipeState,
): SanitizedWorkflowNode => {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['id', 'type', 'position', 'data'], ['groupId']) ||
    !isNonBlankString(value.id, 256) ||
    (hasOwn(value, 'groupId') && !isNonBlankString(value.groupId, 256))
  ) {
    return { code: 'invalid_node' }
  }
  const position = sanitizePosition(value.position)
  if (!position || !isRecord(value.data)) {
    return value.type === 'image_generation' || value.type === 'image_result'
      ? { code: 'invalid_image_node' }
      : { code: 'invalid_node' }
  }
  const data = value.data
  const grouped = hasOwn(value, 'groupId') ? { groupId: value.groupId as string } : {}
  if (isDocumentSourceType(value.type)) {
    const binding = sanitizeDocumentSourceData(value.type, data)
    return binding ? { node: { id: value.id, type: value.type, position, ...grouped, data: binding } } : { code: 'invalid_node' }
  }
  if (value.type === 'local_media_recipe') {
    const recipe = sanitizeLocalMediaRecipe(data.recipe)
    return recipe && hasExactKeys(data, ['name', 'recipe']) && isNonBlankString(data.name, 500)
      ? { node: { id: value.id, type: value.type, position, ...grouped, data: { name: data.name, recipe } } }
      : { code: 'invalid_node' }
  }
  if (value.type === 'edit_sequence') {
    const sequence = sanitizeEditSequence(data.sequence)
    const editProjectId = hasOwn(data, 'editProjectId') ? data.editProjectId : undefined
    // Canvas nodes store the legacy recovery sequence only; advanced edits belong to EditProject.
    return sequence && sequence.version !== 2 && hasExactKeys(data, ['name', 'sequence'], ['editProjectId']) && isNonBlankString(data.name, 500) &&
      (!hasOwn(data, 'editProjectId') || (typeof editProjectId === 'string' && /^edit-[a-f0-9]{64}$/u.test(editProjectId)))
      ? { node: { id: value.id, type: value.type, position, ...grouped, data: { name: data.name, sequence, ...(typeof editProjectId === 'string' ? { editProjectId } : {}) } } }
      : { code: 'invalid_node' }
  }
  if (value.type === 'storyboard_source') {
    const sourceData = sanitizeStoryboardSourceData(data)
    return sourceData ? { node: { id: value.id, type: value.type, position, ...grouped, data: sourceData } } : { code: 'invalid_node' }
  }
  if (value.type === 'image_generation') {
    const imageReferenceAssets = hasOwn(data, 'imageReferenceAssets')
      ? sanitizeWorkflowRecipeReferenceAssets(data.imageReferenceAssets)
      : undefined
    if (
      !hasExactKeys(
        data,
        ['label', 'modelConfigId', 'size', 'quality', 'outputFormat', 'count'],
        [
          'providerProfileId',
          'selectedRunId',
          'selectedOutputId',
          'prompt',
          'functionMode',
          'sourceAsset',
          'selection',
          'stale',
          'aspectRatio',
          'resolutionTier',
          'invocationInputs',
          'imageReferenceAssets',
          'imageEditorSource',
          'editSizeOverride',
          'advancedOptions',
          'labelMode',
        ],
      ) ||
      !isSafeImageStableValue(value.id, 256) ||
      !isNonBlankString(data.label, 500) ||
      (hasOwn(data, 'labelMode') && !isWorkflowGenerationNodeLabelMode(data.labelMode)) ||
      (hasOwn(data, 'providerProfileId') &&
        data.providerProfileId !== '' &&
        !isSafeImageStableValue(data.providerProfileId, 256)) ||
      (data.modelConfigId !== '' && !isSafeImageStableValue(data.modelConfigId, 256)) ||
      (data.modelConfigId === '' &&
        hasOwn(data, 'providerProfileId') &&
        data.providerProfileId !== '' &&
        !acceptedTransferRecipe?.missingFields.includes('modelConfigId')) ||
      !isNonBlankString(data.size, 256) ||
      !['auto', 'low', 'medium', 'high', 'xhigh', 'max'].includes(data.quality as string) ||
      !['png', 'jpeg', 'webp'].includes(data.outputFormat as string) ||
      !isSafeIntegerAtLeast(data.count, 1) ||
      data.count > MAX_WORKFLOW_IMAGE_GENERATION_REFERENCES ||
      (hasOwn(data, 'prompt') &&
        (typeof data.prompt !== 'string' || data.prompt.length > workflowLimits.maxPromptLength)) ||
      (hasOwn(data, 'functionMode') && data.functionMode !== 'generate' && data.functionMode !== 'image_editor') ||
      (hasOwn(data, 'sourceAsset') && !sanitizeEmbeddedAsset(data.sourceAsset)) ||
      (hasOwn(data, 'aspectRatio') &&
        !['smart', '21:9', '16:9', '3:2', '4:3', '1:1', '3:4', '2:3', '9:16', '1:4', '1:8', '4:1', '4:5', '5:4', '8:1'].includes(data.aspectRatio as string)) ||
      (hasOwn(data, 'resolutionTier') && !['512px', '1k', '2k', '4k'].includes(data.resolutionTier as string))
    ) {
      return { code: 'invalid_image_node' }
    }
    const providerProfileId = hasOwn(data, 'providerProfileId') ? (data.providerProfileId as string) : ''
    const normalizedLabel = normalizeWorkflowGenerationNodeLabel({
      nodeType: 'image_generation',
      nodeId: value.id,
      label: data.label,
      ...(hasOwn(data, 'labelMode') ? { labelMode: data.labelMode } : {}),
    })
    if (!normalizedLabel) return { code: 'invalid_image_node' }
    const hasRun = hasOwn(data, 'selectedRunId')
    const hasOutput = hasOwn(data, 'selectedOutputId')
    const selection = hasOwn(data, 'selection') ? sanitizePersistedSelection(data.selection) : undefined
    const invocationInputs = hasOwn(data, 'invocationInputs')
      ? sanitizeWorkflowImageInvocationInputs(data.invocationInputs)
      : undefined
    const imageEditorSource = hasOwn(data, 'imageEditorSource')
      ? sanitizeImageEditorSource(data.imageEditorSource)
      : undefined
    if (
      hasRun !== hasOutput ||
      (hasRun &&
        (!isSafeImageStableValue(data.selectedRunId, 256) || !isSafeImageStableValue(data.selectedOutputId, 256))) ||
      (hasOwn(data, 'selection') && !selection) ||
      hasOwn(data, 'aspectRatio') !== hasOwn(data, 'resolutionTier') ||
      (hasOwn(data, 'invocationInputs') && !invocationInputs) ||
      (hasOwn(data, 'imageReferenceAssets') &&
        (!imageReferenceAssets || imageReferenceAssets.some((asset) => asset.mediaType !== 'Image'))) ||
      (hasOwn(data, 'imageEditorSource') && !imageEditorSource) ||
      (hasOwn(data, 'editSizeOverride') &&
        (typeof data.editSizeOverride !== 'string' || !fixedImageSizePattern.test(data.editSizeOverride))) ||
      (hasOwn(data, 'stale') && typeof data.stale !== 'boolean')
    ) {
      return { code: 'invalid_image_node' }
    }
    let advancedOptions: ImageAdvancedOptions | undefined
    try { if (data.advancedOptions !== undefined) advancedOptions = sanitizeImageAdvancedOptions(data.advancedOptions) } catch { return { code: 'invalid_image_node' } }
    const imageData: WorkflowImageGenerationNode['data'] = hasRun
      ? {
          ...normalizedLabel,
          ...(hasOwn(data, 'prompt') ? { prompt: data.prompt as string } : {}),
          ...(hasOwn(data, 'functionMode') ? { functionMode: data.functionMode as 'generate' | 'image_editor' } : {}),
          ...(hasOwn(data, 'sourceAsset') ? { sourceAsset: validatedEmbeddedAsset(data.sourceAsset) } : {}),
          ...(invocationInputs ? { invocationInputs } : {}),
          ...(imageReferenceAssets ? { imageReferenceAssets } : {}),
          ...(imageEditorSource ? { imageEditorSource } : {}),
          ...(hasOwn(data, 'editSizeOverride') ? { editSizeOverride: data.editSizeOverride as string } : {}),
          providerProfileId,
          modelConfigId: data.modelConfigId,
          ...(hasOwn(data, 'aspectRatio')
            ? {
                aspectRatio: data.aspectRatio as NonNullable<WorkflowImageGenerationNode['data']['aspectRatio']>,
                resolutionTier: data.resolutionTier as NonNullable<
                  WorkflowImageGenerationNode['data']['resolutionTier']
                >,
              }
            : {}),
          size: data.size,
          quality: data.quality as WorkflowImageGenerationNode['data']['quality'],
          outputFormat: data.outputFormat as WorkflowImageGenerationNode['data']['outputFormat'],
          count: data.count,
          ...(advancedOptions ? { advancedOptions } : {}),
          selectedRunId: data.selectedRunId as string,
          selectedOutputId: data.selectedOutputId as string,
          ...(selection ? { selection } : {}),
          ...(hasOwn(data, 'stale') ? { stale: data.stale as boolean } : {}),
        }
      : {
          ...normalizedLabel,
          ...(hasOwn(data, 'prompt') ? { prompt: data.prompt as string } : {}),
          ...(hasOwn(data, 'functionMode') ? { functionMode: data.functionMode as 'generate' | 'image_editor' } : {}),
          ...(hasOwn(data, 'sourceAsset') ? { sourceAsset: validatedEmbeddedAsset(data.sourceAsset) } : {}),
          ...(invocationInputs ? { invocationInputs } : {}),
          ...(imageReferenceAssets ? { imageReferenceAssets } : {}),
          ...(imageEditorSource ? { imageEditorSource } : {}),
          ...(hasOwn(data, 'editSizeOverride') ? { editSizeOverride: data.editSizeOverride as string } : {}),
          providerProfileId,
          modelConfigId: data.modelConfigId,
          ...(hasOwn(data, 'aspectRatio')
            ? {
                aspectRatio: data.aspectRatio as NonNullable<WorkflowImageGenerationNode['data']['aspectRatio']>,
                resolutionTier: data.resolutionTier as NonNullable<
                  WorkflowImageGenerationNode['data']['resolutionTier']
                >,
              }
            : {}),
          size: data.size,
          quality: data.quality as WorkflowImageGenerationNode['data']['quality'],
          outputFormat: data.outputFormat as WorkflowImageGenerationNode['data']['outputFormat'],
          count: data.count,
          ...(advancedOptions ? { advancedOptions } : {}),
          ...(selection ? { selection } : {}),
          ...(hasOwn(data, 'stale') ? { stale: data.stale as boolean } : {}),
        }
    return { node: { id: value.id, type: value.type, position, ...grouped, data: imageData } }
  }
  if (value.type === 'image_result') {
    if (hasExactKeys(data, ['name', 'binding'])) {
      if (
        !isSafeImageStableValue(value.id, 256) ||
        !isNonBlankString(data.name, 500) ||
        !isRecord(data.binding) ||
        !hasExactKeys(data.binding, ['mode', 'sourceNodeId', 'runId', 'artifactId']) ||
        data.binding.mode !== 'pinned' ||
        !isSafeImageStableValue(data.binding.sourceNodeId, 256) ||
        !isSafeImageStableValue(data.binding.runId, 256) ||
        !isSafeImageStableValue(data.binding.artifactId, 256)
      ) {
        return { code: 'invalid_image_node' }
      }
      const node: WorkflowImageResultNode = {
        id: value.id,
        type: value.type,
        position,
        ...grouped,
        data: {
          name: data.name,
          binding: {
            mode: 'pinned',
            sourceNodeId: data.binding.sourceNodeId,
            runId: data.binding.runId,
            artifactId: data.binding.artifactId,
          },
        },
      }
      return { node }
    }
    const source = hasOwn(data, 'source') ? sanitizeImageArtifactSource(data.source) : undefined
    if (!source) {
      return { code: 'invalid_image_artifact_source' }
    }
    const snapshot = hasOwn(data, 'snapshot')
      ? (sanitizeImageArtifactSnapshot(data.snapshot) ?? sanitizeLegacyImageArtifactSnapshot(data.snapshot))
      : undefined
    if (snapshot && !imageSourceMatchesSnapshot(source, snapshot)) {
      return { code: 'invalid_image_artifact_source' }
    }
    if (
      !hasExactKeys(data, ['name', 'source', 'snapshot']) ||
      !isSafeImageStableValue(value.id, 256) ||
      !isNonBlankString(data.name, 500)
    ) {
      return { code: 'invalid_image_node' }
    }
    if (!snapshot) {
      return { code: 'invalid_image_node' }
    }
    const node: WorkflowImageResultNode = {
      id: value.id,
      type: value.type,
      position,
      ...grouped,
      data: { name: data.name, source, snapshot },
    }
    return { node }
  }

  if (value.type === 'image_asset' || value.type === 'video_asset' || value.type === 'audio_asset') {
    if (data.placeholder === true) {
      if (
        !hasExactKeys(data, ['placeholder', 'assetId', 'assetUrl', 'name', 'status', 'namespace']) ||
        !isNonBlankString(data.assetId, 256) ||
        data.assetUrl !== '' ||
        !isNonBlankString(data.name, 500) ||
        data.status !== 'Unknown' ||
        data.namespace !== 'hoodmagic'
      ) {
        return { code: 'invalid_node' }
      }
      return {
        node: {
          id: value.id,
          type: value.type,
          position,
          ...grouped,
          data: {
            placeholder: true,
            assetId: data.assetId,
            assetUrl: data.assetUrl,
            name: data.name,
            status: 'Unknown',
            namespace: 'hoodmagic',
          },
        },
      }
    }
    if (
      !hasExactKeys(
        data,
        ['assetId', 'assetUrl', 'name', 'status', 'namespace'],
        ['publicUrl', 'previewUrl', 'width', 'height'],
      ) ||
      !isNonBlankString(data.assetId, 256) ||
      !isBoundedString(data.assetUrl) ||
      !isBoundedString(data.name, 500) ||
      !['Processing', 'Active', 'Failed', 'Unknown'].includes(data.status as string) ||
      (data.namespace !== 'hoodmagic' && data.namespace !== 'public') ||
      (hasOwn(data, 'publicUrl') && !isBoundedString(data.publicUrl)) ||
      (hasOwn(data, 'previewUrl') && !isBoundedString(data.previewUrl)) ||
      (hasOwn(data, 'width') &&
        !(typeof data.width === 'number' && Number.isFinite(data.width) && data.width > 0 && data.width <= 65536)) ||
      (hasOwn(data, 'height') &&
        !(typeof data.height === 'number' && Number.isFinite(data.height) && data.height > 0 && data.height <= 65536))
    ) {
      return { code: 'invalid_node' }
    }
    return {
      node: {
        id: value.id,
        type: value.type,
        position,
        ...grouped,
        data: {
          assetId: data.assetId,
          assetUrl: data.assetUrl,
          ...(hasOwn(data, 'publicUrl') ? { publicUrl: data.publicUrl as string } : {}),
          ...(hasOwn(data, 'previewUrl') ? { previewUrl: data.previewUrl as string } : {}),
          ...(hasOwn(data, 'width') ? { width: data.width as number } : {}),
          ...(hasOwn(data, 'height') ? { height: data.height as number } : {}),
          name: data.name,
          status: data.status as WorkflowReferenceAssetNode['data']['status'],
          namespace: data.namespace,
        },
      },
    }
  }

  if (value.type === 'prompt') {
    if (
      !hasExactKeys(data, ['label', 'text'], ['plugin']) ||
      (hasOwn(data,'plugin') && !isWorkflowPluginData(data.plugin)) ||
      !isNonBlankString(data.label, 500) ||
      typeof data.text !== 'string' ||
      data.text.length > workflowLimits.maxPromptLength
    ) {
      return { code: 'invalid_node' }
    }
    return {
      node: { id: value.id, type: value.type, position, ...grouped, data: { label: data.label, text: data.text,
        ...(isWorkflowPluginData(data.plugin) ? {plugin:structuredClone(data.plugin)} : {}) } },
    }
  }

  if (value.type === 'text_generation') {
    const node = sanitizeWorkflowTextGenerationNode({
      id: value.id,
      position,
      data: {
        ...data,
      },
      ...(hasOwn(value, 'groupId') ? { groupId: value.groupId as string } : {}),
    })
    return node ? { node } : { code: 'invalid_node' }
  }

  if (value.type === 'audio_generation') {
    const node = sanitizeWorkflowAudioGenerationNode({ id: value.id, position, ...grouped, data })
    return node ? { node } : { code: 'invalid_node' }
  }

  if (value.type === 'audio_result') {
    const node = sanitizeWorkflowAudioResultNode({
      id: value.id,
      position,
      ...(hasOwn(value, 'groupId') ? { groupId: value.groupId as string } : {}),
      data,
    })
    return node ? { node } : { code: 'invalid_node' }
  }

  if (value.type === 'video_generation') {
    const operationReferenceAssets = hasOwn(data, 'operationReferenceAssets')
      ? sanitizeWorkflowRecipeReferenceAssets(data.operationReferenceAssets)
      : undefined
    let videoOperationDrafts: WorkflowVideoGenerationNode['data']['videoOperationDrafts']
    if (hasOwn(data, 'videoOperationDrafts')) {
      if (
        !isRecord(data.videoOperationDrafts) ||
        Object.keys(data.videoOperationDrafts).some((key) => !['normal', 'edit', 'extend'].includes(key))
      )
        return { code: 'invalid_node' }
      videoOperationDrafts = {}
      for (const [key, draft] of Object.entries(data.videoOperationDrafts)) {
        if (!isRecord(draft) || hasOwn(draft, 'videoOperationDrafts')) return { code: 'invalid_node' }
        const parsed = sanitizeWorkflowNodeValue({ ...value, data: draft })
        if (!('node' in parsed) || parsed.node?.type !== 'video_generation') return { code: 'invalid_node' }
        videoOperationDrafts[key as 'normal' | 'edit' | 'extend'] = parsed.node.data
      }
    }
    let videoOperationSourceDrafts: WorkflowVideoGenerationNode['data']['videoOperationSourceDrafts']
    if (hasOwn(data, 'videoOperationSourceDrafts')) {
      if (!isRecord(data.videoOperationSourceDrafts)) return { code: 'invalid_node' }
      const entries = []
      for (const [key, draft] of Object.entries(data.videoOperationSourceDrafts)) {
        if (
          !key.length ||
          !isRecord(draft) ||
          !hasExactKeys(
            draft,
            ['generationMode'],
            ['primarySource', 'prompt', 'annotationDocument', 'annotationPrompt', 'editRange'],
          ) ||
          !['edit', 'extend'].includes(String(draft.generationMode)) ||
          (hasOwn(draft, 'prompt') &&
            (typeof draft.prompt !== 'string' || draft.prompt.length > workflowLimits.maxPromptLength))
        )
          return { code: 'invalid_node' }
        const parameters = parseVideoOperationParameters(draft)
        if (!parameters) return { code: 'invalid_node' }
        entries.push([
          key,
          {
            generationMode: draft.generationMode as 'edit' | 'extend',
            ...(typeof draft.prompt === 'string' ? { prompt: draft.prompt } : {}),
            ...parameters,
          },
        ] as const)
      }
      videoOperationSourceDrafts = Object.fromEntries(entries)
    }
    const selection = hasOwn(data, 'selection') ? sanitizePersistedSelection(data.selection) : undefined
    if (
      !hasExactKeys(
        data,
        [
          'label',
          'resolution',
          'ratio',
          'duration',
          'generateAudio',
          'enableWebSearch',
          'watermark',
          'returnLastFrame',
        ],
        [
          'frameInputs',
          'primarySourceNodeId',
          'operationReferenceAssets',
          'videoOperationDrafts',
          'videoOperationSourceDrafts',
          'seed',
          'selectedRunId',
          'modelConfigId',
          'prompt',
          'generationMode',
          ...VIDEO_OPERATION_PARAMETER_KEYS,
          'functionMode',
          'sourceAsset',
          'selection',
          'stale',
          'requiredCapability',
          'provider',
          'model',
          'labelMode',
        ],
      ) ||
      !isNonBlankString(data.label, 500) ||
      (hasOwn(data, 'labelMode') && !isWorkflowGenerationNodeLabelMode(data.labelMode)) ||
      (hasOwn(data, 'provider') &&
        data.provider !== 'hoodmagic' &&
        data.provider !== 'volcengine' &&
        data.provider !== 'minimax' &&
        data.provider !== 'bailian' &&
        data.provider !== 'moyu' &&
        data.provider !== 'kling' &&
        data.provider !== 'google') ||
      (hasOwn(data, 'model') && !isNonBlankString(data.model, 500)) ||
      hasOwn(data, 'provider') !== hasOwn(data, 'model') ||
      (hasOwn(data, 'requiredCapability') && data.requiredCapability !== 'text-to-video') ||
      (hasOwn(data, 'modelConfigId') &&
        (typeof data.modelConfigId !== 'string' ||
          data.modelConfigId.length > 256 ||
          data.modelConfigId !== data.modelConfigId.trim() ||
          (data.modelConfigId !== '' && !isNonBlankString(data.modelConfigId, 256)) ||
          (data.modelConfigId === '' && (hasOwn(data, 'provider') || hasOwn(data, 'model'))))) ||
      !['360p', '480p', '512p', '540p', '720p', '768p', '1080p', '2k', '4k'].includes(data.resolution as string) ||
      !['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'].includes(data.ratio as string) ||
      !isSafeIntegerAtLeast(data.duration, -1) ||
      typeof data.generateAudio !== 'boolean' ||
      typeof data.enableWebSearch !== 'boolean' ||
      typeof data.watermark !== 'boolean' ||
      typeof data.returnLastFrame !== 'boolean' ||
      (hasOwn(data, 'seed') &&
        (!Number.isInteger(data.seed) || (data.seed as number) < -1 || (data.seed as number) > 2147483647)) ||
      (hasOwn(data, 'operationReferenceAssets') && !operationReferenceAssets) ||
      (hasOwn(data, 'frameInputs') && !sanitizeWorkflowFrameInputs(data.frameInputs)) ||
      (hasOwn(data, 'primarySourceNodeId') && !isNonBlankString(data.primarySourceNodeId, 256)) ||
      !parseVideoOperationParameters(data) ||
      (hasOwn(data, 'generationMode') && !isVideoGenerationMode(data.generationMode)) ||
      (data.functionMode === 'video_extender' && data.generationMode !== 'extend') ||
      (hasOwn(data, 'selectedRunId') && !isNonBlankString(data.selectedRunId, 256)) ||
      (hasOwn(data, 'prompt') &&
        (typeof data.prompt !== 'string' || data.prompt.length > workflowLimits.maxPromptLength)) ||
      (hasOwn(data, 'functionMode') &&
        data.functionMode !== 'generate' &&
        data.functionMode !== 'video_editor' &&
        data.functionMode !== 'video_extender') ||
      (hasOwn(data, 'sourceAsset') && !sanitizeEmbeddedAsset(data.sourceAsset)) ||
      (hasOwn(data, 'selection') && !selection) ||
      (hasOwn(data, 'stale') && typeof data.stale !== 'boolean')
    ) {
      return { code: 'invalid_node' }
    }
    const normalizedLabel = normalizeWorkflowGenerationNodeLabel({
      nodeType: 'video_generation',
      nodeId: value.id,
      label: data.label,
      ...(hasOwn(data, 'labelMode') ? { labelMode: data.labelMode } : {}),
    })
    if (!normalizedLabel) return { code: 'invalid_node' }
    return {
      node: {
        id: value.id,
        type: value.type,
        position,
        ...grouped,
        data: {
          ...normalizedLabel,
          ...(typeof data.primarySourceNodeId === 'string' ? { primarySourceNodeId: data.primarySourceNodeId } : {}),
          ...(hasOwn(data, 'frameInputs') ? { frameInputs: sanitizeWorkflowFrameInputs(data.frameInputs)! } : {}),
          ...(operationReferenceAssets ? { operationReferenceAssets } : {}),
          ...(videoOperationDrafts ? { videoOperationDrafts } : {}),
          ...(videoOperationSourceDrafts ? { videoOperationSourceDrafts } : {}),
          ...(hasOwn(data, 'prompt') ? { prompt: data.prompt as string } : {}),
          ...(hasOwn(data, 'requiredCapability') ? { requiredCapability: 'text-to-video' as const } : {}),
          ...(data.provider === 'hoodmagic' ||
          data.provider === 'volcengine' ||
          data.provider === 'minimax' ||
          data.provider === 'bailian' ||
          data.provider === 'moyu' ||
          data.provider === 'kling' ||
          data.provider === 'google'
            ? { provider: data.provider }
            : {}),
          ...(hasOwn(data, 'functionMode')
            ? {
                functionMode:
                  data.functionMode === 'video_editor' && data.generationMode === 'extend'
                    ? ('video_extender' as const)
                    : (data.functionMode as 'generate' | 'video_editor' | 'video_extender'),
              }
            : {}),
          ...(hasOwn(data, 'sourceAsset') ? { sourceAsset: validatedEmbeddedAsset(data.sourceAsset) } : {}),
          ...(hasOwn(data, 'model') ? { model: data.model as string } : {}),
          ...(hasOwn(data, 'modelConfigId') ? { modelConfigId: data.modelConfigId as string } : {}),
          resolution: data.resolution as WorkflowVideoGenerationNode['data']['resolution'],
          ratio: data.ratio as WorkflowVideoGenerationNode['data']['ratio'],
          duration: data.duration,
          generateAudio: data.generateAudio,
          enableWebSearch: data.enableWebSearch,
          watermark: data.watermark,
          returnLastFrame: data.returnLastFrame,
          ...(hasOwn(data, 'seed') ? { seed: data.seed as number } : {}),
          ...parseVideoOperationParameters(data),
          ...(hasOwn(data, 'generationMode') ? { generationMode: data.generationMode as VideoGenerationMode } : {}),
          ...(hasOwn(data, 'selectedRunId') ? { selectedRunId: data.selectedRunId as string } : {}),
          ...(selection ? { selection } : {}),
          ...(hasOwn(data, 'stale') ? { stale: data.stale as boolean } : {}),
        },
      },
    }
  }

  if (value.type === 'video_result') {
    if (
      !hasExactKeys(data, ['name', 'source', 'snapshot']) ||
      !isNonBlankString(data.name, 500) ||
      !isRecord(data.source)
    ) {
      return { code: 'invalid_node' }
    }
    const source = data.source
    const validNodeRun =
      source.kind === 'node_run' &&
      hasExactKeys(source, ['kind', 'workflowId', 'runId']) &&
      isNonBlankString(source.workflowId, 256) &&
      isNonBlankString(source.runId, 256)
    const validTask =
      source.kind === 'video_task' && hasExactKeys(source, ['kind', 'taskId']) && isNonBlankString(source.taskId, 256)
    const snapshot = sanitizeVideoRunOutput(data.snapshot)
    if ((!validNodeRun && !validTask) || !snapshot) {
      return { code: 'invalid_node' }
    }
    return {
      node: {
        id: value.id,
        type: value.type,
        position,
        ...grouped,
        data: {
          name: data.name,
          source: validNodeRun
            ? { kind: 'node_run', workflowId: source.workflowId as string, runId: source.runId as string }
            : { kind: 'video_task', taskId: source.taskId as string },
          snapshot,
        },
      },
    }
  }

  return { code: 'invalid_node' }
}
