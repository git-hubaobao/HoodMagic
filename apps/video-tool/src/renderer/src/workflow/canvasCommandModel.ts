import type { CanvasAssetSaveTarget } from './canvasAssetSaveTarget'
import type { ImageArtifactPublicDto } from '@hoodmagic/image-core'
import type { AssetType, WorkflowDocument, WorkflowNode } from '@hoodmagic/video-core'

import {
  hasWorkflowCapacityFor,
  createImageResultNodeFromArtifact,
  removeWorkflowEdges,
  removeWorkflowNode,
} from './canvasModel'
import { resolveCanvasImageResultGeometry } from './canvasNodeGeometry'
import { audioPortAcceptsReference, audioPortDestinationModel, type CanvasAudioPortContext } from './canvasAudioPortPolicy'
import { textPortAcceptsReference, textPortDestinationModel } from './canvasTextPortPolicy'

export type CanvasPoint = Readonly<{ x: number; y: number }>

export type CanvasPortCreationKind = 'text' | 'image' | 'video' | 'audio' | 'image_editor' | 'video_editor' | 'video_extender'

export const canvasSourceHandleForNode = (node: WorkflowNode): 'text' | 'image' | 'video' | 'audio' | undefined => {
  if (node.type === 'imported_result') return node.data.mediaKind
  if (node.type === 'prompt' || node.type === 'text_generation') return 'text'
  if (node.type === 'image_asset' || node.type === 'image_generation' || node.type === 'image_result') return 'image'
  if (node.type === 'video_asset' || node.type === 'video_generation' || node.type === 'video_result') return 'video'
  if (node.type === 'audio_asset' || node.type === 'audio_generation' || node.type === 'audio_result') return 'audio'
  return undefined
}

export const portCreateOptionsFor = (
  node: WorkflowNode | undefined,
  handleType: 'source' | 'target',
  audioContext?: CanvasAudioPortContext,
): readonly CanvasPortCreationKind[] => {
  if (!node) return []
  if (node.type === 'storyboard_source') return handleType === 'source' ? ['video'] : []
  if (handleType === 'target') {
    if (node.type === 'text_generation') return ['text',
      ...(textPortAcceptsReference(node, 'image', audioContext) ? ['image' as const] : []),
      ...(textPortAcceptsReference(node, 'video', audioContext) ? ['video' as const] : []),
      ...(textPortAcceptsReference(node, 'audio', audioContext) ? ['audio' as const] : []),
    ]
    if (node.type === 'audio_generation') return [
      'text',
      ...(audioPortAcceptsReference(node, 'audio', audioContext) ? ['audio' as const] : []),
      ...(audioPortAcceptsReference(node, 'image', audioContext) ? ['image' as const] : []),
      ...(audioPortAcceptsReference(node, 'video', audioContext) ? ['video' as const] : []),
    ]
    if (node.type === 'image_generation') return ['text', 'image']
    if (node.type === 'video_generation') return ['text', 'image', 'video', 'audio']
    return []
  }
  if (node.type === 'imported_result') {
    if (node.data.mediaKind === 'image') return ['image', 'image_editor', 'video', 'text']
    return node.data.mediaKind === 'video' ? ['video', ...(textPortDestinationModel(audioContext, 'video') ? ['text' as const] : [])] : []
  }
  const sourceHandle = canvasSourceHandleForNode(node)
  if (sourceHandle === 'text') return ['text', 'image', 'video', 'audio']
  if (sourceHandle === 'image') {
    return ['image', 'image_editor', 'video', 'text']
  }
  if (sourceHandle === 'video') {
    return ['video', 'video_editor', 'video_extender', ...(textPortDestinationModel(audioContext, 'video') ? ['text' as const] : [])]
  }
  return sourceHandle === 'audio'
    ? ['video', ...(audioPortDestinationModel(audioContext, 'audio') ? ['audio' as const] : []), ...(textPortDestinationModel(audioContext, 'audio') ? ['text' as const] : [])] : []
}

export function portCreateDisabledReasonsFor(
  node: WorkflowNode | undefined,
  handleType: 'source' | 'target',
  context: CanvasAudioPortContext | undefined,
  language: 'zh' | 'en',
): Partial<Record<CanvasPortCreationKind, string>> {
  if (!node || handleType !== 'source' || canvasSourceHandleForNode(node) !== 'image') return {}
  return {
    ...(!textPortDestinationModel(context, 'image') ? {
      text: language === 'zh' ? '请先配置支持图片输入的文本模型' : 'Configure a text model that supports image input first.',
    } : {}),
    ...(node.type === 'image_result' ? {
      image_editor: language === 'zh' ? '请先导入为图片素材，再创建图片编辑' : 'Import as an image asset before creating an image edit.',
    } : {}),
  }
}

