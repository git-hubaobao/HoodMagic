import type { AssetItem, CanvasOperation, WorkflowDocument, WorkflowNode } from '@hoodmagic/video-core'
import { replaceVideoOperationSourcePrompt } from '../../../components/generation/SharedOperationDraft'
import { referenceAssetNodeData } from '../../../workflow/canvasAssetBindings'
import { insertAndConnectReferenceAsset } from '../../../workflow/canvasModel'
import {
  addCanvasNodes,
  connectCanvasEdges,
  disconnectCanvasEdges,
  exactCanvasOperationBatch,
  replaceCanvasNodes,
} from './canvasSemanticOperations'

export type CanvasMaterialTarget = 'reference' | 'primary_image' | 'primary_video' | 'first_frame' | 'last_frame'
export const canvasMaterialContext = (node: WorkflowNode): string =>
  node.type === 'video_generation'
    ? `${node.type}:${node.data.generationMode}:${node.data.modelConfigId}`
    : node.type === 'image_generation'
      ? `${node.type}:${node.data.functionMode}:${node.data.modelConfigId}`
      : node.type === 'audio_generation'
        ? `${node.type}:${node.data.audioIntent}:${node.data.modelConfigId}`
        : node.type === 'text_generation'
          ? `${node.type}:${node.data.modelConfigId}:${node.data.model}`
          : `${node.type}:${'assetId' in node.data ? node.data.assetId : ''}`
