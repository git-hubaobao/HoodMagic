import type { AssetItem, AssetType, WorkflowDocument, WorkflowNodeRun } from '@hoodmagic/video-core'

import { rendererError } from '../i18n'
import type { CanvasPoint } from './canvasCommandModel'
import { addAssetNode, bindAssetToNode } from './canvasModel'
import { expandCanvasSelectionIds } from './canvasMultiSelectionModel'
import type { CanvasNodeController } from './canvasNodeController'
import { defaultCanvasNodeSize } from './canvasNodeGeometry'

export const REFERENCE_PICKER_ESTIMATED_SIZE = { width: 320, height: 360 } as const
export const REFERENCE_ASSET_OFFSET_X = 300

export { defaultCanvasNodeSize }

export const getExpandedCanvasSelectionIds = (
  controller: CanvasNodeController,
  document: WorkflowDocument,
): Set<string> =>
  // Legacy name retained for command callers; the default range is exact nodes.
  // Explicit group actions select their member IDs before dispatching commands.
  expandCanvasSelectionIds(
    document.nodes,
    new Set(controller.flowNodes.filter((node) => node.selected).map((node) => node.id)),
  )

export type CanvasAssetInsertion = Readonly<{
  assetId: string
  position: CanvasPoint
}>

export type CanvasAssetBindingTarget =
  | Readonly<{
      /** Legacy node source-asset binding. */
      nodeId: string
      mediaType: AssetType
      kind?: 'source_asset'
    }>
  | Readonly<{
      /** Main-owned library material mention insertion for a video prompt. */
      kind: 'video_prompt_material'
      nodeId: string
      serializedPromptWithPlaceholder: string
    }>
  | Readonly<{
      /** Main-owned audio-only material reference insertion. */
      kind: 'audio_prompt_material'
      nodeId: string
      serializedPromptWithPlaceholder: string
    }>

export const isVideoPromptMaterialLibraryTarget = (
  target: CanvasAssetBindingTarget | undefined,
): target is Extract<CanvasAssetBindingTarget, { kind: 'video_prompt_material' }> =>
  target?.kind === 'video_prompt_material'

export const isAudioPromptMaterialLibraryTarget = (
  target: CanvasAssetBindingTarget | undefined,
): target is Extract<CanvasAssetBindingTarget, { kind: 'audio_prompt_material' }> =>
  target?.kind === 'audio_prompt_material'

export type CanvasPortDragIntent = Readonly<{
  nodeId: string
  handleId?: string
  handleType: 'source' | 'target'
}>

export const pointerClientPoint = (event: MouseEvent | TouchEvent): CanvasPoint => {
  if ('changedTouches' in event) {
    const touch = event.changedTouches[0] ?? event.touches[0]
    return touch ? { x: touch.clientX, y: touch.clientY } : { x: 0, y: 0 }
  }
  return { x: event.clientX, y: event.clientY }
}

export const PORT_TARGET_HANDLE_BY_SOURCE = {
  text: 'prompt',
  image: 'referenceImages',
  video: 'referenceVideos',
  audio: 'referenceAudios',
} as const

export const connectedTextInput = (
  workflow: WorkflowDocument,
  nodeId: string,
  inline: string,
  textGenerationViews?: ReadonlyMap<string, { activeText?: string }>,
): string => {
  const promptEdge = workflow.edges.find((edge) => edge.targetNodeId === nodeId && edge.targetHandle === 'prompt')
  if (!promptEdge) return inline.trim()
  const source = workflow.nodes.find((node) => node.id === promptEdge.sourceNodeId)
  if (source?.type === 'prompt') return source.data.text.trim()
  if (source?.type === 'text_generation') {
    return (
      textGenerationViews?.get(source.id)?.activeText ??
      source.data.documentText ??
      source.data.output ??
      ''
    ).trim()
  }
  return ''
}

export const canvasAssetTypeFromFile = (file: File): AssetType | undefined => {
  if (file.type.startsWith('image/')) return 'Image'
  if (file.type.startsWith('video/')) return 'Video'
  if (file.type.startsWith('audio/')) return 'Audio'
  const extension = file.name.split('.').pop()?.toLowerCase()
  if (extension && ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff'].includes(extension)) return 'Image'
  if (extension && ['mp4', 'mov', 'webm', 'mkv'].includes(extension)) return 'Video'
  if (extension && ['mp3', 'wav', 'm4a', 'aac', 'ogg'].includes(extension)) return 'Audio'
  return undefined
}

export const createCanvasAssetInsertionCoordinator = (): Readonly<{
  setAnchor: (position: CanvasPoint) => void
  clear: () => void
  resolve: (assetId: string, fallback: CanvasPoint, explicit?: CanvasPoint) => CanvasAssetInsertion
}> => {
  let anchor: CanvasPoint | undefined
  return {
    setAnchor: (position) => {
      anchor = { ...position }
    },
    clear: () => {
      anchor = undefined
    },
    resolve: (assetId, fallback, explicit) => {
      const position = explicit ?? anchor ?? fallback
      anchor = undefined
      return { assetId, position: { ...position } }
    },
  }
}

export const insertCanvasAssetByStableId = (
  workflow: WorkflowDocument,
  assets: readonly AssetItem[],
  insertion: CanvasAssetInsertion,
): WorkflowDocument => {
  const asset = assets.find((candidate) => candidate.id === insertion.assetId)
  if (!asset) throw rendererError('activeAssetOnly')
  return addAssetNode(workflow, asset, insertion.position)
}

export const bindCanvasAssetByStableId = (
  workflow: WorkflowDocument,
  assets: readonly AssetItem[],
  nodeId: string,
  assetId: string,
): WorkflowDocument => {
  const asset = assets.find((candidate) => candidate.id === assetId)
  if (!asset) throw rendererError('activeAssetOnly')
  return bindAssetToNode(workflow, nodeId, asset)
}

export const createCanvasRunCommandId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `workflow-command-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export const isTerminalCanvasRun = (run: WorkflowNodeRun): boolean =>
  ['succeeded', 'failed', 'cancelled', 'expired', 'interrupted'].includes(run.status)

export const hasMultipleCanvasTouches = (event: unknown): boolean => {
  if (!event || typeof event !== 'object' || !('touches' in event)) return false
  const touches = (event as { touches?: { length?: number } }).touches
  return typeof touches?.length === 'number' && touches.length > 1
}
