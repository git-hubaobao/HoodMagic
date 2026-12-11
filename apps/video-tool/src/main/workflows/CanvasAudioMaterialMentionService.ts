import { createHash } from 'node:crypto'

import type { GenerationSelection } from '@hoodmagic/generation-core'
import {
  type CanvasCatalogModelCapability,
  type CanvasCommandEnvelope,
  type CanvasCommandResult,
  encodeWorkflowMaterialMention,
  parseWorkflowMaterialMentions,
  type WorkflowAudioGenerationNode,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowNode,
} from '@hoodmagic/video-core'

import type {
  AudioPromptMaterialMentionCandidate,
  ChooseCanvasAudioPromptMaterialMentionRequest,
  ChooseCanvasAudioPromptMaterialMentionResult,
  GetAudioPromptMaterialMentionCandidatesRequest,
  GetAudioPromptMaterialMentionCandidatesResult,
} from '../../shared/ipc/canvasMaterialMention'
import { CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER } from '../../shared/ipc/canvasMaterialMention'
import { resolveCanvasAudioExecutionConfiguration } from '../features/generation/canvas/CanvasAudioGenerationPreflight'
import { CanvasVideoMaterialMentionError } from './CanvasVideoMaterialMentionError'
import type { CreateCanvasGenerationNodeFromMaterial } from './CreateCanvasGenerationNodeFromMaterial'

type Source = ChooseCanvasAudioPromptMaterialMentionRequest['source']

export type CanvasAudioMaterialMentionServiceDependencies = Readonly<{
  getWorkflow: (workflowId: string) => Promise<WorkflowDocument>
  applyCanvasCommand: (command: CanvasCommandEnvelope) => Promise<CanvasCommandResult>
  getSelection: (workflowId: string, nodeId: string) => Promise<GenerationSelection | undefined>
  resolveCatalogCapability: (node: WorkflowAudioGenerationNode) => Promise<CanvasCatalogModelCapability | undefined>
  resolveAssetMediaKind: (
    input: Readonly<{ workflowId: string; assetId: string }>,
  ) => Promise<'image' | 'video' | 'audio' | undefined>
  createCanvasGenerationNodeFromMaterial?: Pick<CreateCanvasGenerationNodeFromMaterial, 'create'>
}>

const audioTarget = (workflow: WorkflowDocument, id: string): WorkflowAudioGenerationNode | undefined => {
  const node = workflow.nodes.find((candidate) => candidate.id === id)
  return node?.type === 'audio_generation' ? node : undefined
}

const hasSelection = (selection: GenerationSelection | undefined): boolean =>
  selection?.availability === 'available' && Boolean(selection.runId?.trim() && selection.artifactId?.trim())

const isOrderedAudioMentionModel = (capability: CanvasCatalogModelCapability | undefined): boolean =>
  capability?.promptMaterialMentionDialect === 'ordered_audio_mentions' &&
  capability.acceptedInputMediaKinds.includes('audio')

const MAX_ORDERED_AUDIO_MENTIONS = 3
const safeReferenceName = (name: string): string => {
  if (/^(?:https?:|file:|data:|asset:|[a-z][a-z\d+.-]*:\/\/)/iu.test(name.trim())) return 'Audio reference'
  return name.split(/[\\/]/u).at(-1)?.trim().slice(0, 128) || 'Audio reference'
}

const sourceLabel = (node: WorkflowNode): string =>
  node.type === 'audio_generation' && node.data.label.trim() ? safeReferenceName(node.data.label) : node.id

const replacePlaceholder = (prompt: string, bindingId: string): string => {
  const first = prompt.indexOf(CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER)
  if (
    typeof prompt !== 'string' ||
    prompt.length > 128 * 1024 ||
    first === -1 ||
    prompt.indexOf(
      CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER,
      first + CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER.length,
    ) !== -1
  ) {
    throw new CanvasVideoMaterialMentionError('material_mention_invalid')
  }
  return `${prompt.slice(0, first)}${encodeWorkflowMaterialMention(bindingId)}${prompt.slice(
    first + CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER.length,
  )}`
}

