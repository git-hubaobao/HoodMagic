import { storyboardRowIdFromHandle } from './workflowStoryboard'
import { isWorkflowSequenceTrackEdge, isWorkflowSequenceTrackSourceHandle, isWorkflowSequenceTrackTargetHandle } from './workflowEdge'
import { getReferenceMediaLimit } from './referenceMedia'
import type { WorkflowDocument, WorkflowEdge, WorkflowNode, WorkflowReferenceAssetNode } from './shared/types/workflow'

export const WORKFLOW_REFERENCE_MEDIA_MAPPINGS = [
  {
    nodeType: 'image_asset',
    mediaType: 'Image',
    sourceHandle: 'image',
    targetHandle: 'referenceImages',
    contentType: 'image_url',
    role: 'reference_image',
    limitErrorCode: 'too_many_reference_images',
  },
  {
    nodeType: 'video_asset',
    mediaType: 'Video',
    sourceHandle: 'video',
    targetHandle: 'referenceVideos',
    contentType: 'video_url',
    role: 'reference_video',
    limitErrorCode: 'too_many_reference_videos',
  },
  {
    nodeType: 'audio_asset',
    mediaType: 'Audio',
    sourceHandle: 'audio',
    targetHandle: 'referenceAudios',
    contentType: 'audio_url',
    role: 'reference_audio',
    limitErrorCode: 'too_many_reference_audios',
  },
] as const

export const MAX_WORKFLOW_IMAGE_GENERATION_REFERENCES = 16

export type WorkflowValidationIssue = {
  code: string
  message: string
  edgeId?: string
  nodeId?: string
}

export type WorkflowValidationResult =
  | { ok: true }
  | {
      ok: false
      issues: WorkflowValidationIssue[]
    }

export const getNode = (workflow: WorkflowDocument, nodeId: string): WorkflowNode | undefined => {
  return workflow.nodes.find((node) => node.id === nodeId)
}

const isReferenceAssetNode = (node: WorkflowNode | undefined): node is WorkflowReferenceAssetNode =>
  node?.type === 'image_asset' || node?.type === 'video_asset' || node?.type === 'audio_asset'

export const createPrimaryWorkflow = (
  projectId: string,
  createdAt: string = new Date().toISOString(),
): WorkflowDocument => ({
  id: `workflow-${projectId}-primary`,
  projectId,
  name: 'Magic Canvas',
  version: 1,
  revision: 0,
  viewport: { x: 0, y: 0, zoom: 1 },
  nodes: [
    {
      id: 'prompt-1',
      type: 'prompt',
      position: { x: 80, y: 120 },
      data: { label: 'Prompt', text: '' },
    },
    {
      id: 'video-1',
      type: 'video_generation',
      position: { x: 440, y: 120 },
      data: {
        label: 'Video',
        labelMode: 'default',
        requiredCapability: 'text-to-video',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
        watermark: false,
        returnLastFrame: false,
      },
    },
  ],
  edges: [
    {
      id: 'edge-prompt-1-video-1',
      sourceNodeId: 'prompt-1',
      sourceHandle: 'text',
      targetNodeId: 'video-1',
      targetHandle: 'prompt',
      order: 0,
      binding: { mode: 'follow_active', sourceNodeId: 'prompt-1' },
    },
  ],
  createdAt,
  updatedAt: createdAt,
})

export const createCanvasPrimaryWorkflow = (
  projectId: string,
  createdAt: string = new Date().toISOString(),
): WorkflowDocument => ({
  id: `workflow-${projectId}-primary`,
  projectId,
  name: 'Magic Canvas',
  version: 1,
  revision: 0,
  viewport: { x: 0, y: 0, zoom: 1 },
  nodes: [],
  edges: [],
  createdAt,
  updatedAt: createdAt,
})

const connectionIssue = (code: string, message: string, edge: WorkflowEdge): WorkflowValidationResult => ({
  ok: false,
  issues: [{ code, message, edgeId: edge.id }],
})