export type CanvasFocusTarget = Readonly<{
  focus: (options?: FocusOptions) => void
  isConnected?: boolean
}>

export const isCanvasFocusTarget = (value: unknown): value is CanvasFocusTarget =>
  typeof value === 'object' && value !== null && 'focus' in value && typeof value.focus === 'function'

export const captureCanvasMenuFocusTarget = (
  candidate: unknown,
  fallback?: CanvasFocusTarget,
): CanvasFocusTarget | undefined => (isCanvasFocusTarget(candidate) ? candidate : fallback)

export const restoreCanvasMenuFocus = (
  target: CanvasFocusTarget | undefined,
  fallback?: CanvasFocusTarget,
  replacement?: CanvasFocusTarget,
): void => {
  const current = target?.isConnected === false ? replacement : (target ?? replacement)
  ;(current?.isConnected === false ? fallback : (current ?? fallback))?.focus({ preventScroll: true })
}

export const closeCanvasMenuAndRestoreFocus = (
  options: Readonly<{ restoreFocus: boolean }>,
  close: () => void,
  target: CanvasFocusTarget | undefined,
  fallback: CanvasFocusTarget | undefined,
  schedule: (callback: () => void) => void,
  resolveReplacement?: () => CanvasFocusTarget | undefined,
  shouldRestore: () => boolean = () => true,
): void => {
  close()
  if (options.restoreFocus) {
    schedule(() => {
      if (!shouldRestore()) {
        return
      }
      restoreCanvasMenuFocus(target, fallback, resolveReplacement?.())
      schedule(() => {
        if (shouldRestore()) {
          restoreCanvasMenuFocus(target, fallback, resolveReplacement?.())
        }
      })
    })
  }
}

export type CanvasMenuTarget =
  | Readonly<{ kind: 'pane' }>
  | Readonly<{ kind: 'node'; id: string; nodeType: WorkflowNode['type'] }>
  | Readonly<{ kind: 'edge'; id: string }>

export type CanvasMenuState = Readonly<{
  target: CanvasMenuTarget
  clientPoint: CanvasPoint
  flowPoint: CanvasPoint
}>

export const CANVAS_ASSET_DRAG_MIME = 'application/x-hoodmagic-asset'
export const CANVAS_TEXT_LIBRARY_DRAG_MIME = 'application/x-hoodmagic-text-library-item'

export type CanvasCommand =
  | Readonly<{ type: 'create-text'; position: CanvasPoint }>
  | Readonly<{ type: 'create-empty-asset'; mediaType: AssetType; position: CanvasPoint }>
  | Readonly<{ type: 'create-video'; position: CanvasPoint }>
  | Readonly<{ type: 'create-image'; position: CanvasPoint }>
  | Readonly<{ type: 'create-audio'; position: CanvasPoint }>
  | Readonly<{ type: 'create-storyboard'; position: CanvasPoint }>
  | Readonly<{ type: 'create-director'; position: CanvasPoint }>
  | Readonly<{ type: 'create-photocraft'; position: CanvasPoint }>
  | Readonly<{ type: 'create-sequence'; position: CanvasPoint }>
  | Readonly<{
      type: 'insert_image_artifact'
      source: Readonly<{ kind: 'image_artifact'; artifactId: string }>
      position: CanvasPoint
    }>
  | Readonly<{ type: 'open-assets'; position: CanvasPoint }>
  | Readonly<{ type: 'fit-view' }>
  | Readonly<{ type: 'run-node'; nodeId: string }>
  | Readonly<{ type: 'save-output'; nodeId: string; targetLibrary: CanvasAssetSaveTarget }>
  | Readonly<{ type: 'create-edit-branch'; nodeId: string }>
  | Readonly<{ type: 'duplicate-branch'; nodeId: string }>
  | Readonly<{ type: 'delete-node'; nodeId: string }>
  | Readonly<{ type: 'delete-edge'; edgeId: string }>
  | Readonly<{ type: 'delete-selection' }>
  | Readonly<{ type: 'copy-selection' }>
  | Readonly<{ type: 'paste-selection' }>
  | Readonly<{ type: 'undo' }>
  | Readonly<{ type: 'redo' }>

