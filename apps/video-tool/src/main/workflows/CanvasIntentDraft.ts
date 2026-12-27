import type { CanvasCommandEnvelope, WorkflowDocument, WorkflowEdge, WorkflowNode } from '@hoodmagic/video-core'
import type { CanvasIntentRequest } from '../../shared/creative/canvasIntent'
import type { ImageCreationPreferences } from '../../shared/imageCreationPreferences'
import { readyCanvasModel } from '../../shared/nativeTools/canvasDefaults'
import type { ProviderRuntimeCatalogPublicDto } from '../../shared/providerConfigurationV5Contracts'
import { createNativeCanvasNodes } from '../creative/tools/NativeCanvasCreation'

export type PrepareIntent = Extract<CanvasIntentRequest, { action: 'prepare' }>
export type PinnedSource = { nodeId: string; kind: 'image' | 'video'; runId: string; artifactId: string }

const id = (value: unknown) => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 256 && !/[\\/\u0000-\u001f]/u.test(value)
export function validateIntent(input: CanvasIntentRequest) {
  const invalid = () => new Error('Invalid assistant Canvas intent.')
  if (!input || input.type !== 'canvasIntent' || !id(input.projectId) || !id(input.sessionId)) throw invalid()
  const keys = ['type', 'action', 'projectId', 'sessionId']
  if (input.action !== 'selection') {
    keys.push('boardId', 'selectionRevision')
    if (!id(input.boardId) || (input.selectionRevision !== undefined &&
      (!Number.isSafeInteger(input.selectionRevision) || input.selectionRevision < 0))) throw invalid()
  }
  if (input.action === 'select') {
    keys.push('taskId', 'taskRevision')
    if (!id(input.taskId) || !Number.isSafeInteger(input.taskRevision) || input.taskRevision < 1 || input.selectionRevision === undefined) throw invalid()
  } else if (input.action !== 'list' && input.action !== 'selection') {
    if (!id(input.operationId)) throw invalid()
    keys.push('operationId')
    if (input.action === 'prepare') {
      keys.push('kind', 'prompt', 'expectedWorkflowRevision', 'sourceNodeIds', 'modelConfigId', 'videoMode')
      if (!Number.isSafeInteger(input.expectedWorkflowRevision) || input.expectedWorkflowRevision < 0 ||
        !['image', 'video'].includes(input.kind) || typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 32000 ||
        !Array.isArray(input.sourceNodeIds) || input.sourceNodeIds.length > 40 || !input.sourceNodeIds.every(id) ||
        new Set(input.sourceNodeIds).size !== input.sourceNodeIds.length || (input.modelConfigId !== undefined && !id(input.modelConfigId)) ||
        (input.videoMode !== undefined && (input.kind !== 'video' || !['reference', 'edit'].includes(input.videoMode)))) throw invalid()
    } else if (input.action === 'confirm') {
      keys.push('fingerprint')
      if (typeof input.fingerprint !== 'string' || !/^[0-9a-f]{64}$/u.test(input.fingerprint)) throw invalid()
    } else if (input.action === 'cancel') {
      keys.push('runId')
      if (input.runId !== undefined && !id(input.runId)) throw invalid()
    } else throw invalid()
  }
  if (Object.keys(input).some(key => !keys.includes(key))) throw invalid()
}

export function buildIntentDraft(input: PrepareIntent, workflow: WorkflowDocument, catalog: ProviderRuntimeCatalogPublicDto,
  sources: readonly PinnedSource[], commandId: string, imagePreferences?: ImageCreationPreferences): { command: CanvasCommandEnvelope; modelLabel: string } {
  const selected = readyCanvasModel(catalog, input.kind, input.modelConfigId)
  const first = sources[0]
  if ((input.kind === 'image' && sources.some(source => source.kind !== 'image')) ||
    (input.videoMode === 'edit' && (sources.length !== 1 || first?.kind !== 'video'))) throw new Error('Invalid Canvas generation references.')
  const anchor = workflow.nodes.find(node => node.id === first?.nodeId)
  const position = { x: anchor ? anchor.position.x + 560 : 80, y: anchor?.position.y ?? 80 }
  const occupied = new Set(workflow.nodes.filter(node => Math.abs(node.position.x - position.x) < 500).flatMap(node => {
    const row = (node.position.y - position.y) / 560
    return [Math.floor(row), Math.ceil(row)]
  }))
  for (let row = 0; occupied.has(row); row++) position.y += 560
  const base = { key: `draft-${commandId}`, position, prompt: input.prompt, ...(input.modelConfigId ? { modelConfigId: input.modelConfigId } : {}) }
  const [created] = createNativeCanvasNodes(catalog, [input.kind === 'image'
    ? { ...base, kind: 'image', imageIntent: first ? 'reference_image' : 'text_to_image' }
    : { ...base, kind: 'video', generationMode: 'reference' }], imagePreferences)
  if (!created) throw new Error('Canvas draft is unavailable.')
  let target: WorkflowNode = created
  if (created.type === 'video_generation') {
    const { frameInputs: _legacySlots, ...data } = created.data
    target = { ...created, data }
    if (first && input.videoMode === 'edit') {
      target = { ...created, data: { ...data, generationMode: 'edit', functionMode: 'video_editor', ratio: 'adaptive',
        duration: selected?.mediaKind === 'video' && selected.capabilities.inputRules?.editDurationFollowsSource ? -1 : created.data.duration,
        primarySourceNodeId: first.nodeId, primarySource: { kind: 'generation_artifact', runId: first.runId, artifactId: first.artifactId } } }
    }
  }
  const edges = sources.map((source, order): WorkflowEdge => ({
    id: `${commandId}-${order}`, order, sourceNodeId: source.nodeId, targetNodeId: target.id,
    sourceHandle: source.kind, targetHandle: source.kind === 'image' ? 'referenceImages' : 'referenceVideos',
    binding: { mode: 'pinned', sourceNodeId: source.nodeId, runId: source.runId, artifactId: source.artifactId },
  }))
  return { modelLabel: selected?.display.modelLabel ?? '', command: {
    workflowId: workflow.id, commandId, expectedGraphRevision: input.expectedWorkflowRevision,
    operations: [{ type: 'add_nodes', nodes: [target] }, ...(edges.length ? [{ type: 'connect_edges' as const, edges }] : [])],
  } }
}
