import { randomUUID } from 'node:crypto'

import type { GenerationSelection } from '@hoodmagic/generation-core'
import type {
  CanvasCatalogModelCapability,
  CanvasCommandEnvelope,
  CanvasCommandResult,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowImportedResultRef,
  WorkflowNode,
  WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'

import type {
  CanvasVideoMaterialMentionFailureCode,
  ChooseCanvasVideoPromptMaterialMentionSource,
  ChooseCanvasVideoPromptMaterialMentionRequest,
  ChooseCanvasVideoPromptMaterialMentionResult,
  GetVideoPromptMaterialMentionCandidatesRequest,
  GetVideoPromptMaterialMentionCandidatesResult,
  VideoPromptMaterialMentionCandidate,
} from '../../shared/ipc/canvasMaterialMention'
import type { CreateCanvasGenerationNodeFromMaterial } from './CreateCanvasGenerationNodeFromMaterial'
import { CanvasVideoMaterialMentionError } from './CanvasVideoMaterialMentionError'
import { replacementPrompt, translatedFailure } from './canvasVideoMaterialMentionPrimitives'

type MediaKind = 'image' | 'video' | 'audio'
type ReferenceHandle = 'referenceImages' | 'referenceVideos' | 'referenceAudios'
type LibraryMentionRequest = Omit<ChooseCanvasVideoPromptMaterialMentionRequest, 'source'> &
  Readonly<{ source: Extract<ChooseCanvasVideoPromptMaterialMentionSource, { kind: 'library_asset' }> }>
type ExistingMentionRequest = Omit<ChooseCanvasVideoPromptMaterialMentionRequest, 'source'> &
  Readonly<{ source: Exclude<ChooseCanvasVideoPromptMaterialMentionSource, { kind: 'library_asset' }> }>

export type CanvasVideoMaterialMentionServiceDependencies = Readonly<{
  getWorkflow: (workflowId: string) => Promise<WorkflowDocument>
  applyCanvasCommand: (command: CanvasCommandEnvelope) => Promise<CanvasCommandResult>
  /** V2 selection resolves native generated material; imported outputs use their fixed Main-verified identity. */
  getSelection: (workflowId: string, nodeId: string) => Promise<GenerationSelection | undefined>
  resolveImportedReferenceIdentity?: (
    workflow: WorkflowDocument,
    reference: WorkflowImportedResultRef,
    sourceNodeId: string,
    mediaKind: MediaKind,
  ) => Promise<string | undefined>
  resolveCatalogCapability: (node: WorkflowVideoGenerationNode) => Promise<CanvasCatalogModelCapability | undefined>
  /** Main resolves media type for a direct sourceAsset; WorkflowDocument does not persist it. */
  resolveAssetMediaKind?: (input: Readonly<{ workflowId: string; assetId: string }>) => Promise<MediaKind | undefined>
  /** Required only for the source-library composition. */
  createCanvasGenerationNodeFromMaterial?: Pick<CreateCanvasGenerationNodeFromMaterial, 'create'>
  createEdgeId?: () => string
}>

const sourceKind = (node: WorkflowNode | undefined): MediaKind | undefined => {
  if (node?.type === 'image_generation') return 'image'
  if (node?.type === 'video_generation') return 'video'
  if (node?.type === 'audio_generation') return 'audio'
  if (node?.type === 'imported_result' && node.data.mediaKind !== 'text') return node.data.mediaKind
  return undefined
}

const referenceHandle = (kind: MediaKind): ReferenceHandle =>
  kind === 'image' ? 'referenceImages' : kind === 'video' ? 'referenceVideos' : 'referenceAudios'

const maxReferences = (kind: MediaKind): number => (kind === 'image' ? 9 : 3)

const sortedEdges = (edges: readonly WorkflowEdge[]): readonly WorkflowEdge[] =>
  [...edges].sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))

const videoNode = (workflow: WorkflowDocument, nodeId: string): WorkflowVideoGenerationNode | undefined => {
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
  return node?.type === 'video_generation' ? node : undefined
}