export const CANVAS_REACT_FLOW_DELETE_KEY_CODE: null = null

export type CanvasDeleteCommand = Extract<
  CanvasCommand,
  Readonly<{ type: 'delete-node' }> | Readonly<{ type: 'delete-edge' }> | Readonly<{ type: 'delete-selection' }>
>

export const executeCanvasDeleteCommand = (
  workflow: WorkflowDocument,
  command: CanvasDeleteCommand,
  selection: Readonly<{ nodeId?: string; edgeIds: ReadonlySet<string> }>,
  commit: (next: WorkflowDocument) => void,
): boolean => {
  if (command.type === 'delete-node') {
    if (!workflow.nodes.some((node) => node.id === command.nodeId)) {
      return false
    }
    commit(removeWorkflowNode(workflow, command.nodeId))
    return true
  }

  if (command.type === 'delete-edge') {
    if (!workflow.edges.some((edge) => edge.id === command.edgeId)) {
      return false
    }
    commit(removeWorkflowEdges(workflow, [command.edgeId]))
    return true
  }

  let next = workflow
  let changed = false
  if (selection.nodeId && workflow.nodes.some((node) => node.id === selection.nodeId)) {
    next = removeWorkflowNode(next, selection.nodeId)
    changed = true
  }
  const existingSelectedEdgeIds = [...selection.edgeIds].filter((edgeId) =>
    next.edges.some((edge) => edge.id === edgeId),
  )
  if (existingSelectedEdgeIds.length > 0) {
    next = removeWorkflowEdges(next, existingSelectedEdgeIds)
    changed = true
  }
  if (!changed) {
    return false
  }
  commit(next)
  return true
}

export const CANVAS_DELETE_OWNERSHIP = {
  reactFlowDeleteKeyCode: CANVAS_REACT_FLOW_DELETE_KEY_CODE,
  execute: executeCanvasDeleteCommand,
} as const

export const isCanvasCommandCapacityDisabled = (workflow: WorkflowDocument, command: CanvasCommand): boolean => {
  if (
    command.type === 'create-text' ||
    command.type === 'create-empty-asset' ||
    command.type === 'create-video' ||
    command.type === 'create-image' ||
    command.type === 'create-audio' ||
    command.type === 'create-storyboard' ||
    command.type === 'create-director' ||
    command.type === 'create-photocraft' ||
    command.type === 'create-sequence' ||
    command.type === 'create-edit-branch' ||
    command.type === 'insert_image_artifact' ||
    command.type === 'open-assets'
  ) {
    return !hasWorkflowCapacityFor(workflow, { type: 'add-node' })
  }
  if (command.type === 'duplicate-branch') {
    const node = workflow.nodes.find((candidate) => candidate.id === command.nodeId)
    return !hasWorkflowCapacityFor(workflow, {
      type: node?.type === 'image_generation' ? 'duplicate-image-branch' : 'duplicate-video-branch',
      nodeId: command.nodeId,
    })
  }
  return false
}

export const shouldHandleCanvasShortcut = (
  target: Readonly<{
    tagName?: string
    contentEditable?: boolean
    classNames?: readonly string[]
  }>,
  composing: boolean,
): boolean => {
  if (composing || target.contentEditable) {
    return false
  }
  const tagName = target.tagName?.toUpperCase()
  if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
    return false
  }
  return !target.classNames?.includes('nokey')
}

export const commandForCanvasKeydown = (
  event: Readonly<{
    key: string
    shiftKey: boolean
    ctrlKey: boolean
    metaKey: boolean
  }>,
): 'open-create-menu' | CanvasCommand['type'] | undefined => {
  if (event.key === 'Delete' || event.key === 'Backspace') {
    return 'delete-selection'
  }

  const key = event.key.toLowerCase()
  const commandModifier = event.ctrlKey || event.metaKey
  if (commandModifier && key === 'z') {
    return event.shiftKey ? 'redo' : 'undo'
  }
  if (commandModifier && key === 'y') {
    return 'redo'
  }
  if (commandModifier && key === 'c') {
    return 'copy-selection'
  }
  if (commandModifier && key === 'v') {
    return 'paste-selection'
  }
  if (!commandModifier && event.shiftKey && key === 'a') {
    return 'open-create-menu'
  }
  return undefined
}