export function acceptsCanvasMaterial(node: WorkflowNode, target: CanvasMaterialTarget, media: string): boolean {
  if (node.type === 'image_generation' && node.data.functionMode === 'image_editor' && target === 'reference')
    return false
  if (target === 'primary_image') return node.type === 'image_generation' && media === 'Image'
  if (target === 'primary_video')
    return (
      node.type === 'video_generation' &&
      ['edit', 'extend'].includes(node.data.generationMode ?? '') &&
      media === 'Video'
    )
  if (target === 'first_frame' || target === 'last_frame')
    return (
      node.type === 'video_generation' &&
      media === 'Image' &&
      (node.data.generationMode === 'first_last_frame' ||
        node.data.generationMode === (target === 'first_frame' ? 'first_frame' : 'last_frame'))
    )
  return node.type === 'text_generation'
    ? ['Image', 'Video', 'Audio'].includes(media)
    : node.type === 'audio_generation'
      ? node.data.audioIntent === 'video_to_sound' && media === 'Video'
    : node.type === 'image_generation'
    ? media === 'Image'
    : node.type === 'video_generation' &&
        !['first_frame', 'first_last_frame', 'last_frame'].includes(node.data.generationMode ?? '') &&
        ['Image', 'Video', 'Audio'].includes(media)
}
export function bindCanvasMaterials(
  current: WorkflowDocument,
  nodeId: string,
  assets: readonly AssetItem[],
  target: CanvasMaterialTarget,
  replaceEdgeId?: string,
): { next: WorkflowDocument; operations: readonly CanvasOperation[] } {
  const node = current.nodes.find((n) => n.id === nodeId)
  if (node?.type === 'image_generation' && node.data.functionMode === 'image_editor' && target === 'reference')
    throw Error('蒙版编辑暂不支持辅助参考')
  if (
    !node ||
    !assets.length ||
    assets.some((asset) => asset.status !== 'Active' || !acceptsCanvasMaterial(node, target, asset.assetType))
  )
    throw Error('素材类型与所选输入位置不符')
  if (target !== 'reference' && assets.length !== 1) throw Error('此输入位置只能选择一个素材')
  let next = current
  if (node.type === 'audio_generation') {
    if (target !== 'reference' || node.data.audioIntent !== 'video_to_sound' || assets.length !== 1)
      throw Error('视频生音效只能选择一份视频')
    const references = current.edges.filter((edge) => edge.targetNodeId === nodeId && edge.sourceHandle !== 'text')
    if (replaceEdgeId) {
      if (references.length !== 1 || references[0]?.id !== replaceEdgeId || references[0]?.sourceHandle !== 'video')
        throw Error('视频引用已变化，请重新选择要替换的素材')
      next = { ...current, edges: current.edges.filter((edge) => edge.id !== replaceEdgeId) }
    } else if (references.length) throw Error('已有视频输入，请使用替换操作')
  } else if (replaceEdgeId) throw Error('此输入不支持视频音效引用替换')
  if (target === 'primary_image' || target === 'primary_video') {
    const asset = assets[0]!
    if (node.type === 'image_generation') {
      const data = { ...node.data, sourceAsset: referenceAssetNodeData(asset) }
      delete data.invocationInputs
      delete data.editSizeOverride
      if (node.data.functionMode === 'image_editor')
        data.imageEditorSource = { sourceNodeId: nodeId, assetId: asset.id }
      else delete data.imageEditorSource
      next = {
        ...next,
        nodes: next.nodes.map((n) => (n.id === nodeId ? { ...node, data } : n)),
        edges: next.edges.filter((edge) => edge.id !== node.data.imageEditorSource?.edgeId),
      }
    } else if (node.type === 'video_generation') {
      const old = node.data.primarySource
      const data = {
        ...replaceVideoOperationSourcePrompt(node.data, { kind: 'asset', assetId: asset.id }),
        sourceAsset: referenceAssetNodeData(asset),
        primarySource: { kind: 'asset' as const, assetId: asset.id },
        operationReferenceAssets: node.data.operationReferenceAssets?.filter((ref) => ref.assetId !== asset.id) ?? [],
      }
      delete data.primarySourceNodeId
      next = {
        ...next,
        nodes: next.nodes.map((n) => (n.id === nodeId ? { ...node, data } : n)),
        edges: next.edges.filter((edge) => {
          if (edge.targetNodeId !== nodeId || edge.targetHandle !== 'referenceVideos' || !old) return true
          if (old.kind === 'generation_artifact')
            return !(
              edge.binding?.mode === 'pinned' &&
              edge.binding.artifactId === old.artifactId &&
              edge.binding.runId === old.runId
            )
          const source = next.nodes.find((n) => n.id === edge.sourceNodeId)
          return !(old.kind === 'asset' && source?.type === 'video_asset' && source.data.assetId === old.assetId)
        }),
      }
    }
  } else {
    if (target !== 'reference' && !(node.type === 'video_generation' && node.data.frameInputs)) {
      const frames = next.edges
        .filter((e) => e.targetNodeId === nodeId && e.targetHandle === 'referenceImages')
        .sort((a, b) => a.order - b.order)
      const removals = new Set(
        frames
          .filter(
            (edge, index) =>
              ((edge as typeof edge & { inputRole?: string }).inputRole ??
                (index === 0 ? 'first_frame' : 'last_frame')) === target,
          )
          .map((e) => e.id),
      )
      next = { ...next, edges: next.edges.filter((e) => !removals.has(e.id)) }
    }
    for (const [index, asset] of assets.entries()) {
      const previous = new Set(next.edges.map((e) => e.id))
      next = insertAndConnectReferenceAsset(
        next,
        asset,
        {
          x: node.position.x - 320,
          y: node.position.y + (next.edges.filter((e) => e.targetNodeId === nodeId).length + index) * 48,
        },
        {
          targetNodeId: nodeId,
          ...(target !== 'reference' && !(node.type === 'video_generation' && node.data.frameInputs)
            ? { inputRole: target }
            : {}),
          targetHandle:
            asset.assetType === 'Image'
              ? 'referenceImages'
              : asset.assetType === 'Video'
                ? 'referenceVideos'
                : 'referenceAudios',
        },
      )
      if (node.type === 'audio_generation' && node.data.audioIntent === 'video_to_sound') {
        const added = next.edges.filter((edge) => !previous.has(edge.id))
        if (added.length !== 1 || added[0]!.sourceHandle !== 'video' || added[0]!.targetHandle !== 'referenceVideos')
          throw Error('The original video reference was not created.')
        // General Canvas asset connections may follow their source node. Audio
        // video input instead pins this selected asset in the same atomic batch.
        next = { ...next, edges: next.edges.map((edge) => edge.id === added[0]!.id
          ? { ...edge, binding: { mode: 'asset' as const, sourceNodeId: edge.sourceNodeId, assetId: asset.id } }
          : edge) }
      }
      if (target !== 'reference') {
        if (node.type === 'video_generation' && node.data.frameInputs) {
          const added = next.edges.find((edge) => !previous.has(edge.id))
          if (!added) throw Error('Frame asset connection was not created.')
          // Imports create a real candidate node first. The slot references its
          // asset identity; Main verifies it together with permanent node IDs.
          const slots = [
            ...node.data.frameInputs.slots.filter((slot) => slot.role !== target),
            {
              role: target,
              edgeId: added.id,
              sourceNodeId: added.sourceNodeId,
              source: { kind: 'asset' as const, assetId: asset.id },
            },
          ]
          next = {
            ...next,
            nodes: next.nodes.map((candidate) =>
              candidate.id === nodeId && candidate.type === 'video_generation'
                ? { ...candidate, data: { ...candidate.data, frameInputs: { version: 1 as const, slots } } }
                : candidate,
            ),
          }
          continue // New slots are the sole role truth; candidate edges keep no parallel frame role.
        }
        next = {
          ...next,
          edges: next.edges.map((edge) => (!previous.has(edge.id) ? { ...edge, inputRole: target } : edge)),
        }
        const frames = next.edges
          .filter((edge) => edge.targetNodeId === nodeId && edge.targetHandle === 'referenceImages')
          .sort(
            (a, b) =>
              (a.inputRole === 'first_frame' ? 0 : 1) - (b.inputRole === 'first_frame' ? 0 : 1) || a.order - b.order,
          )
        const orderById = new Map(frames.map((edge, index) => [edge.id, index]))
        next = {
          ...next,
          edges: next.edges.map((edge) =>
            orderById.has(edge.id) ? { ...edge, order: orderById.get(edge.id)! } : edge,
          ),
        }
      }
    }
  }
  const oldNodes = new Map(current.nodes.map((n) => [n.id, n]))
  const oldEdges = new Map(current.edges.map((e) => [e.id, e]))
  const newEdges = new Map(next.edges.map((e) => [e.id, e]))
  const added = next.nodes.filter((n) => !oldNodes.has(n.id))
  const replaced = next.nodes.filter(
    (n) => oldNodes.has(n.id) && JSON.stringify(n) !== JSON.stringify(oldNodes.get(n.id)),
  )
  const removed = current.edges.filter((e) => JSON.stringify(newEdges.get(e.id)) !== JSON.stringify(e)).map((e) => e.id)
  const connected = next.edges.filter((e) => JSON.stringify(oldEdges.get(e.id)) !== JSON.stringify(e))
  const operations = [
    ...(added.length ? [addCanvasNodes(added)] : []),
    ...(replaced.length ? [replaceCanvasNodes(replaced)] : []),
    ...(removed.length ? [disconnectCanvasEdges(removed)] : []),
    ...(connected.length ? [connectCanvasEdges(connected)] : []),
  ]
  return { next, operations: exactCanvasOperationBatch(current, next, operations) }
}