const hasSelection = (selection: GenerationSelection | undefined): boolean =>
  Boolean(
    selection &&
      selection.availability === 'available' &&
      typeof selection.runId === 'string' &&
      selection.runId.trim() &&
      typeof selection.artifactId === 'string' &&
      selection.artifactId.trim(),
  )

const selectionOrigin = (node: WorkflowNode): 'uploaded_asset' | 'provider_generation' => {
  if (
    (node.type === 'image_generation' || node.type === 'video_generation' || node.type === 'audio_generation') &&
    node.data.sourceAsset
  ) {
    return 'uploaded_asset'
  }
  return 'provider_generation'
}

const reaches = (workflow: WorkflowDocument, fromNodeId: string, searchedNodeId: string): boolean => {
  const queue = [fromNodeId]
  const visited = new Set<string>()
  while (queue.length > 0) {
    const nodeId = queue.shift()
    if (!nodeId || visited.has(nodeId)) continue
    if (nodeId === searchedNodeId) return true
    visited.add(nodeId)
    for (const edge of workflow.edges) {
      if (edge.sourceNodeId === nodeId && !visited.has(edge.targetNodeId)) queue.push(edge.targetNodeId)
    }
  }
  return false
}

const countCurrentReferences = (
  workflow: WorkflowDocument,
  target: WorkflowVideoGenerationNode,
  kind: MediaKind,
  directKind: MediaKind | undefined,
): number =>
  (directKind === kind ? 1 : 0) +
  workflow.edges.filter((edge) => edge.targetNodeId === target.id && edge.targetHandle === referenceHandle(kind)).length

const visualReferenceExists = (
  workflow: WorkflowDocument,
  target: WorkflowVideoGenerationNode,
  directKind: MediaKind | undefined,
): boolean =>
  directKind === 'image' ||
  directKind === 'video' ||
  workflow.edges.some(
    (edge) =>
      edge.targetNodeId === target.id &&
      (edge.targetHandle === 'referenceImages' || edge.targetHandle === 'referenceVideos'),
  )

const materialMentionModeFailure = (
  target: WorkflowVideoGenerationNode,
): CanvasVideoMaterialMentionFailureCode | undefined =>
  target.data.generationMode !== undefined && target.data.generationMode !== 'reference'
    ? 'material_mention_mode_conflict'
    : undefined

const modelCanMention = (capability: CanvasCatalogModelCapability | undefined, kind: MediaKind): boolean =>
  capability !== undefined &&
  capability.promptMaterialMentionDialect !== 'unsupported' &&
  capability.acceptedInputMediaKinds.includes(kind)

const candidateDisabledReason = (
  workflow: WorkflowDocument,
  target: WorkflowVideoGenerationNode,
  sourceNode: WorkflowNode,
  kind: MediaKind,
  capability: CanvasCatalogModelCapability | undefined,
  directKind: MediaKind | undefined,
  checkLimit = true,
): CanvasVideoMaterialMentionFailureCode | undefined => {
  if (!modelCanMention(capability, kind)) return 'material_mention_model_unsupported'
  const modeFailure = materialMentionModeFailure(target)
  if (modeFailure) return modeFailure
  if (reaches(workflow, target.id, sourceNode.id)) return 'material_mention_cycle'
  if (checkLimit && countCurrentReferences(workflow, target, kind, directKind) >= maxReferences(kind)) {
    return 'material_mention_reference_limit'
  }
  if (kind === 'audio' && !visualReferenceExists(workflow, target, directKind)) return 'material_mention_mode_conflict'
  return undefined
}

const sourceNodeName = (node: WorkflowNode): string => {
  if (node.type === 'imported_result') return node.data.name
  if (node.type === 'image_generation' || node.type === 'video_generation' || node.type === 'audio_generation') {
    return node.data.label
  }
  return node.id
}

type ResolvedSource = Readonly<{
  sourceNode: WorkflowNode
  mediaKind: MediaKind
  bindingId: string
  edge?: WorkflowEdge
}>

