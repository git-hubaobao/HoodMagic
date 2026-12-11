import {
  type AssetItem,
  parseWorkflowMaterialMentions,
  type WorkflowEdge,
  type WorkflowNode,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import type { VideoToolApi } from '../../../../shared/video'
import { referenceAssetNodeData } from '../../workflow/canvasAssetBindings'
import type { SharedOperationDraft as VideoOperationDraft } from './SharedOperationDraft'
import { type VideoOperationOpenRequest, videoOperationLabel } from './videoOperationModel'

/** Both surfaces use identity-only production APIs and captured dialog state. */
export async function submitVideoOperation(
  api: VideoToolApi,
  request: VideoOperationOpenRequest,
  draft: VideoOperationDraft,
  sourceAsset?: AssetItem,
  references: readonly AssetItem[] = [],
): Promise<void> {
  draft = structuredClone(draft)
  references = structuredClone(references)
  if (!draft.source) throw new Error('Choose a source video')
  if (
    request.operation === 'edit' &&
    draft.annotationPrompt &&
    !parseWorkflowMaterialMentions(draft.prompt).some((segment) => segment.type === 'text' && segment.text.trim())
  )
    throw Error('Enter video instructions')
  const primarySource = draft.source
  const seenReferences = new Set<string>()
  references = references.filter((asset) => {
    if (primarySource.kind === 'asset' && asset.id === primarySource.assetId) return false
    if (seenReferences.has(asset.id)) return false
    seenReferences.add(asset.id)
    return true
  })
  const parameters = {
    ...(draft.providerResources ? {providerResources:structuredClone(draft.providerResources)} : {}),
    ...(draft.officialRegistrations ? {officialRegistrations:structuredClone(draft.officialRegistrations)} : {}),
    ...(draft.bailian ? {bailian:structuredClone(draft.bailian)} : {}),
    ...(draft.kling ? {kling:structuredClone(draft.kling)} : {}),
    ...(draft.attachments?.length ? { attachments: draft.attachments } : {}),
    modelConfigId: draft.modelConfigId,
    prompt: draft.prompt,

    primarySource: draft.source,
    resolution: draft.resolution,
    ratio: draft.aspectRatio ?? ('adaptive' as const),
    duration: draft.duration,
    outputFormat: draft.outputFormat,
    ...(draft.annotationDocument ? { annotationDocument: draft.annotationDocument } : {}),
    ...(draft.annotationPrompt ? { annotationPrompt: structuredClone(draft.annotationPrompt) } : {}),
    ...(draft.editRange ? { editRange: draft.editRange } : {}),
    ...(request.operation === 'extend' ? { extendDirection: draft.direction } : {}),
    generateAudio: draft.generateAudio ?? false,
    watermark: draft.watermark ?? false,
    returnLastFrame: draft.returnLastFrame ?? false,
    ...(draft.seed !== undefined ? { seed: draft.seed } : {}),
    ...(draft.cameraFixed !== undefined ? { cameraFixed: draft.cameraFixed } : {}),
    ...(draft.enableWebSearch ? { tools: [{ type: 'web_search' as const }] } : {}),
  }
  if (request.context.surface === 'chat') {
    await api.createVideoTask({
      ...parameters,
      mode: request.operation,
      conversationId: request.context.conversationId,
      model: '',
      content: [
        { type: 'text', text: draft.prompt },
        ...references.map((asset) =>
          asset.assetType === 'Image'
            ? { type: 'image_url' as const, image_url: { url: asset.assetUrl }, role: 'reference_image' as const }
            : asset.assetType === 'Video'
              ? { type: 'video_url' as const, video_url: { url: asset.assetUrl }, role: 'reference_video' as const }
              : { type: 'audio_url' as const, audio_url: { url: asset.assetUrl }, role: 'reference_audio' as const },
        ),
      ],
    })
  } else {
    const workflow = await api.getWorkflowForCanvasItem(request.context.canvasItemId)
    if (!workflow) throw Error(request.chinese ? '画布已不可用' : 'Canvas is unavailable')
    const nodeId = request.context.nodeId ?? crypto.randomUUID()
    const existing = workflow.nodes.find((node) => node.id === nodeId)
    if (request.context.nodeId && (!existing || existing.type !== 'video_generation'))
      throw Error(request.chinese ? '编辑目标已删除或已改变' : 'The edit target was deleted or changed')
    const { sourceAsset: _previousSource, ...retainedData } =
      existing?.type === 'video_generation' ? existing.data : { sourceAsset: undefined }
    const node: WorkflowVideoGenerationNode = {
      id: nodeId,
      type: 'video_generation',
      position: existing?.position ?? { x: 120, y: 120 },
      data: {
        ...retainedData,
        ...parameters,
        ...(sourceAsset ? { sourceAsset: referenceAssetNodeData(sourceAsset) } : {}),
        label: videoOperationLabel(request.operation, request.chinese),
        generationMode: request.operation,
        enableWebSearch: draft.enableWebSearch ?? false,
      },
    }
    const source = draft.source
    const edges =
      source.kind === 'generation_artifact' && request.sourceNodeId
        ? [
            ...workflow.edges,
            {
              id: crypto.randomUUID(),
              sourceNodeId: request.sourceNodeId,
              sourceHandle: 'video' as const,
              targetNodeId: nodeId,
              targetHandle: 'referenceVideos' as const,
              order: workflow.edges.filter(
                (edge) => edge.targetNodeId === nodeId && edge.targetHandle === 'referenceVideos',
              ).length,
              binding: {
                mode: 'pinned' as const,
                sourceNodeId: request.sourceNodeId,
                runId: source.runId,
                artifactId: source.artifactId,
              },
            },
          ]
        : workflow.edges
    const referenceNodes: WorkflowNode[] = references.map((asset, index) => ({
      id: crypto.randomUUID(),
      type: asset.assetType === 'Image' ? 'image_asset' : asset.assetType === 'Video' ? 'video_asset' : 'audio_asset',
      position: { x: node.position.x - 300, y: node.position.y + index * 180 },
      data: referenceAssetNodeData(asset),
    }))
    const referenceEdges: WorkflowEdge[] = referenceNodes.map((reference, index) => ({
      id: crypto.randomUUID(),
      sourceNodeId: reference.id,
      sourceHandle: reference.type === 'image_asset' ? 'image' : reference.type === 'video_asset' ? 'video' : 'audio',
      targetNodeId: nodeId,
      targetHandle:
        reference.type === 'image_asset'
          ? 'referenceImages'
          : reference.type === 'video_asset'
            ? 'referenceVideos'
            : 'referenceAudios',
      order:
        edges.filter(
          (edge) =>
            edge.targetNodeId === nodeId &&
            edge.targetHandle ===
              (reference.type === 'image_asset'
                ? 'referenceImages'
                : reference.type === 'video_asset'
                  ? 'referenceVideos'
                  : 'referenceAudios'),
        ).length + referenceNodes.slice(0, index).filter((node) => node.type === reference.type).length,
    }))
    const saved = await api.saveWorkflow({
      workflow: {
        ...workflow,
        edges: [...edges, ...referenceEdges],
        nodes: [
          ...(existing ? workflow.nodes.map((item) => (item.id === nodeId ? node : item)) : [...workflow.nodes, node]),
          ...referenceNodes,
        ],
      },
      expectedRevision: workflow.revision,
    })
    await api.startCanvasNodeGeneration({
      workflowId: saved.id,
      nodeId,
      expectedWorkflowRevision: saved.revision,
      commandId: crypto.randomUUID(),
    })
  }
}
