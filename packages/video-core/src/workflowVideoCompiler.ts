import { klingVideoElementCount } from './klingVideoParameters'
import { parseVideoOperationParameters } from './videoOperationParameters'
import { getReferenceMediaLimit } from './referenceMedia'
import type {
  VideoContentItem,
  VideoGenerationRequest,
  VideoTokenEstimateSnapshot,
} from './shared/types/videoGeneration'
import type {
  ResolvedWorkflowTransportReference,
  WorkflowDocument,
  WorkflowInputReferenceSnapshot,
  WorkflowInputSnapshot,
  WorkflowNode,
  WorkflowReferenceAssetNode,
  WorkflowVideoGenerationNode,
} from './shared/types/workflow'
import * as workflowAudioReference from './workflowAudioReference'
import {
  containsWorkflowCycle as containsCycle,
  isWorkflowImageReferenceRole,
  workflowLimits,
} from './workflowCompilerPolicy'
import { getNode, WORKFLOW_REFERENCE_MEDIA_MAPPINGS } from './workflowDocument'
import { getWorkflowInputFingerprint } from './workflowFingerprint'
import {
  isWorkflowAssetInputReference,
  isWorkflowGeneratedImageInputReference,
  type ResolvedWorkflowGeneratedAudioReference,
  type ResolvedWorkflowGeneratedImageReference,
  type ResolvedWorkflowGeneratedVideoReference,
  WorkflowGeneratedReferenceError,
} from './workflowGeneratedReference'
import {
  compareWorkflowReferenceEdges,
  compileWorkflowPromptMentions,
  WorkflowAssetMentionError,
} from './workflowMention'
import {
  assertWorkflowVideoGenerationModeInputs,
  resolveWorkflowImageRole,
  resolveWorkflowVideoGenerationMode,
} from './workflowVideoGenerationMode'
import { cloneTokenEstimateSnapshot } from './workflowVideoInputSanitizer'
import { isWorkflowFrameMode, workflowWithExecutionFrameInputs } from './workflowFrameInputs'

const isReferenceAssetNode = (node: WorkflowNode | undefined): node is WorkflowReferenceAssetNode =>
  node?.type === 'image_asset' || node?.type === 'video_asset' || node?.type === 'audio_asset'

const isVideoNode = (node: WorkflowNode | undefined): node is WorkflowVideoGenerationNode =>
  node?.type === 'video_generation'

const requireImageRole = (
  value: ReturnType<typeof resolveWorkflowImageRole> | undefined,
): 'first_frame' | 'last_frame' | 'reference_image' => {
  if (value === undefined) throw new WorkflowAssetMentionError('incompatible_handles')
  return value
}

export type WorkflowVideoCompileOptions = Readonly<{
  conversationId: string
  providerProfileFingerprint?: string
  generatedAudioReferences?: ReadonlyMap<string, ResolvedWorkflowGeneratedAudioReference>
  generatedVideoReferences?: ReadonlyMap<string, ResolvedWorkflowGeneratedVideoReference>
  generatedImageReferences?: ReadonlyMap<string, ResolvedWorkflowGeneratedImageReference>
  tokenEstimateSnapshot?: VideoTokenEstimateSnapshot
}>

const materializeEmbeddedVideoSource = (
  workflow: WorkflowDocument,
  node: WorkflowVideoGenerationNode,
): WorkflowDocument => {
  const sources = [
    ...(node.data.sourceAsset ? [{...node.data.sourceAsset,mediaType:'Video' as const,
      order: node.data.transferRecipe?.inputs.find(input => input.key === 'video:primary')?.order ?? 0 }] : []),
    ...(node.data.operationReferenceAssets ?? []),
  ].sort((left, right) => (left.order ?? 0) - (right.order ?? 0))
  if(!sources.length)return workflow
  let next=workflow
  sources.forEach((source,index)=>{
    const {mediaType,role,order:_order,...asset}=source as import('./workflowRecipeReferenceAsset').WorkflowRecipeReferenceAsset
    const sourceNodeId=`${node.id}::source-video${index ? `-${index}` : ''}`
    if(next.nodes.some(candidate=>candidate.id===sourceNodeId))throw new Error(`Workflow embedded video source id conflicts with an existing node: ${sourceNodeId}`)
    const targetHandle=mediaType==='Image'?'referenceImages':mediaType==='Audio'?'referenceAudios':'referenceVideos'
    const referenceOrder = next.edges.filter(edge => edge.targetNodeId === node.id && edge.targetHandle === targetHandle).length
    next={...next,nodes:[...next.nodes,{id:sourceNodeId,type:mediaType==='Image'?'image_asset':mediaType==='Audio'?'audio_asset':'video_asset',position:{...node.position},data:asset}],edges:[...next.edges,{id:`${sourceNodeId}-edge`,sourceNodeId,sourceHandle:mediaType==='Image'?'image':mediaType==='Audio'?'audio':'video',targetNodeId:node.id,targetHandle,order:referenceOrder,...(role === 'first_frame' || role === 'last_frame' ? {inputRole:role} : {})}]}
  })
  return next
}