const sortedAudioEdges = (workflow: WorkflowDocument, targetId: string): WorkflowEdge[] =>
  workflow.edges
    .filter(
      (edge) =>
        edge.targetNodeId === targetId && edge.sourceHandle === 'audio' && edge.targetHandle === 'referenceAudios',
    )
    .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))

/**
 * Main owns candidate truth and marker replacement. The renderer never
 * creates a binding id or supplies artifact/selection/provider data.
 */
export class CanvasAudioMaterialMentionService {
  private readonly libraryInFlight = new Map<
    string,
    Readonly<{
      assetId: string
      targetNodeId: string
      workflowId: string
      result: Promise<ChooseCanvasAudioPromptMaterialMentionResult>
    }>
  >()

  constructor(private readonly dependencies: CanvasAudioMaterialMentionServiceDependencies) {}

  async listCandidates(
    request: GetAudioPromptMaterialMentionCandidatesRequest,
  ): Promise<GetAudioPromptMaterialMentionCandidatesResult> {
    const workflow = await this.dependencies.getWorkflow(request.workflowId)
    const target = audioTarget(workflow, request.targetAudioNodeId)
    if (!target) throw new CanvasVideoMaterialMentionError('material_mention_unbound')
    const capability = await this.dependencies.resolveCatalogCapability(target)
    if (!isOrderedAudioMentionModel(capability))
      throw new CanvasVideoMaterialMentionError('material_mention_model_unsupported')
    return this.projectCandidates(workflow, target)
  }