export const dispatchCanvasStageCommand = (
  command: ReturnType<typeof commandForCanvasKeydown>,
  execute: (command: CanvasCommand) => void,
): boolean => {
  if (
    command !== 'delete-selection' &&
    command !== 'copy-selection' &&
    command !== 'paste-selection' &&
    command !== 'undo' &&
    command !== 'redo'
  ) {
    return false
  }
  execute({ type: command })
  return true
}

const NODE_DIMENSIONS = {
  prompt: { width: 280, height: 210 },
  video: { width: 328, height: 320 },
  // `image` anchors an image-result card inserted from Chat, not a full generator card.
  image: { width: 220, height: 206 },
} as const

export const CHAT_IMAGE_ARTIFACT_CANVAS_ANCHOR: CanvasPoint = Object.freeze({
  x: 500,
  y: 400,
})

export const applyInsertImageArtifactCommand = (
  workflow: WorkflowDocument,
  command: Extract<CanvasCommand, { type: 'insert_image_artifact' }>,
  artifacts: readonly ImageArtifactPublicDto[],
): WorkflowDocument => {
  const matches = artifacts.filter((artifact) => artifact.id === command.source.artifactId)
  if (matches.length !== 1) {
    throw new Error('Image artifact is unavailable.')
  }
  const artifact = matches[0]!
  const geometry = resolveCanvasImageResultGeometry(artifact).node
  return createImageResultNodeFromArtifact(workflow, artifact, {
    x: command.position.x - geometry.width / 2,
    y: command.position.y - geometry.height / 2,
  })
}

export const nodePositionForAnchor = (kind: keyof typeof NODE_DIMENSIONS, anchor: CanvasPoint): CanvasPoint => {
  const dimensions = NODE_DIMENSIONS[kind]
  return {
    x: anchor.x - dimensions.width / 2,
    y: anchor.y - dimensions.height / 2,
  }
}

export const clampMenuPosition = (
  anchor: CanvasPoint,
  stage: Readonly<{ width: number; height: number }>,
  menu: Readonly<{ width: number; height: number }>,
  padding = 8,
): CanvasPoint => ({
  x: Math.min(Math.max(padding, anchor.x), Math.max(padding, stage.width - menu.width - padding)),
  y: Math.min(Math.max(padding, anchor.y), Math.max(padding, stage.height - menu.height - padding)),
})

export const nextMenuIndex = (
  current: number,
  key: 'ArrowUp' | 'ArrowDown' | 'Home' | 'End',
  enabled: readonly boolean[],
): number => {
  if (!enabled.some(Boolean)) {
    return current
  }
  if (key === 'Home') {
    return enabled.findIndex(Boolean)
  }
  if (key === 'End') {
    return [...enabled].lastIndexOf(true)
  }

  const direction = key === 'ArrowDown' ? 1 : -1
  for (let step = 1; step <= enabled.length; step += 1) {
    const candidate = (current + direction * step + enabled.length) % enabled.length
    if (enabled[candidate]) {
      return candidate
    }
  }
  return current
}

export const resolveFocusedCanvasTarget = (
  descriptor: Readonly<{
    className: string
    dataId?: string
    nodeType?: WorkflowNode['type']
  }>,
): CanvasMenuTarget | undefined => {
  const classNames = descriptor.className.split(/\s+/u)
  if (classNames.includes('react-flow__node')) {
    return descriptor.dataId && descriptor.nodeType
      ? { kind: 'node', id: descriptor.dataId, nodeType: descriptor.nodeType }
      : undefined
  }
  if (classNames.includes('react-flow__edge')) {
    return descriptor.dataId ? { kind: 'edge', id: descriptor.dataId } : undefined
  }
  return classNames.includes('react-flow__pane') ? { kind: 'pane' } : undefined
}

export const reconcileCanvasSelection = (
  workflow: WorkflowDocument,
  selection: Readonly<{ nodeId?: string; edgeIds: ReadonlySet<string> }>,
): { nodeId?: string; edgeIds: Set<string> } => {
  const nodeId =
    selection.nodeId && workflow.nodes.some((node) => node.id === selection.nodeId) ? selection.nodeId : undefined
  const existingEdgeIds = new Set(workflow.edges.map((edge) => edge.id))
  const edgeIds = new Set([...selection.edgeIds].filter((id) => existingEdgeIds.has(id)))
  return { ...(nodeId ? { nodeId } : {}), edgeIds }
}