export const compileWorkflowVideoRequest = (
  workflow: WorkflowDocument,
  nodeId: string,
  options: WorkflowVideoCompileOptions,
): { request: VideoGenerationRequest; snapshot: WorkflowInputSnapshot; inputFingerprint: string } => {
  if (containsCycle(workflow)) {
    throw new Error('Workflow graph contains a cycle.')
  }

  const videoNode = getNode(workflow, nodeId)
  if (!isVideoNode(videoNode)) {
    throw new Error(`Workflow video generation node not found: ${nodeId}`)
  }
  if (isWorkflowFrameMode(videoNode.data.generationMode) && videoNode.data.frameInputs)
    workflow = workflowWithExecutionFrameInputs(workflow, nodeId)

  const compiledWorkflow = videoNode.data.frameInputs && isWorkflowFrameMode(videoNode.data.generationMode) ? workflow : materializeEmbeddedVideoSource(workflow, videoNode)
  const promptEdges = compiledWorkflow.edges.filter(
    (edge) => edge.targetNodeId === nodeId && edge.targetHandle === 'prompt',
  )
  const inlinePromptSource = videoNode.data.prompt ?? ''
  const inlinePrompt = inlinePromptSource.trim()
  if (promptEdges.length > 1) {
    throw new Error(`Workflow video generation node requires exactly one prompt edge: ${nodeId}`)
  }
  if (promptEdges.length === 0 && !inlinePrompt && !(videoNode.data.generationMode === 'edit' && videoNode.data.annotationDocument)) {
    throw new Error(`Workflow video generation node requires one non-empty prompt: ${nodeId}`)
  }
  const promptEdge = promptEdges[0]
  if (promptEdge && promptEdge.sourceHandle !== 'text') {
    throw new Error(`Workflow prompt edge must use the text source handle: ${promptEdge.id}`)
  }
  const promptNode = promptEdge ? getNode(compiledWorkflow, promptEdge.sourceNodeId) : undefined
  const connectedPromptSource =
    promptNode?.type === 'prompt'
      ? promptNode.data.text
      : promptNode?.type === 'text_generation'
        ? (promptNode.data.documentText ?? promptNode.data.output ?? '')
        : ''
  const connectedPrompt = connectedPromptSource.trim()
  if (promptEdge && !connectedPrompt && !(videoNode.data.generationMode === 'edit' && videoNode.data.annotationDocument)) {
    throw new Error(`Workflow video generation node requires one non-empty prompt: ${nodeId}`)
  }
  const serializedPromptSource = promptEdge ? connectedPromptSource : inlinePromptSource
  const serializedPrompt = promptEdge ? connectedPrompt : inlinePrompt
  if (serializedPromptSource.length > workflowLimits.maxPromptLength) {
    throw new Error(
      `Workflow prompt exceeds ${workflowLimits.maxPromptLength} characters: ${promptNode?.id ?? videoNode.id}`,
    )
  }

  const referenceGroups = WORKFLOW_REFERENCE_MEDIA_MAPPINGS.map((mapping) => {
    const edges = compiledWorkflow.edges
      .filter((edge) => edge.targetNodeId === nodeId && edge.targetHandle === mapping.targetHandle)
      .sort(compareWorkflowReferenceEdges)

    if (edges.some((edge, index) => edge.order !== index)) {
      throw new WorkflowAssetMentionError('invalid_reference_order')
    }
    if (edges.length > getReferenceMediaLimit(mapping.mediaType)) {
      throw new WorkflowAssetMentionError(mapping.limitErrorCode)
    }

    return edges.map((edge) => {
      const sourceNode = getNode(compiledWorkflow, edge.sourceNodeId)
      const embeddedAsset =
        mapping.mediaType === 'Image' &&
        sourceNode?.type === 'image_generation' &&
        edge.sourceHandle === 'image' &&
        sourceNode.data.sourceAsset &&
        !sourceNode.data.selectedRunId &&
        !sourceNode.data.selectedOutputId
          ? sourceNode.data.sourceAsset
          : mapping.mediaType === 'Video' &&
              sourceNode?.type === 'video_generation' &&
              edge.sourceHandle === 'video' &&
              sourceNode.data.sourceAsset &&
              !sourceNode.data.selectedRunId
            ? sourceNode.data.sourceAsset
            : mapping.mediaType === 'Audio' &&
                sourceNode?.type === 'audio_generation' &&
                edge.sourceHandle === 'audio' &&
                sourceNode.data.sourceAsset &&
                !sourceNode.data.outputAssetId &&
                !sourceNode.data.outputUrl
              ? sourceNode.data.sourceAsset
              : undefined
      if (embeddedAsset && sourceNode) {
        return { kind: 'embeddedAsset' as const, edge, sourceNode, asset: embeddedAsset, mapping }
      }
      if (
        mapping.mediaType === 'Image' &&
        (sourceNode?.type === 'image_generation' || sourceNode?.type === 'image_result') &&
        edge.sourceHandle === 'image'
      ) {
        return { kind: 'generatedImage' as const, edge, sourceNode, mapping }
      }
      if (mapping.mediaType === 'Video' && sourceNode?.type === 'video_generation' && edge.sourceHandle === 'video') {
        return { kind: 'generated' as const, edge, sourceNode, mapping }
      }
      if (
        mapping.mediaType === 'Audio' &&
        (sourceNode?.type === 'audio_generation' || sourceNode?.type === 'audio_result') &&
        edge.sourceHandle === 'audio'
      ) {
        return { kind: 'generatedAudio' as const, edge, sourceNode, mapping }
      }
      if (
        !isReferenceAssetNode(sourceNode) ||
        sourceNode.type !== mapping.nodeType ||
        edge.sourceHandle !== mapping.sourceHandle
      ) {
        throw new WorkflowAssetMentionError('incompatible_handles')
      }

      return { kind: 'asset' as const, edge, assetNode: sourceNode, mapping }
    })
  })
  const referenceEntries = referenceGroups.flat()

  const imageCount = referenceGroups[0]?.length ?? 0
  const videoCount = referenceGroups[1]?.length ?? 0
  const audioCount = referenceGroups[2]?.length ?? 0
  const generationMode = resolveWorkflowVideoGenerationMode(videoNode, imageCount + videoCount + audioCount + (videoNode.data.kling?.elements?.length ?? 0))
  assertWorkflowVideoGenerationModeInputs(generationMode, imageCount, videoCount, audioCount, videoNode.data.model, Boolean(videoNode.data.attachments?.length), undefined, klingVideoElementCount(videoNode.data.model ?? '', generationMode, videoNode.data.kling))

  const seenAssetIds = new Set<string>()
  for (const entry of referenceEntries) {
    if (entry.kind !== 'asset' && entry.kind !== 'embeddedAsset') {
      continue
    }
    const assetData = entry.kind === 'asset' ? entry.assetNode.data : entry.asset
    const assetId = assetData.assetId
    if (!assetId) {
      continue
    }
    const identity = generationMode === 'first_last_frame' && entry.edge.inputRole
      ? `${assetId}:${entry.edge.inputRole}` : assetId
    if (seenAssetIds.has(identity)) {
      throw new WorkflowAssetMentionError('duplicate_asset_reference', assetId)
    }
    seenAssetIds.add(identity)
  }

  for (const entry of referenceEntries) {
    if (entry.kind !== 'asset' && entry.kind !== 'embeddedAsset') {
      continue
    }
    const assetData = entry.kind === 'asset' ? entry.assetNode.data : entry.asset
    if (('placeholder' in assetData && assetData.placeholder) || assetData.status !== 'Active') {
      const sourceId = entry.kind === 'asset' ? entry.assetNode.id : entry.sourceNode.id
      throw new WorkflowAssetMentionError('inactive_asset_reference', assetData.assetId ?? sourceId)
    }
  }

  const references: WorkflowInputReferenceSnapshot[] = referenceEntries.map((entry) => {
    const { edge, mapping } = entry
    const imageRole = mapping.mediaType === 'Image' ? resolveWorkflowImageRole(generationMode, edge.order, edge.inputRole) : undefined
    if (entry.kind === 'generatedImage') {
      const generated =
        options.generatedImageReferences?.get(edge.id) ?? options.generatedImageReferences?.get(entry.sourceNode.id)
      if (!generated || generated.sourceNodeId !== entry.sourceNode.id || generated.source.workflowId !== workflow.id) {
        throw new WorkflowGeneratedReferenceError('upstream_image_run_required')
      }
      return {
        nodeId: entry.sourceNode.id,
        source: { ...generated.source },
        contentHash: generated.contentHash,
        order: edge.order,
        mediaType: 'Image',
        role: requireImageRole(imageRole),
      }
    }
    if (entry.kind === 'generated') {
      const generated =
        options.generatedVideoReferences?.get(edge.id) ?? options.generatedVideoReferences?.get(entry.sourceNode.id)
      if (!generated || generated.sourceNodeId !== entry.sourceNode.id || generated.workflowId !== workflow.id) {
        throw new WorkflowGeneratedReferenceError('upstream_run_required')
      }
      return {
        nodeId: entry.sourceNode.id,
        source: {
          kind: 'node_run',
          workflowId: generated.workflowId,
          runId: generated.runId,
        },
        contentIdentity: generated.contentIdentity,
        resolvedUrl: generated.resolvedUrl,
        order: edge.order,
        mediaType: 'Video',
        role: 'reference_video',
      }
    }
    if (entry.kind === 'generatedAudio') {
      return workflowAudioReference.compileWorkflowAudioReference({
        sourceNode: entry.sourceNode,
        workflowId: workflow.id,
        edgeId: edge.id,
        order: edge.order,
        ...(options.generatedAudioReferences ? { generatedReferences: options.generatedAudioReferences } : {}),
      })
    }

    const assetData = entry.kind === 'asset' ? entry.assetNode.data : entry.asset
    const sourceNodeId = entry.kind === 'asset' ? entry.assetNode.id : entry.sourceNode.id
    if ('placeholder' in assetData && assetData.placeholder) {
      throw new WorkflowAssetMentionError('inactive_asset_reference', sourceNodeId)
    }
    const resolvedUrl = assetData.publicUrl ?? assetData.assetUrl
    if (!resolvedUrl.trim()) {
      throw new WorkflowAssetMentionError('reference_url_required', assetData.assetId)
    }
    const common = {
      nodeId: sourceNodeId,
      assetId: assetData.assetId,
      contentIdentity: assetData.assetUrl,
      resolvedUrl,
      order: edge.order,
    }
    if (mapping.mediaType === 'Image') {
      return { ...common, mediaType: mapping.mediaType, role: requireImageRole(imageRole) }
    }
    if (mapping.mediaType === 'Video') {
      return { ...common, mediaType: mapping.mediaType, role: mapping.role }
    }
    return { ...common, mediaType: mapping.mediaType, role: mapping.role }
  })
  const { text: prompt } = compileWorkflowPromptMentions(
    serializedPrompt,
    references.filter(isWorkflowAssetInputReference),
  )
  if (prompt.length > workflowLimits.maxPromptLength) {
    throw new Error(
      `Compiled workflow prompt exceeds ${workflowLimits.maxPromptLength} characters: ${promptNode?.id ?? videoNode.id}`,
    )
  }
  if (!videoNode.data.provider || !videoNode.data.model) {
    throw new Error(`Workflow video model is not configured: ${videoNode.id}`)
  }
  const snapshot: WorkflowInputSnapshot = {
    ...parseVideoOperationParameters(videoNode.data),
    promptNodeId: promptNode?.id ?? videoNode.id,
    prompt,
    references,
    provider: videoNode.data.provider,
    providerProfileFingerprint: options.providerProfileFingerprint ?? '',
    model: videoNode.data.model,
    ...(videoNode.data.generationMode ? { generationMode } : {}),
    ...(videoNode.data.modelConfigId ? { modelConfigId: videoNode.data.modelConfigId } : {}),
    resolution: videoNode.data.resolution,
    ratio: videoNode.data.ratio,
    duration: videoNode.data.duration,
    generateAudio: videoNode.data.generateAudio,
    enableWebSearch: videoNode.data.enableWebSearch,
    watermark: videoNode.data.watermark,
    returnLastFrame: videoNode.data.returnLastFrame,
    ...(options.tokenEstimateSnapshot
      ? { tokenEstimateSnapshot: cloneTokenEstimateSnapshot(options.tokenEstimateSnapshot) }
      : {}),
  }
  const referenceContent = references.flatMap<VideoContentItem>((reference, index) => {
    if (isWorkflowGeneratedImageInputReference(reference)) return []
    const mapping = referenceEntries[index]?.mapping
    if (!mapping || mapping.mediaType !== reference.mediaType) {
      throw new WorkflowAssetMentionError('incompatible_handles')
    }
    if (mapping.contentType === 'image_url') {
      if (!isWorkflowImageReferenceRole(reference.role)) {
        throw new WorkflowAssetMentionError('incompatible_handles')
      }
      return [
        {
          type: mapping.contentType,
          image_url: { url: reference.resolvedUrl },
          role: reference.role,
          assetType: mapping.mediaType,
        },
      ]
    }
    if (mapping.contentType === 'video_url') {
      return [
        {
          type: mapping.contentType,
          video_url: { url: reference.resolvedUrl },
          role: mapping.role,
          assetType: mapping.mediaType,
        },
      ]
    }
    return [
      {
        type: mapping.contentType,
        audio_url: { url: reference.resolvedUrl },
        role: mapping.role,
        assetType: mapping.mediaType,
      },
    ]
  })
  const request: VideoGenerationRequest = {
    provider: snapshot.provider,
    conversationId: options.conversationId,
    model: snapshot.model,
    ...(snapshot.modelConfigId ? { modelConfigId: snapshot.modelConfigId } : {}),
    prompt,
    ...parseVideoOperationParameters(videoNode.data),
    mode: generationMode,
    content: [{ type: 'text', text: prompt }, ...referenceContent],
    resolution: snapshot.resolution,
    ratio: snapshot.ratio,
    duration: snapshot.duration,
    generateAudio: snapshot.generateAudio,
    watermark: snapshot.watermark,
    returnLastFrame: snapshot.returnLastFrame,
    ...(snapshot.enableWebSearch ? { tools: [{ type: 'web_search' as const }] } : {}),
  }

  return { request, snapshot, inputFingerprint: getWorkflowInputFingerprint(snapshot) }
}