  private async projectCandidates(
    workflow: WorkflowDocument,
    target: WorkflowAudioGenerationNode,
  ): Promise<GetAudioPromptMaterialMentionCandidatesResult> {
    const candidates: AudioPromptMaterialMentionCandidate[] = []
    if (target.data.sourceAsset) {
      const mediaKind = await this.dependencies.resolveAssetMediaKind({
        workflowId: workflow.id,
        assetId: target.data.sourceAsset.assetId,
      })
      if (mediaKind === 'audio') {
        candidates.push(
          Object.freeze({
            bindingId: `direct:${target.id}:asset:${target.data.sourceAsset.assetId}`,
            sourceNodeId: target.id,
            mediaKind: 'audio',
            targetHandle: 'referenceAudios',
            name: safeReferenceName(target.data.sourceAsset.name),
            connected: true,
            bindingMode: 'direct',
            available: true,
            ordinal: 1,
            group: 'connected',
          }),
        )
      }
    }
    for (const edge of sortedAudioEdges(workflow, target.id)) {
      if (edge.binding?.mode === 'storyboard_row') continue
      const source = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
      if (!source || source.type !== 'audio_generation') continue
      const selected =
        edge.binding?.mode === 'pinned' || hasSelection(await this.dependencies.getSelection(workflow.id, source.id))
      const ordinal = candidates.length + 1
      const disabledReason = !selected
        ? ('material_mention_selection_missing' as const)
        : ordinal > MAX_ORDERED_AUDIO_MENTIONS
          ? ('material_mention_reference_limit' as const)
          : undefined
      candidates.push(
        Object.freeze({
          bindingId: `edge:${edge.id}`,
          sourceNodeId: source.id,
          mediaKind: 'audio',
          targetHandle: 'referenceAudios',
          name: sourceLabel(source),
          connected: true,
          bindingMode: edge.binding?.mode ?? 'follow_active',
          available: !disabledReason,
          ...(disabledReason ? { disabledReason } : {}),
          ordinal,
          group: 'connected',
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
    request: ChooseCanvasAudioPromptMaterialMentionRequest,
  ): Promise<ChooseCanvasAudioPromptMaterialMentionResult> {
    try {
      if (request.source.kind === 'library_asset') {
        const inFlight = this.libraryInFlight.get(request.commandId)
        if (inFlight) {
          if (
            inFlight.assetId !== request.source.assetId ||
            inFlight.targetNodeId !== request.targetAudioNodeId ||
            inFlight.workflowId !== request.workflowId
          )
            throw new CanvasVideoMaterialMentionError('material_mention_invalid')
          return await inFlight.result
        }
        const operation = this.chooseLibraryAsset(request, request.source).finally(() =>
          this.libraryInFlight.delete(request.commandId),
        )
        this.libraryInFlight.set(request.commandId, {
          assetId: request.source.assetId,
          targetNodeId: request.targetAudioNodeId,
          workflowId: request.workflowId,
          result: operation,
        })
        return await operation
      }
      const workflow = await this.dependencies.getWorkflow(request.workflowId)
      const target = audioTarget(workflow, request.targetAudioNodeId)
      if (!target) throw new CanvasVideoMaterialMentionError('material_mention_unbound')
      const duplicate = workflow.appliedCanvasCommands?.some((entry) => entry.commandId === request.commandId) ?? false
      if (!duplicate && workflow.revision !== request.expectedWorkflowRevision) {
        throw new CanvasVideoMaterialMentionError('workflow_revision_conflict')
      }
      const capability = await this.dependencies.resolveCatalogCapability(target)
      if (!isOrderedAudioMentionModel(capability))
        throw new CanvasVideoMaterialMentionError('material_mention_model_unsupported')
      const source = request.source as Source
      const resolved = await this.resolve(workflow, target, source)
      const ordered = await this.projectCandidates(workflow, target)
      const selected = ordered.candidates.find((candidate) => candidate.bindingId === resolved.bindingId)
      if (!selected) throw new CanvasVideoMaterialMentionError('material_mention_unbound')
      if (selected.ordinal > MAX_ORDERED_AUDIO_MENTIONS)
        throw new CanvasVideoMaterialMentionError('material_mention_reference_limit')
      if (!resolved.available) throw new CanvasVideoMaterialMentionError('material_mention_selection_missing')
      const serializedPrompt = duplicate
        ? target.data.prompt
        : replacePlaceholder(request.serializedPromptWithPlaceholder, resolved.bindingId)
      if (duplicate) return Object.freeze({ ok: true, workflow, bindingId: resolved.bindingId, serializedPrompt })
      // All existing markers must still resolve against the current target. Never retarget a
      // deleted edge to the new ordinal or silently persist a stale direct-source marker.
      let markers: ReturnType<typeof parseWorkflowMaterialMentions>
      try {
        markers = parseWorkflowMaterialMentions(serializedPrompt)
      } catch {
        throw new CanvasVideoMaterialMentionError('material_mention_invalid')
      }
      for (const marker of markers) {
        if (marker.type !== 'material') continue
        const current = ordered.candidates.find((candidate) => candidate.bindingId === marker.bindingId)
        if (!current) throw new CanvasVideoMaterialMentionError('material_mention_unbound')
        if (current.ordinal > MAX_ORDERED_AUDIO_MENTIONS)
          throw new CanvasVideoMaterialMentionError('material_mention_reference_limit')
        if (!current.available)
          throw new CanvasVideoMaterialMentionError(current.disabledReason ?? 'material_mention_selection_missing')
      }
      const result = await this.dependencies.applyCanvasCommand({
        commandId: request.commandId,
        workflowId: workflow.id,
        expectedGraphRevision: request.expectedWorkflowRevision,
        operations: [
          { type: 'replace_nodes', nodes: [{ ...target, data: { ...target.data, prompt: serializedPrompt } }] },
        ],
      })
      const persisted = audioTarget(result.workflow, target.id)
      if (!persisted || persisted.data.prompt !== serializedPrompt)
        throw new CanvasVideoMaterialMentionError('material_mention_unbound')
      return Object.freeze({
        ok: true,
        workflow: result.workflow,
        bindingId: resolved.bindingId,
        serializedPrompt,
        ...(resolved.sourceNodeId ? { sourceNodeId: resolved.sourceNodeId } : {}),
      })
    } catch (error) {
      if (error instanceof CanvasVideoMaterialMentionError) return Object.freeze({ ok: false, code: error.code })
      throw error
    }
  }

  private async chooseLibraryAsset(
    request: ChooseCanvasAudioPromptMaterialMentionRequest,
    source: Extract<Source, { kind: 'library_asset' }>,
  ): Promise<ChooseCanvasAudioPromptMaterialMentionResult> {
    const create = this.dependencies.createCanvasGenerationNodeFromMaterial
    if (!create) throw new CanvasVideoMaterialMentionError('material_mention_unbound')
    const workflow = await this.dependencies.getWorkflow(request.workflowId)
    const target = audioTarget(workflow, request.targetAudioNodeId)
    if (!target) throw new CanvasVideoMaterialMentionError('material_mention_unbound')
    const edgeId = `audio-mention-${createHash('sha256').update(request.commandId).digest('hex').slice(0, 32)}`
    const existingEdge = workflow.edges.find((edge) => edge.id === edgeId)
    if (existingEdge) {
      const sourceNode = workflow.nodes.find((node) => node.id === existingEdge.sourceNodeId)
      if (
        existingEdge.targetNodeId !== target.id ||
        existingEdge.targetHandle !== 'referenceAudios' ||
        sourceNode?.type !== 'audio_generation' ||
        sourceNode.data.sourceAsset?.assetId !== source.assetId ||
        !target.data.prompt.includes(encodeWorkflowMaterialMention(`edge:${edgeId}`))
      )
        throw new CanvasVideoMaterialMentionError('material_mention_invalid')
      return Object.freeze({
        ok: true,
        workflow,
        bindingId: `edge:${edgeId}`,
        serializedPrompt: target.data.prompt,
        sourceNodeId: sourceNode.id,
      })
    }
    const createRecord = workflow.appliedCanvasCommands?.find(
      (entry) => entry.commandId === `${request.commandId}:create`,
    )
    const adoptRecord = workflow.appliedCanvasCommands?.find(
      (entry) => entry.commandId === `${request.commandId}:create:adopt`,
    )
    const recoveredNodeId = createRecord?.changedNodeIds.length === 1 ? createRecord.changedNodeIds[0] : undefined
    const recoveredNode = workflow.nodes.find((node) => node.id === recoveredNodeId)
    const recoveryIsExclusive =
      createRecord?.graphRevision === request.expectedWorkflowRevision + 1 &&
      recoveredNode?.type === 'audio_generation' &&
      recoveredNode.data.sourceAsset?.assetId === source.assetId &&
      recoveredNode.position.x === source.position.x &&
      recoveredNode.position.y === source.position.y &&
      !workflow.edges.some((edge) => edge.sourceNodeId === recoveredNodeId || edge.targetNodeId === recoveredNodeId)
    const recovered =
      recoveryIsExclusive &&
      adoptRecord?.graphRevision === createRecord.graphRevision + 1 &&
      adoptRecord.changedNodeIds.length === 1 &&
      adoptRecord.changedNodeIds[0] === recoveredNodeId &&
      workflow.revision === adoptRecord.graphRevision &&
      recoveredNodeId
        ? { workflow, nodeId: recoveredNodeId }
        : undefined
    if (createRecord && !recovered) {
      // A crash between the node write and adoption leaves a provisional node.
      // Only remove it when this command is the last graph writer and no other
      // edge or Selection can have claimed it. Otherwise preserve user data.
      if (
        recoveryIsExclusive &&
        !adoptRecord &&
        workflow.revision === createRecord.graphRevision &&
        recoveredNodeId &&
        !hasSelection(await this.dependencies.getSelection(workflow.id, recoveredNodeId))
      ) {
        try {
          await this.dependencies.applyCanvasCommand({
            commandId: `${request.commandId}:compensate`,
            workflowId: workflow.id,
            expectedGraphRevision: workflow.revision,
            operations: [{ type: 'remove_nodes', nodeIds: [recoveredNodeId] }],
          })
        } catch {
          throw new CanvasVideoMaterialMentionError('material_mention_compensation_failed')
        }
      }
      throw new CanvasVideoMaterialMentionError('workflow_revision_conflict')
    }
    if (!recovered && workflow.revision !== request.expectedWorkflowRevision)
      throw new CanvasVideoMaterialMentionError('workflow_revision_conflict')
    const capability = await this.dependencies.resolveCatalogCapability(target)
    const execution = capability ? resolveCanvasAudioExecutionConfiguration(capability) : undefined
    if (
      !isOrderedAudioMentionModel(capability) ||
      execution?.state !== 'active' ||
      (execution.model.adapterId !== 'volcengine.seed-audio' && execution.model.adapterId !== 'bailian.qwen-audio') ||
      execution.model.capabilities.maxAudioReferences < 1
    )
      throw new CanvasVideoMaterialMentionError('material_mention_model_unsupported')
    if (
      (await this.dependencies.resolveAssetMediaKind({ workflowId: workflow.id, assetId: source.assetId })) !== 'audio'
    )
      throw new CanvasVideoMaterialMentionError('material_mention_unbound')
    // Core prefers an edge over an identical direct asset. Allowing both would
    // persist a direct marker that disappears from the frozen reference set.
    if (target.data.sourceAsset?.assetId === source.assetId)
      throw new CanvasVideoMaterialMentionError('material_mention_invalid')
    const current = await this.projectCandidates(workflow, target)
    const max = Math.min(MAX_ORDERED_AUDIO_MENTIONS, execution.model.capabilities.maxAudioReferences)
    const referenceEdges = workflow.edges.filter(
      (edge) => edge.targetNodeId === target.id && edge.targetHandle === 'referenceAudios',
    )
    if (referenceEdges.length + (target.data.sourceAsset ? 1 : 0) >= max)
      throw new CanvasVideoMaterialMentionError('material_mention_reference_limit')
    // Validate user prose and every existing reference before any graph mutation.
    const pendingPrompt = replacePlaceholder(request.serializedPromptWithPlaceholder, 'edge:pending-audio-reference')
    let markers: ReturnType<typeof parseWorkflowMaterialMentions>
    try {
      markers = parseWorkflowMaterialMentions(pendingPrompt)
    } catch {
      throw new CanvasVideoMaterialMentionError('material_mention_invalid')
    }
    for (const marker of markers) {
      if (marker.type !== 'material' || marker.bindingId === 'edge:pending-audio-reference') continue
      const candidate = current.candidates.find((entry) => entry.bindingId === marker.bindingId)
      if (!candidate) throw new CanvasVideoMaterialMentionError('material_mention_unbound')
      if (!candidate.available)
        throw new CanvasVideoMaterialMentionError(candidate.disabledReason ?? 'material_mention_unbound')
    }
    let createdNodeId: string | undefined
    let createdSource: WorkflowNode | undefined
    let createdRevision: number | undefined
    try {
      const created =
        recovered ??
        (await create.create({
          commandId: `${request.commandId}:create`,
          workflowId: workflow.id,
          expectedWorkflowRevision: workflow.revision,
          position: source.position,
          material: { kind: 'asset', assetId: source.assetId },
        }))
      createdNodeId = created.nodeId
      const createdNode = created.workflow.nodes.find((node) => node.id === createdNodeId)
      createdSource = createdNode
      createdRevision = created.workflow.revision
      if (
        createdNode?.type !== 'audio_generation' ||
        createdNode.data.sourceAsset?.assetId !== source.assetId ||
        (await this.dependencies.resolveAssetMediaKind({ workflowId: workflow.id, assetId: source.assetId })) !==
          'audio' ||
        !hasSelection(await this.dependencies.getSelection(workflow.id, createdNodeId))
      )
        throw new CanvasVideoMaterialMentionError('material_mention_selection_missing')
      const bindingId = `edge:${edgeId}`
      const serializedPrompt = replacePlaceholder(request.serializedPromptWithPlaceholder, bindingId)
      const result = await this.dependencies.applyCanvasCommand({
        commandId: `${request.commandId}:mention`,
        workflowId: workflow.id,
        expectedGraphRevision: created.workflow.revision,
        operations: [
          {
            type: 'connect_edges',
            edges: [
              {
                id: edgeId,
                sourceNodeId: createdNodeId,
                sourceHandle: 'audio',
                targetNodeId: target.id,
                targetHandle: 'referenceAudios',
                order: referenceEdges.length,
                binding: { mode: 'follow_active', sourceNodeId: createdNodeId },
              },
            ],
          },
          { type: 'replace_nodes', nodes: [{ ...target, data: { ...target.data, prompt: serializedPrompt } }] },
        ],
      })
      const persisted = audioTarget(result.workflow, target.id)
      if (!persisted || persisted.data.prompt !== serializedPrompt)
        throw new CanvasVideoMaterialMentionError('material_mention_unbound')
      return Object.freeze({
        ok: true,
        workflow: result.workflow,
        bindingId,
        serializedPrompt,
        sourceNodeId: createdNodeId,
      })
    } catch (error) {
      if (createdNodeId) {
        const latest = await this.dependencies.getWorkflow(workflow.id).catch(() => undefined)
        if (latest?.edges.some((edge) => edge.id === edgeId)) {
          // A committed mention can outlive a lost response. Do not delete its source.
          throw new CanvasVideoMaterialMentionError('workflow_revision_conflict')
        }
        const latestSource = latest?.nodes.find((node) => node.id === createdNodeId)
        if (latest && latestSource) {
          // Never cascade-delete an independently edited or connected source,
          // even if our own edge was not committed. A newer graph revision is
          // ambiguous and must be left intact for explicit recovery.
          if (
            latest.revision !== createdRevision ||
            !createdSource ||
            JSON.stringify(latestSource) !== JSON.stringify(createdSource) ||
            latest.edges.some((edge) => edge.sourceNodeId === createdNodeId || edge.targetNodeId === createdNodeId)
          )
            throw new CanvasVideoMaterialMentionError('material_mention_compensation_failed')
          try {
            await this.dependencies.applyCanvasCommand({
              commandId: `${request.commandId}:compensate`,
              workflowId: workflow.id,
              expectedGraphRevision: latest.revision,
              operations: [{ type: 'remove_nodes', nodeIds: [createdNodeId] }],
            })
          } catch {
            throw new CanvasVideoMaterialMentionError('material_mention_compensation_failed')
          }
        }
      }
      if (error instanceof CanvasVideoMaterialMentionError) throw error
      throw new CanvasVideoMaterialMentionError('material_mention_unbound')
    }
  }

  private async resolve(
    workflow: WorkflowDocument,
    target: WorkflowAudioGenerationNode,
    source: Source,
  ): Promise<Readonly<{ bindingId: string; available: boolean; sourceNodeId?: string }>> {
    if (source.kind === 'direct_source') {
      if (
        !target.data.sourceAsset ||
        (await this.dependencies.resolveAssetMediaKind({
          workflowId: workflow.id,
          assetId: target.data.sourceAsset.assetId,
        })) !== 'audio'
      ) {
        throw new CanvasVideoMaterialMentionError('material_mention_unbound')
      }
      return Object.freeze({
        bindingId: `direct:${target.id}:asset:${target.data.sourceAsset.assetId}`,
        available: true,
      })
    }
    if (source.kind === 'library_asset') throw new CanvasVideoMaterialMentionError('material_mention_unbound')
    const edge = sortedAudioEdges(workflow, target.id).find((candidate) => candidate.id === source.edgeId)
    const sourceNode = edge ? workflow.nodes.find((node) => node.id === edge.sourceNodeId) : undefined
    if (!edge || !sourceNode || sourceNode.type !== 'audio_generation')
      throw new CanvasVideoMaterialMentionError('material_mention_unbound')
    return Object.freeze({
      bindingId: `edge:${edge.id}`,
      sourceNodeId: sourceNode.id,
      available:
        edge.binding?.mode === 'pinned' ||
        hasSelection(await this.dependencies.getSelection(workflow.id, sourceNode.id)),
    })
  }
}