/**
 * Main-owned candidate projection and transactional graph command. The
 * Renderer provides only a user-edited prompt plus a one-shot placeholder;
 * Main validates the material truth, creates/reuses the edge, and serializes
 * the canonical binding marker in one workflow command.
 */
export class CanvasVideoMaterialMentionService {
  private readonly createEdgeId: () => string

  constructor(private readonly dependencies: CanvasVideoMaterialMentionServiceDependencies) {
    this.createEdgeId = dependencies.createEdgeId ?? (() => `mention-edge-${randomUUID()}`)
  }

  async listCandidates(
    request: GetVideoPromptMaterialMentionCandidatesRequest,
  ): Promise<GetVideoPromptMaterialMentionCandidatesResult> {
    const workflow = await this.dependencies.getWorkflow(request.workflowId)
    const target = videoNode(workflow, request.targetVideoNodeId)
    if (!target) throw new CanvasVideoMaterialMentionError('material_mention_unbound')
    const capability = await this.dependencies.resolveCatalogCapability(target)
    const directKind = await this.directMediaKind(workflow, target)
    const candidates: VideoPromptMaterialMentionCandidate[] = []
    const targetEdges = sortedEdges(workflow.edges.filter((edge) => edge.targetNodeId === target.id))

    if (target.data.sourceAsset && directKind) {
      const disabledReason = !modelCanMention(capability, directKind)
        ? 'material_mention_model_unsupported'
        : (materialMentionModeFailure(target) ??
          (directKind === 'audio' && !visualReferenceExists(workflow, target, directKind)
            ? 'material_mention_mode_conflict'
            : undefined))
      candidates.push(
        Object.freeze({
          bindingId: `direct:${target.id}`,
          sourceNodeId: target.id,
          assetId: target.data.sourceAsset.assetId,
          mediaKind: directKind,
          targetHandle: referenceHandle(directKind),
          name: target.data.sourceAsset.name,
          connected: true,
          bindingMode: 'direct' as const,
          selectionOrigin: 'uploaded_asset' as const,
          available: !disabledReason,
          ...(disabledReason ? { disabledReason } : {}),
          ordinal: 1,
          group: 'connected' as const,
        }),
      )
    }

    for (const edge of targetEdges) {
      if (edge.binding?.mode === 'storyboard_row') continue
      const sourceNode = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
      const mediaKind = sourceKind(sourceNode)
      if (!sourceNode || !mediaKind || edge.targetHandle !== referenceHandle(mediaKind)) continue
      const selected = await this.availableSource(workflow, sourceNode, mediaKind, edge)
      const ordinal =
        (directKind === mediaKind ? 1 : 0) +
        sortedEdges(targetEdges.filter((candidate) => candidate.targetHandle === edge.targetHandle)).findIndex(
          (candidate) => candidate.id === edge.id,
        ) +
        1
      const disabledReason = selected
        ? candidateDisabledReason(workflow, target, sourceNode, mediaKind, capability, directKind, false)
        : 'material_mention_selection_missing'
      candidates.push(
        Object.freeze({
          bindingId: `edge:${edge.id}`,
          sourceNodeId: sourceNode.id,
          mediaKind,
          targetHandle: edge.targetHandle,
          name: sourceNodeName(sourceNode),
          connected: true,
          bindingMode: sourceNode.type === 'imported_result' ? 'imported' : edge.binding?.mode ?? 'follow_active',
          selectionOrigin: selectionOrigin(sourceNode),
          available: !disabledReason,
          ...(disabledReason ? { disabledReason } : {}),
          ordinal,
          group: 'connected' as const,
        }),
      )
    }

    for (const sourceNode of workflow.nodes) {
      const mediaKind = sourceKind(sourceNode)
      if (!mediaKind || sourceNode.id === target.id) continue
      const targetHandle = referenceHandle(mediaKind)
      const connected = targetEdges.find(
        (edge) => edge.sourceNodeId === sourceNode.id && edge.targetHandle === targetHandle,
      )
      if (connected) continue
      const selected = await this.availableSource(workflow, sourceNode, mediaKind)
      const disabledReason = selected
        ? candidateDisabledReason(workflow, target, sourceNode, mediaKind, capability, directKind)
        : 'material_mention_selection_missing'
      candidates.push(
        Object.freeze({
          sourceNodeId: sourceNode.id,
          mediaKind,
          targetHandle,
          name: sourceNodeName(sourceNode),
          connected: false,
          selectionOrigin: selectionOrigin(sourceNode),
          available: !disabledReason,
          ...(disabledReason ? { disabledReason } : {}),
          ordinal: countCurrentReferences(workflow, target, mediaKind, directKind) + 1,
          group: 'canvas' as const,
        }),
      )
    }

    return Object.freeze({
      workflowId: workflow.id,
      workflowRevision: workflow.revision,
      candidates: Object.freeze(candidates),
    })
  }