export const buildWorkflowVideoRequestWithGeneratedImages = (
  skeleton: VideoGenerationRequest,
  snapshot: WorkflowInputSnapshot,
  generatedImages: readonly ResolvedWorkflowTransportReference[],
): VideoGenerationRequest => {
  const generatedBySource = new Map(
    generatedImages.map(
      (item) =>
        [
          JSON.stringify([item.source.workflowId, item.source.runId, item.source.outputId, item.source.artifactId]),
          item,
        ] as const,
    ),
  )
  const mediaRank = { Image: 0, Video: 1, Audio: 2 } as const
  const references = [...snapshot.references].sort(
    (left, right) => mediaRank[left.mediaType] - mediaRank[right.mediaType] || left.order - right.order,
  )
  const content = references.map<VideoContentItem>((reference) => {
    let resolvedUrl: string
    if (isWorkflowGeneratedImageInputReference(reference)) {
      const key = JSON.stringify([
        reference.source.workflowId,
        reference.source.runId,
        reference.source.outputId,
        reference.source.artifactId,
      ])
      const resolved = generatedBySource.get(key)
      if (!resolved || resolved.contentHash !== reference.contentHash) {
        throw new WorkflowGeneratedReferenceError('upstream_image_identity_mismatch')
      }
      resolvedUrl = resolved.resolvedUrl
    } else {
      resolvedUrl = reference.resolvedUrl
    }
    if (reference.mediaType === 'Image') {
      if (!isWorkflowImageReferenceRole(reference.role)) {
        throw new WorkflowAssetMentionError('incompatible_handles')
      }
      return { type: 'image_url', image_url: { url: resolvedUrl }, role: reference.role, assetType: 'Image' }
    }
    if (reference.mediaType === 'Video')
      return { type: 'video_url', video_url: { url: resolvedUrl }, role: 'reference_video', assetType: 'Video' }
    return { type: 'audio_url', audio_url: { url: resolvedUrl }, role: 'reference_audio', assetType: 'Audio' }
  })
  return {
    ...structuredClone(skeleton),
    ...parseVideoOperationParameters(snapshot as unknown as Record<string, unknown>),
    mode: snapshot.generationMode ?? skeleton.mode,
    content: [{ type: 'text', text: snapshot.prompt }, ...content],
  }
}
