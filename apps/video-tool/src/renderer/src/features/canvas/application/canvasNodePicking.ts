import type {
  AssetType,
  CanvasOperation,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowFrameInput,
  WorkflowNode,
  WorkflowOutputSelection,
} from '@hoodmagic/video-core'
import { replaceVideoOperationSourcePrompt } from '../../../components/generation/SharedOperationDraft'
import {
  type CanvasConnectionCapabilities,
  coordinateCanvasConnectionAttempt,
} from '../../../workflow/canvasConnectionFeedback'
import { isCanvasPrimaryVideoEdge } from '../../../workflow/canvasPrimaryVideoSource'
import type { CanvasMaterialTarget } from './canvasMaterialBinding'
import {
  connectCanvasEdges,
  disconnectCanvasEdges,
  exactCanvasOperationBatch,
  replaceCanvasNodes,
} from './canvasSemanticOperations'
export type CanvasNodePick = {
  targetNodeId: string
  sourceNodeId: string
  targetHandle: 'referenceImages' | 'referenceVideos' | 'referenceAudios'
  mediaType: AssetType
  purpose?: CanvasMaterialTarget | undefined
}
export function canvasPickBinding(
  source: WorkflowNode,
  selected?: WorkflowOutputSelection,
): NonNullable<WorkflowEdge['binding']> {
  if (source.type === 'prompt' || source.type === 'text_generation')
    return { mode: 'follow_active', sourceNodeId: source.id }
  if (source.type === 'image_asset' || source.type === 'video_asset' || source.type === 'audio_asset') {
    if (source.data.status !== 'Active' || source.data.placeholder) throw Error('原件不可用 / Original unavailable')
    return { mode: 'asset', sourceNodeId: source.id, assetId: source.data.assetId }
  }
  if (source.type === 'imported_result') return { mode: 'imported', sourceNodeId: source.id, ...source.data.reference }
  if (source.importedSelection)
    return {
      mode: 'imported',
      sourceNodeId: source.id,
      snapshotId: source.importedSelection.snapshotId,
      outputId: source.importedSelection.outputId,
    }
  if ((source.type === 'image_result' || source.type === 'audio_result') && 'binding' in source.data)
    return source.data.binding
  const selection =
    selected ??
    (source.type === 'image_generation' || source.type === 'video_generation' ? source.data.selection : undefined)
  if (!selection && source.type === 'image_generation' && !source.data.selectedRunId && !source.data.selectedOutputId) {
    const asset = source.data.sourceAsset
    if (asset?.status === 'Active' && asset.assetId)
      return { mode: 'asset', sourceNodeId: source.id, assetId: asset.assetId }
  }
  if (selection?.availability !== 'available' || !selection.runId || !selection.artifactId)
    throw Error('原件不可用 / Original unavailable')
  return { mode: 'pinned', sourceNodeId: source.id, runId: selection.runId, artifactId: selection.artifactId }
}
export function pickCanvasNode(
  workflow: WorkflowDocument,
  pick: CanvasNodePick,
  capabilities?: CanvasConnectionCapabilities,
  selection?: WorkflowOutputSelection,
  capturedBinding?: NonNullable<WorkflowEdge['binding']>,
): { workflow: WorkflowDocument; operations: readonly CanvasOperation[] } {
  const target = workflow.nodes.find((n) => n.id === pick.targetNodeId)
  const source = workflow.nodes.find((n) => n.id === pick.sourceNodeId)
  if (!target || !source || source.id === target.id) throw Error('无法引用此节点 / Invalid source')
  const kind = source.type === 'imported_result' ? source.data.mediaKind : source.type === 'prompt' ? 'text' : source.type.split('_')[0]
  const textContext = target.type === 'text_generation' && kind === 'text'
  const mixed =
    target.type === 'text_generation' || target.type === 'video_generation' &&
    ['reference', 'edit'].includes(target.data.generationMode ?? '') &&
    (!pick.purpose || pick.purpose === 'reference')
  const audioMixed =
    target.type === 'audio_generation' &&
    capabilities?.audioModels
      ?.find((m) => m.id === target.data.modelConfigId)
      ?.referencePolicy?.acceptedMedia.includes(kind ?? '')
  if ((mixed || audioMixed) && ['image', 'video', 'audio'].includes(kind ?? ''))
    pick = {
      ...pick,
      mediaType: kind === 'image' ? 'Image' : kind === 'video' ? 'Video' : 'Audio',
      targetHandle: kind === 'image' ? 'referenceImages' : kind === 'video' ? 'referenceVideos' : 'referenceAudios',
    }
  if (!textContext && kind !== pick.mediaType.toLowerCase()) throw Error('素材类型不匹配 / Media type mismatch')
  const targetHandle = textContext ? 'prompt' : pick.targetHandle
  if (target.type === 'video_generation' && target.data.generationMode === 'text_only')
    throw Error('当前模式不支持素材 / References unsupported')
  const binding = capturedBinding ? structuredClone(capturedBinding) : canvasPickBinding(source, selection)
  const role = pick.purpose === 'first_frame' || pick.purpose === 'last_frame' ? pick.purpose : undefined
  const slots = target.type === 'video_generation' ? (target.data.frameInputs?.slots ?? []) : []
  if (role && slots.some((s) => s.role !== role && s.sourceNodeId === source.id))
    throw Error('首尾帧需要不同来源 / Choose a different frame source')
  const old = role ? slots.find((s) => s.role === role) : undefined
  const single = role || pick.purpose === 'primary_image' || pick.purpose === 'primary_video'
  const removed = workflow.edges.filter(
    (e) =>
      e.targetNodeId === target.id &&
      (role
        ? e.id === old?.edgeId
        : pick.purpose === 'primary_video' && target.type === 'video_generation'
          ? isCanvasPrimaryVideoEdge(workflow, target, e)
          : single && e.targetHandle === targetHandle),
  )
  const base = { ...workflow, edges: workflow.edges.filter((e) => !removed.includes(e)) }
  const existing = base.edges.find(
    (e) => e.sourceNodeId === source.id && e.targetNodeId === target.id && e.targetHandle === targetHandle,
  )
  if (existing && !single) return { workflow, operations: [] }
  let next = base
  if (!existing) {
    let failure = ''
    const result = coordinateCanvasConnectionAttempt({
      workflow: base,
      connection: { source: source.id, sourceHandle: kind, target: target.id, targetHandle },
      ...(capabilities && pick.purpose !== 'primary_image' && pick.purpose !== 'primary_video' ? { capabilities } : {}),
      language: 'zh',
      commit: (value) => {
        next = value
      },
      onError: (message) => {
        failure = message
      },
    })
    if (result !== 'connected') throw Error(failure || '无法连接 / Cannot connect')
  }
  const edge = existing ?? next.edges.find((e) => !base.edges.some((old) => old.id === e.id))
  if (!edge) throw Error('Connection unavailable')
  // A rebind can free a numeric edge ID. Reusing it for the new source would
  // turn an append into a replacement when the authoritative receipt is diffed.
  const fixed = {
    ...edge,
    ...(!existing && workflow.edges.some((previous) => previous.id === edge.id)
      ? { id: `edge-${crypto.randomUUID()}` }
      : {}),
    binding,
    ...(role ? { inputRole: role } : {}),
  }
  next = { ...next, edges: next.edges.map((e) => (e.id === edge.id ? fixed : e)) }
  let replacement: WorkflowNode | undefined
  if (role && target.type === 'video_generation') {
    const frameSource: WorkflowFrameInput['source'] =
      binding?.mode === 'asset'
        ? { kind: 'asset', assetId: binding.assetId }
        : binding?.mode === 'pinned'
          ? { kind: 'generation_artifact', runId: binding.runId, artifactId: binding.artifactId }
          : binding?.mode === 'imported'
            ? { kind: 'imported', snapshotId: binding.snapshotId, outputId: binding.outputId }
            : (() => {
                throw Error('Frame identity unavailable')
              })()
    replacement = {
      ...target,
      data: {
        ...target.data,
        frameInputs: {
          version: 1,
          slots: [
            ...slots.filter((s) => s.role !== role),
            { role, edgeId: fixed.id, sourceNodeId: source.id, source: frameSource },
          ].sort((a, b) => (a.role === b.role ? 0 : a.role === 'first_frame' ? -1 : 1)),
        },
      },
    }
  }
  if (pick.purpose === 'primary_image' && target.type === 'image_generation') {
    if (binding.mode !== 'asset' && binding.mode !== 'pinned')
      throw Error('Restore the imported original as a material before rebinding')
    const {
      invocationInputs: _oldInputs,
      editSizeOverride: _oldSize,
      sourceAsset: _oldAsset,
      imageEditorSource: _oldSource,
      ...data
    } = target.data
    replacement = {
      ...target,
      data: {
        ...data,
        imageEditorSource: {
          sourceNodeId: source.id,
          edgeId: fixed.id,
          ...(binding.mode === 'asset'
            ? { assetId: binding.assetId }
            : { runId: binding.runId, artifactId: binding.artifactId }),
        },
      },
    }
  }
  if (pick.purpose === 'primary_video' && target.type === 'video_generation') {
    const primarySource =
      binding?.mode === 'asset'
        ? { kind: 'asset' as const, assetId: binding.assetId }
        : binding?.mode === 'pinned'
          ? {
              kind: 'generation_artifact' as const,
              runId: binding.runId,
              artifactId: binding.artifactId,
            }
          : undefined
    const {
      primarySource: _oldPrimary,
      sourceAsset: _oldAsset,
      primarySourceNodeId: _oldNode,
      ...data
    } = replaceVideoOperationSourcePrompt(target.data, primarySource)
    replacement = {
      ...target,
      data: {
        ...data,
        primarySourceNodeId: source.id,
        ...(primarySource ? { primarySource } : {}),
        ...(source.type === 'video_asset' ? { sourceAsset: source.data } : {}),
      },
    }
  }
  if (replacement) next = { ...next, nodes: next.nodes.map((n) => (n.id === target.id ? replacement! : n)) }
  const operations: CanvasOperation[] = [
    ...(removed.length ? [disconnectCanvasEdges(removed.map((e) => e.id))] : []),
    ...(!existing ? [connectCanvasEdges([fixed])] : [{ type: 'replace_edges' as const, edges: [fixed] }]),
    ...(replacement ? [replaceCanvasNodes([replacement])] : []),
  ]
  return { workflow: next, operations: exactCanvasOperationBatch(workflow, next, operations) }
}