  async choose(
    request: ChooseCanvasVideoPromptMaterialMentionRequest,
  ): Promise<ChooseCanvasVideoPromptMaterialMentionResult> {
    try {
      if (request.source.kind === 'library_asset')
        return await this.chooseLibraryAsset(request as LibraryMentionRequest)
      const workflow = await this.dependencies.getWorkflow(request.workflowId)
      return await this.chooseExisting(workflow, request as ExistingMentionRequest)
    } catch (error) {
      const code = translatedFailure(error)
      if (code) return Object.freeze({ ok: false, code })
      throw error
    }
  }

  private async chooseExisting(
    workflow: WorkflowDocument,
    request: ExistingMentionRequest,
  ): Promise<ChooseCanvasVideoPromptMaterialMentionResult> {
    const target = videoNode(workflow, request.targetVideoNodeId)
    if (!target) throw new CanvasVideoMaterialMentionError('material_mention_unbound')
    const duplicate = workflow.appliedCanvasCommands?.some((record) => record.commandId === request.commandId) ?? false
    if (!duplicate && workflow.revision !== request.expectedWorkflowRevision) {
      throw new CanvasVideoMaterialMentionError('workflow_revision_conflict')
    }

    const resolved = await this.resolveSource(workflow, target, request)
    const serializedPrompt = duplicate
      ? (target.data.prompt ?? '')
      : replacementPrompt(request.serializedPromptWithPlaceholder, resolved.bindingId)
    if (duplicate) {
      return Object.freeze({
        ok: true,
        workflow,
        bindingId: resolved.bindingId,
        serializedPrompt,
        ...(request.source.kind === 'direct_source' ? {} : { sourceNodeId: resolved.sourceNode.id }),
      })
    }

    const capability = await this.dependencies.resolveCatalogCapability(target)
    const directKind = await this.directMediaKind(workflow, target)
    const disabledReason =
      request.source.kind === 'direct_source'
        ? !modelCanMention(capability, resolved.mediaKind)
          ? 'material_mention_model_unsupported'
          : (materialMentionModeFailure(target) ??
            (resolved.mediaKind === 'audio' && !visualReferenceExists(workflow, target, directKind)
              ? 'material_mention_mode_conflict'
              : undefined))
        : candidateDisabledReason(
            workflow,
            target,
            resolved.sourceNode,
            resolved.mediaKind,
            capability,
            directKind,
            resolved.edge === undefined,
          )
    if (disabledReason) throw new CanvasVideoMaterialMentionError(disabledReason)
    const importedReference = request.source.kind === 'direct_source' ? undefined
      : await this.importedReference(workflow, resolved.sourceNode, resolved.edge)
    if (request.source.kind !== 'direct_source' &&
        !await this.availableSource(workflow, resolved.sourceNode, resolved.mediaKind, resolved.edge, importedReference))
      throw new CanvasVideoMaterialMentionError('material_mention_selection_missing')

    const replacement: WorkflowVideoGenerationNode = {
      ...target,
      data: { ...target.data, prompt: serializedPrompt },
    }
    const operations: CanvasCommandEnvelope['operations'] = [
      ...(resolved.edge
        ? []
        : [
            {
              type: 'connect_edges' as const,
              edges: [
                {
                  id: resolved.bindingId.slice('edge:'.length),
                  sourceNodeId: resolved.sourceNode.id,
                  sourceHandle: resolved.mediaKind,
                  targetNodeId: target.id,
                  targetHandle: referenceHandle(resolved.mediaKind),
                  order: countCurrentReferences(workflow, target, resolved.mediaKind, directKind),
                  binding: importedReference
                    ? { mode: 'imported' as const, sourceNodeId: resolved.sourceNode.id, ...importedReference }
                    : { mode: 'follow_active' as const, sourceNodeId: resolved.sourceNode.id },
                },
              ],
            },
          ]),
      { type: 'replace_nodes' as const, nodes: [replacement] },
    ]
    const result = await this.dependencies.applyCanvasCommand({
      commandId: request.commandId,
      workflowId: workflow.id,
      expectedGraphRevision: request.expectedWorkflowRevision,
      operations,
    })
    const persistedTarget = videoNode(result.workflow, target.id)
    if (!persistedTarget || persistedTarget.data.prompt !== serializedPrompt) {
      throw new CanvasVideoMaterialMentionError('material_mention_unbound')
    }
    return Object.freeze({
      ok: true,
      workflow: result.workflow,
      bindingId: resolved.bindingId,
      serializedPrompt,
      ...(request.source.kind === 'direct_source' ? {} : { sourceNodeId: resolved.sourceNode.id }),
    })
  }

