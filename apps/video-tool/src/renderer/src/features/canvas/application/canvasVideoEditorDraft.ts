import type { AssetItem, WorkflowDocument, WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import type { SharedOperationDraft } from '../../../components/generation/SharedOperationDraft'
import { removeWorkflowEdges } from '../../../workflow/canvasModel'
import { bindCanvasMaterials } from './canvasMaterialBinding'
import {
  addCanvasNodes,
  connectCanvasEdges,
  disconnectCanvasEdges,
  exactCanvasOperationBatch,
  replaceCanvasEdges,
  replaceCanvasNodes,
} from './canvasSemanticOperations'

export const canvasVideoEditorContext = (workflowId: string, node: WorkflowVideoGenerationNode): string =>
  JSON.stringify([workflowId, node.id, node.data.generationMode, node.data.modelConfigId, node.data.primarySource])

export const canvasVideoEditorDraft = (
  workflow: WorkflowDocument,
  node: WorkflowVideoGenerationNode,
): SharedOperationDraft => {
  const primaryAssetId = node.data.primarySource?.kind === 'asset' ? node.data.primarySource.assetId : undefined
  const references = new Set((node.data.operationReferenceAssets ?? []).map((asset) => asset.assetId))
  for (const edge of workflow.edges.filter((edge) => edge.targetNodeId === node.id && edge.targetHandle !== 'prompt')) {
    const source = workflow.nodes.find((candidate) => candidate.id === edge.sourceNodeId)
    if (
      source &&
      ['image_asset', 'video_asset', 'audio_asset'].includes(source.type) &&
      'assetId' in source.data &&
      source.data.assetId !== primaryAssetId
    )
      references.add(source.data.assetId)
  }
  if (primaryAssetId) references.delete(primaryAssetId)
  return {
    referenceAssetIds: [...references],
    prompt: node.data.prompt ?? '',
    modelConfigId: node.data.modelConfigId ?? '',
    ...(node.data.primarySource ? { source: node.data.primarySource } : {}),
    duration: node.data.duration,
    resolution: node.data.resolution,
    aspectRatio: node.data.ratio,
    outputFormat: node.data.outputFormat ?? 'mp4',
    direction: node.data.extendDirection ?? 'forward',
    generateAudio: node.data.generateAudio,
    watermark: node.data.watermark,
    returnLastFrame: node.data.returnLastFrame,
    enableWebSearch: node.data.enableWebSearch,
    ...(node.data.seed !== undefined ? { seed: node.data.seed } : {}),
    ...(node.data.attachments ? { attachments: [...node.data.attachments] } : {}),
    ...(node.data.editRange ? { editRange: node.data.editRange } : {}),
    ...(node.data.annotationDocument ? { annotationDocument: node.data.annotationDocument } : {}),
    ...(node.data.annotationPrompt ? { annotationPrompt: structuredClone(node.data.annotationPrompt) } : {}),
  }
}

/** One semantic graph transaction; the window never edits graph edges while its working copy changes. */
export const saveCanvasVideoEditorDraft = (
  current: WorkflowDocument,
  nodeId: string,
  saved: SharedOperationDraft,
  assets: readonly AssetItem[],
) => {
  const node = current.nodes.find(
    (candidate): candidate is WorkflowVideoGenerationNode =>
      candidate.id === nodeId && candidate.type === 'video_generation',
  )
  if (
    !node ||
    JSON.stringify(node.data.primarySource) !== JSON.stringify(saved.source) ||
    node.data.modelConfigId !== saved.modelConfigId
  )
    throw Error('编辑上下文已改变，请重新打开窗口')
  const primaryAssetId = saved.source?.kind === 'asset' ? saved.source.assetId : undefined
  const selected = [...new Set(saved.referenceAssetIds)].filter((id) => id !== primaryAssetId)
  const incoming = current.edges.filter((edge) => edge.targetNodeId === nodeId && edge.targetHandle !== 'prompt')
  const removed = incoming.filter((edge) => {
    const source = current.nodes.find((candidate) => candidate.id === edge.sourceNodeId)
    return (
      source &&
      ['image_asset', 'video_asset', 'audio_asset'].includes(source.type) &&
      'assetId' in source.data &&
      source.data.assetId !== primaryAssetId &&
      !selected.includes(source.data.assetId)
    )
  })
  let next = removeWorkflowEdges(
    current,
    removed.map((edge) => edge.id),
  )
  for (const id of selected) {
    const linked = next.edges.some(
      (edge) =>
        edge.targetNodeId === nodeId &&
        next.nodes.some(
          (source) => source.id === edge.sourceNodeId && 'assetId' in source.data && source.data.assetId === id,
        ),
    )
    if (linked) continue
    const asset = assets.find((candidate) => candidate.id === id && candidate.status === 'Active')
    if (!asset) throw Error('辅助素材不可用，请重新选择')
    next = bindCanvasMaterials(next, nodeId, [asset], 'reference').next
  }
  const data: WorkflowVideoGenerationNode['data'] = {
    ...node.data,
    prompt: saved.prompt,
    outputFormat: saved.outputFormat,
    operationReferenceAssets: [],
  }
  if (saved.annotationDocument) data.annotationDocument = saved.annotationDocument
  else delete data.annotationDocument
  if (saved.annotationPrompt) data.annotationPrompt = structuredClone(saved.annotationPrompt)
  else delete data.annotationPrompt
  if (saved.editRange) data.editRange = saved.editRange
  else delete data.editRange
  if (saved.attachments) data.attachments = saved.attachments
  else delete data.attachments
  next = { ...next, nodes: next.nodes.map((candidate) => (candidate.id === nodeId ? { ...node, data } : candidate)) }
  const added = next.nodes.filter((candidate) => !current.nodes.some((old) => old.id === candidate.id))
  const addedEdges = next.edges.filter((edge) => !current.edges.some((old) => old.id === edge.id))
  const changedEdges = next.edges.filter((edge) =>
    current.edges.some((old) => old.id === edge.id && JSON.stringify(old) !== JSON.stringify(edge)),
  )
  const operations = [
    ...(added.length ? [addCanvasNodes(added)] : []),
    replaceCanvasNodes([{ ...node, data }]),
    ...(removed.length ? [disconnectCanvasEdges(removed.map((edge) => edge.id))] : []),
    ...(changedEdges.length ? [replaceCanvasEdges(changedEdges)] : []),
    ...(addedEdges.length ? [connectCanvasEdges(addedEdges)] : []),
  ]
  return { next, operations: exactCanvasOperationBatch(current, next, operations) }
}