const wouldCreateCycle = (workflow: WorkflowDocument, edge: WorkflowEdge): boolean => {
  const outgoing = new Map<string, string[]>()

  for (const current of [...workflow.edges, edge]) {
    const targets = outgoing.get(current.sourceNodeId) ?? []
    targets.push(current.targetNodeId)
    outgoing.set(current.sourceNodeId, targets)
  }

  const pending = [edge.targetNodeId]
  const visited = new Set<string>()
  while (pending.length > 0) {
    const current = pending.pop()
    if (!current || visited.has(current)) {
      continue
    }
    if (current === edge.sourceNodeId) {
      return true
    }
    visited.add(current)
    pending.push(...(outgoing.get(current) ?? []))
  }

  return false
}

export const validateWorkflowConnection = (
  workflow: WorkflowDocument,
  edge: WorkflowEdge,
): WorkflowValidationResult => {
  const source = getNode(workflow, edge.sourceNodeId)
  const target = getNode(workflow, edge.targetNodeId)

  if (!source || !target) {
    return connectionIssue('missing_edge_endpoint', 'Both connection endpoints must exist.', edge)
  }

  if (edge.sourceNodeId === edge.targetNodeId || wouldCreateCycle(workflow, edge)) {
    return connectionIssue('cycle', 'Connections cannot create a cycle.', edge)
  }

  if (isWorkflowSequenceTrackSourceHandle(edge.sourceHandle) || isWorkflowSequenceTrackTargetHandle(edge.targetHandle)) {
    if (!isWorkflowSequenceTrackEdge(edge) || source.type !== 'local_media_recipe' ||
      source.data.recipe.kind !== 'separate_av' || target.type !== 'edit_sequence') {
      return connectionIssue('invalid_sequence_track_source', 'A sequence track requires the corresponding symbolic separate_av output.', edge)
    }
    if (workflow.edges.some(other => other.id !== edge.id && other.targetNodeId === target.id &&
        other.targetHandle === edge.targetHandle)) {
      return connectionIssue('duplicate_sequence_track_source', 'This sequence track accepts one source.', edge)
    }
    return { ok: true }
  }
  if (edge.targetHandle === 'localMedia') {
    if (target.type !== 'local_media_recipe' || (edge.binding && (edge.binding.mode !== 'follow_active' || edge.binding.outputRole !== undefined)) || edge.order !== 0) {
      return connectionIssue('local_media_input_invalid', 'A recipe requires a live input connection.', edge)
    }
    const kind = target.data.recipe.kind
    const matches = kind === 'render_sequence'
      ? source.type === 'edit_sequence' && edge.sourceHandle === 'sequence'
      : (source.type === 'video_asset' && !source.data.placeholder && edge.sourceHandle === 'video') ||
        (kind === 'crop_resize' && source.type === 'image_asset' && !source.data.placeholder && edge.sourceHandle === 'image')
    if (!matches) return connectionIssue('local_media_input_invalid', 'The input does not match this recipe.', edge)
    if (workflow.edges.some(other => other.id !== edge.id && other.targetNodeId === target.id && other.targetHandle === 'localMedia')) {
      return connectionIssue('local_media_input_duplicate', 'A recipe accepts one input.', edge)
    }
    return { ok: true }
  }
  if (edge.targetHandle === 'sequenceMedia') {
    const handle = WORKFLOW_REFERENCE_MEDIA_MAPPINGS.find(mapping => mapping.nodeType === source.type)?.sourceHandle
    if (target.type !== 'edit_sequence' || !isReferenceAssetNode(source) || source.data.placeholder ||
      handle !== edge.sourceHandle || (edge.binding && edge.binding.mode !== 'follow_active' &&
        (edge.binding.mode !== 'asset' || edge.binding.assetId !== source.data.assetId))) {
      return connectionIssue('invalid_sequence_source', 'Sequence connections require an original material node.', edge)
    }
    if (workflow.edges.some(other => other.id !== edge.id && other.targetNodeId === target.id &&
        other.targetHandle === 'sequenceMedia' && other.sourceNodeId === source.id)) {
      return connectionIssue('duplicate_sequence_source', 'This material is already connected to the sequence.', edge)
    }
    return { ok: true }
  }

  const rowId = storyboardRowIdFromHandle(edge.sourceHandle)
  const otherInputs = workflow.edges.filter(current => current.id !== edge.id && current.targetNodeId === edge.targetNodeId)
  if (rowId || edge.targetHandle === 'shotInput' || edge.binding?.mode === 'storyboard_row') {
    if (!rowId || source.type !== 'storyboard_source' || target.type !== 'video_generation' || edge.targetHandle !== 'shotInput' ||
      edge.binding?.mode !== 'storyboard_row' || edge.binding.sourceNodeId !== source.id || edge.binding.bookId !== source.data.bookId ||
      edge.binding.rowId !== rowId || edge.binding.policy !== 'follow_latest' ||
      (source.data.rowScope.kind === 'selected' && !source.data.rowScope.rowIds.includes(rowId)))
      return connectionIssue('storyboard_binding_invalid', 'The shot connection must resolve the exact source book and row.', edge)
    if (target.data.generationMode === 'edit' || target.data.generationMode === 'extend' ||
      target.data.functionMode === 'video_editor' || target.data.functionMode === 'video_extender' || target.data.primarySource)
      return connectionIssue('storyboard_mode_unsupported', 'Storyboard shots only drive ordinary video generation nodes.', edge)
    if (otherInputs.some(input => !['prompt','referenceImages','referenceVideos','referenceAudios'].includes(input.targetHandle)) || target.data.sourceAsset || target.data.frameInputs?.slots.length ||
      target.data.storyboardInput?.retainedSnapshotId)
      return connectionIssue('storyboard_input_conflict', 'A storyboard input cannot be mixed with another shot, frame source or retained recipe.', edge)
    return { ok: true }
  }
  if (target.type === 'video_generation' && target.data.storyboardInput?.retainedSnapshotId ||
    (otherInputs.some(current => current.targetHandle === 'shotInput') || target.type === 'video_generation' && target.data.storyboardInput) &&
      !['prompt','referenceImages','referenceVideos','referenceAudios'].includes(edge.targetHandle))
    return connectionIssue('storyboard_input_conflict', 'Detach the storyboard recipe before connecting other inputs.', edge)

  const isGenerationTarget =
    target.type === 'video_generation' ||
    target.type === 'image_generation' ||
    target.type === 'text_generation' ||
    target.type === 'audio_generation'
  const isPromptConnection =
    (source.type === 'prompt' || source.type === 'text_generation' || (source.type === 'imported_result' && source.data.mediaKind === 'text')) &&
    edge.sourceHandle === 'text' &&
    isGenerationTarget &&
    edge.targetHandle === 'prompt'
  const assetReferenceMapping = WORKFLOW_REFERENCE_MEDIA_MAPPINGS.find(
    (mapping) =>
      (source.type === mapping.nodeType || (source.type === 'imported_result' && source.data.mediaKind === mapping.sourceHandle)) &&
      edge.sourceHandle === mapping.sourceHandle &&
      edge.targetHandle === mapping.targetHandle,
  )
  const generatedReferenceMapping =
    (source.type === 'video_generation' || source.type === 'video_result' && edge.binding?.mode === 'asset') && edge.sourceHandle === 'video' && edge.targetHandle === 'referenceVideos'
      ? WORKFLOW_REFERENCE_MEDIA_MAPPINGS[1]
      : undefined
  const generatedAudioReferenceMapping =
    (source.type === 'audio_generation' || source.type === 'audio_result') &&
    edge.sourceHandle === 'audio' &&
    edge.targetHandle === 'referenceAudios'
      ? WORKFLOW_REFERENCE_MEDIA_MAPPINGS[2]
      : undefined
  const isGeneratedImageSource =
    (source.type === 'image_generation' || source.type === 'image_result') && edge.sourceHandle === 'image'
  const imageReferenceMapping =
    isGeneratedImageSource && edge.targetHandle === 'referenceImages' ? WORKFLOW_REFERENCE_MEDIA_MAPPINGS[0] : undefined
  const referenceMapping =
    assetReferenceMapping ?? generatedReferenceMapping ?? generatedAudioReferenceMapping ?? imageReferenceMapping
  const isReferenceConnection =
    referenceMapping !== undefined &&
    (target.type === 'video_generation' ||
      target.type === 'text_generation' ||
      (target.type === 'image_generation' && referenceMapping.mediaType === 'Image') ||
      (target.type === 'audio_generation' &&
        (referenceMapping.mediaType === 'Image' ||
          referenceMapping.mediaType === 'Audio' ||
          (referenceMapping.mediaType === 'Video' && target.data.audioIntent === 'video_to_sound'))))

  if (edge.binding?.mode === 'imported' && source.type !== 'imported_result' && !['text_generation', 'image_generation', 'video_generation', 'audio_generation', 'image_asset', 'video_asset', 'audio_asset'].includes(source.type)) {
    return connectionIssue('incompatible_handles', 'Imported output bindings require a media or imported-result source.', edge)
  }
  if (source.type === 'imported_result' && edge.binding?.mode === 'imported' && (edge.binding.snapshotId !== source.data.reference.snapshotId || edge.binding.outputId !== source.data.reference.outputId)) {
    return connectionIssue('incompatible_handles', 'The imported-result node and edge must refer to the same historical output.', edge)
  }
  if (!isPromptConnection && !isReferenceConnection) {
    return connectionIssue('incompatible_handles', 'The source and target handles are not compatible.', edge)
  }

  if (
    isPromptConnection && target.type !== 'video_generation' &&
    workflow.edges.some(
      (current) =>
        current.id !== edge.id && current.targetNodeId === edge.targetNodeId && current.targetHandle === 'prompt',
    )
  ) {
    return connectionIssue(
      'prompt_already_connected',
      target.type === 'image_generation'
          ? 'An image generation node accepts at most one prompt connection.'
          : target.type === 'text_generation'
            ? 'A text generation node accepts at most one prompt connection.'
            : 'An audio generation node accepts at most one prompt connection.',
      edge,
    )
  }

  if (isReferenceConnection && referenceMapping) {
    if (target.type === 'video_generation' && target.data.generationMode) {
      const mode = target.data.generationMode
      if (mode === 'text_only') {
        return connectionIssue('text_only_has_media', 'Text-only mode cannot include media references.', edge)
      }
      if ((mode === 'first_frame' || mode === 'first_last_frame') && referenceMapping.mediaType !== 'Image') {
        return connectionIssue(
          mode === 'first_frame' ? 'invalid_first_frame_mode' : 'invalid_first_last_frame_mode',
          'Frame generation modes accept image inputs only.',
          edge,
        )
      }
    }
    const existingReferencesForHandle = workflow.edges.filter(
      (current) =>
        current.id !== edge.id &&
        current.targetNodeId === edge.targetNodeId &&
        current.targetHandle === referenceMapping.targetHandle,
    )
    const referenceLimit =
      target.type === 'image_generation'
        ? MAX_WORKFLOW_IMAGE_GENERATION_REFERENCES
        : target.type === 'text_generation'
          ? 16
          : target.type === 'audio_generation'
          ? undefined
          : (target.data.generationMode === 'first_frame' || target.data.generationMode === 'last_frame' || target.data.generationMode === 'first_last_frame')
            ? undefined
              : getReferenceMediaLimit(referenceMapping.mediaType, target.data.model)
    if (referenceLimit !== undefined && existingReferencesForHandle.length >= referenceLimit) {
      if (target.type === 'image_generation') {
        return connectionIssue(
          'too_many_image_generation_references',
          'Image generation nodes support at most 16 image references.',
          edge,
        )
      }
      return connectionIssue(
        referenceMapping.limitErrorCode,
        `${referenceMapping.mediaType} references exceed the Seedance 2 per-target limit.`,
        edge,
      )
    }

    const differentFrameRole = (current: WorkflowEdge) => target.type === 'video_generation' &&
      target.data.generationMode === 'first_last_frame' && edge.inputRole !== undefined &&
      current.inputRole !== undefined && edge.inputRole !== current.inputRole
    if (isReferenceAssetNode(source) && source.data.assetId) {
      const sourceAssetId = source.data.assetId
      const duplicateStableId = workflow.edges.some((current) => {
        if (
          current.id === edge.id ||
          differentFrameRole(current) ||
          current.targetNodeId !== edge.targetNodeId ||
          !WORKFLOW_REFERENCE_MEDIA_MAPPINGS.some((mapping) => mapping.targetHandle === current.targetHandle)
        ) {
          return false
        }
        const currentSource = getNode(workflow, current.sourceNodeId)
        return isReferenceAssetNode(currentSource) && currentSource.data.assetId === sourceAssetId
      })
      if (duplicateStableId) {
        return connectionIssue(
          'duplicate_asset_reference',
          target.type === 'video_generation'
            ? `Asset ${sourceAssetId} is already connected to this video node.`
            : target.type === 'image_generation'
              ? `Asset ${sourceAssetId} is already connected to this image generation node.`
              : `Asset ${sourceAssetId} is already connected to this audio generation node.`,
          edge,
        )
      }
    }

    if (
      source.type === 'video_generation' &&
      workflow.edges.some(
        (current) =>
          current.id !== edge.id &&
          current.sourceNodeId === source.id &&
          current.targetNodeId === edge.targetNodeId &&
          current.targetHandle === 'referenceVideos',
      )
    ) {
      return connectionIssue(
        'duplicate_generated_reference',
        `Generated source ${source.id} is already connected to this video node.`,
        edge,
      )
    }

    if (
      source.type === 'image_generation' &&
      workflow.edges.some(
        (current) =>
          current.id !== edge.id &&
          !differentFrameRole(current) &&
          current.sourceNodeId === source.id &&
          current.targetNodeId === edge.targetNodeId &&
          current.targetHandle === 'referenceImages',
      )
    ) {
      return connectionIssue(
        'duplicate_image_generation_reference',
        'The image generation source is already connected to this target.',
        edge,
      )
    }

    if (source.type === 'image_result') {
      const duplicateArtifactSource = workflow.edges.some((current) => {
        if (
          current.id === edge.id ||
          differentFrameRole(current) ||
          current.targetNodeId !== edge.targetNodeId ||
          current.targetHandle !== 'referenceImages'
        ) {
          return false
        }
        const currentSource = getNode(workflow, current.sourceNodeId)
        if (currentSource?.type !== 'image_result') {
          return false
        }
        if ('binding' in source.data || 'binding' in currentSource.data) {
          return Boolean(
            'binding' in source.data &&
              'binding' in currentSource.data &&
              source.data.binding.runId === currentSource.data.binding.runId &&
              source.data.binding.artifactId === currentSource.data.binding.artifactId,
          )
        }
        const left = source.data.source
        const right = currentSource.data.source
        if (!left || !right) return false
        return (
          left.kind === right.kind &&
          (left.kind === 'image_artifact'
            ? left.artifactId === right.artifactId
            : right.kind === 'image_node_run' &&
              left.workflowId === right.workflowId &&
              left.runId === right.runId &&
              left.outputId === right.outputId &&
              left.artifactId === right.artifactId)
        )
      })
      if (duplicateArtifactSource) {
        return connectionIssue(
          'duplicate_image_artifact_reference',
          'The image artifact source is already connected to this target.',
          edge,
        )
      }
    }
  }

  return { ok: true }
}