  private async resolveSource(
    workflow: WorkflowDocument,
    target: WorkflowVideoGenerationNode,
    request: ExistingMentionRequest,
  ): Promise<ResolvedSource> {
    const source = request.source
    if (source.kind === 'direct_source') {
      const mediaKind = await this.directMediaKind(workflow, target)
      if (!target.data.sourceAsset || !mediaKind) throw new CanvasVideoMaterialMentionError('material_mention_unbound')
      return Object.freeze({ sourceNode: target, mediaKind, bindingId: `direct:${target.id}` })
    }
    if (source.kind === 'connected_edge') {
      const edge = workflow.edges.find((candidate) => candidate.id === source.edgeId)
      if (!edge || edge.targetNodeId !== target.id)
        throw new CanvasVideoMaterialMentionError('material_mention_unbound')
      const sourceNode = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
      const mediaKind = sourceKind(sourceNode)
      if (!sourceNode || !mediaKind || edge.targetHandle !== referenceHandle(mediaKind)) {
        throw new CanvasVideoMaterialMentionError('material_mention_unbound')
      }
      return Object.freeze({ sourceNode, mediaKind, bindingId: `edge:${edge.id}`, edge })
    }
    const sourceNode = workflow.nodes.find((node) => node.id === source.sourceNodeId)
    const mediaKind = sourceKind(sourceNode)
    if (!sourceNode || !mediaKind || sourceNode.id === target.id) {
      throw new CanvasVideoMaterialMentionError('material_mention_unbound')
    }
    const edge = sortedEdges(
      workflow.edges.filter(
        (candidate) =>
          candidate.sourceNodeId === sourceNode.id &&
          candidate.targetNodeId === target.id &&
          candidate.targetHandle === referenceHandle(mediaKind),
      ),
    )[0]
    return Object.freeze({
      sourceNode,
      mediaKind,
      bindingId: edge ? `edge:${edge.id}` : `edge:${this.createEdgeId()}`,
      ...(edge ? { edge } : {}),
    })
  }

  private async chooseLibraryAsset(
    request: LibraryMentionRequest,
  ): Promise<ChooseCanvasVideoPromptMaterialMentionResult> {
    const create = this.dependencies.createCanvasGenerationNodeFromMaterial
    if (!create) throw new CanvasVideoMaterialMentionError('material_mention_unbound')
    let createdNodeId: string | undefined
    try {
      const created = await create.create({
        commandId: `${request.commandId}:create`,
        workflowId: request.workflowId,
        expectedWorkflowRevision: request.expectedWorkflowRevision,
        position: request.source.position,
        material: { kind: 'asset', assetId: request.source.assetId },
      })
      createdNodeId = created.nodeId
      const selected = await this.chooseExisting(created.workflow, {
        ...request,
        commandId: `${request.commandId}:mention`,
        expectedWorkflowRevision: created.workflow.revision,
        source: { kind: 'canvas_node', sourceNodeId: created.nodeId },
      })
      if (selected.ok) return selected
      const compensated = await this.compensateLibraryNode(request.commandId, created.workflow, created.nodeId)
      return compensated ? selected : Object.freeze({ ok: false, code: 'material_mention_compensation_failed' })
    } catch (error) {
      if (!createdNodeId) throw error
      const current = await this.dependencies.getWorkflow(request.workflowId).catch(() => undefined)
      const compensated = current ? await this.compensateLibraryNode(request.commandId, current, createdNodeId) : false
      if (!compensated) return Object.freeze({ ok: false, code: 'material_mention_compensation_failed' })
      const code = translatedFailure(error)
      return Object.freeze({ ok: false, code: code ?? 'material_mention_unbound' })
    }
  }

  private async directMediaKind(
    workflow: WorkflowDocument,
    target: WorkflowVideoGenerationNode,
  ): Promise<MediaKind | undefined> {
    const assetId = target.data.sourceAsset?.assetId
    if (!assetId || !this.dependencies.resolveAssetMediaKind) return undefined
    return this.dependencies.resolveAssetMediaKind({ workflowId: workflow.id, assetId })
  }

  private async importedReference(
    workflow: WorkflowDocument,
    source: WorkflowNode,
    edge?: WorkflowEdge,
  ): Promise<WorkflowImportedResultRef | undefined> {
    if (edge?.binding?.mode === 'imported')
      return { snapshotId: edge.binding.snapshotId, outputId: edge.binding.outputId }
    if (source.type === 'imported_result') return source.data.reference
    if (edge?.binding?.mode === 'pinned' || edge?.binding?.mode === 'asset') return undefined
    const selected = 'importedSelection' in source ? source.importedSelection : undefined
    if (selected && (selected.mode === 'pinned' ||
        !(await this.dependencies.getSelection(workflow.id, source.id))?.artifactId))
      return { snapshotId: selected.snapshotId, outputId: selected.outputId }
    return undefined
  }

  private async availableSource(
    workflow: WorkflowDocument,
    source: WorkflowNode,
    mediaKind: MediaKind,
    edge?: WorkflowEdge,
    selectedReference?: WorkflowImportedResultRef,
  ): Promise<boolean> {
    const reference = selectedReference ?? await this.importedReference(workflow, source, edge)
    if (edge?.binding?.mode === 'imported' || source.type === 'imported_result' || reference) {
      const binding = edge?.binding
      if (edge && (edge.sourceNodeId !== source.id || edge.sourceHandle !== mediaKind ||
          edge.targetHandle !== referenceHandle(mediaKind) ||
          (binding && (binding.sourceNodeId !== source.id ||
            (binding.mode !== 'imported' && (binding.mode !== 'follow_active' || source.type === 'imported_result')))))) return false
      if (!reference || !this.dependencies.resolveImportedReferenceIdentity) return false
      if (source.type === 'imported_result' &&
          (source.data.reference.snapshotId !== reference.snapshotId ||
           source.data.reference.outputId !== reference.outputId)) return false
      const identity = await this.dependencies.resolveImportedReferenceIdentity(
        workflow, reference, source.id, mediaKind,
      ).catch(() => undefined)
      return /^sha256:[a-f0-9]{64}$/u.test(identity ?? '')
    }
    if (edge?.binding?.mode === 'pinned') return true
    return hasSelection(await this.dependencies.getSelection(workflow.id, source.id))
  }

  private async compensateLibraryNode(commandId: string, workflow: WorkflowDocument, nodeId: string): Promise<boolean> {
    if (!workflow.nodes.some((node) => node.id === nodeId)) return true
    try {
      await this.dependencies.applyCanvasCommand({
        commandId: `${commandId}:compensate`,
        workflowId: workflow.id,
        expectedGraphRevision: workflow.revision,
        operations: [{ type: 'remove_nodes', nodeIds: [nodeId] }],
      })
      return true
    } catch {
      return false
    }
  }
}
