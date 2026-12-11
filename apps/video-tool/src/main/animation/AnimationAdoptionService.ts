import { createPrimaryWorkflow, type WorkflowDocument, type WorkflowNode } from '@hoodmagic/video-core'
import type { AnimationAdoptionReceipt, AnimationAdoptionRequest } from '../../shared/animation/adoption'
import type { AnimationRender } from '../../shared/animation/contracts'
import type { ImportedChatHistoryEntry } from '../../shared/creative/archive'
import { AnimationError, animationIdentity } from '../../shared/animation/model'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import type { CreativeProjectService } from '../creative/CreativeProjectService'
import { creativeFingerprint } from '../creative/CreativeStore'
import { markAuthoritativePreflightRefusal } from '../persistence/AuthoritativePreflightRefusal'
import { WorkflowNotFoundError } from '../workflows/workflowRepositoryErrors'

/** Adoption references the accepted render snapshot and original, never a live
 * editor draft or a synthetic supplier run. Main performs every destination write. */
export class AnimationAdoptionService {
  private readonly active = new Map<string, {fingerprint: string; promise: Promise<AnimationAdoptionReceipt>}>()
  constructor(private readonly d: { core: MainCoreRuntime; workflows: MainWorkflowRuntime; projects: CreativeProjectService }) {}
  adopt(input: AnimationAdoptionRequest): Promise<AnimationAdoptionReceipt> {
    animationIdentity(input.operationId); animationIdentity(input.renderId)
    const key = input.operationId, prior = this.active.get(key)
    if (prior) { if (prior.fingerprint !== creativeFingerprint(input)) return Promise.reject(new Error('This adoption operation has different input.')); return prior.promise }
    const promise = this.perform(input).finally(() => this.active.delete(key)); this.active.set(key, {fingerprint: creativeFingerprint(input), promise}); return promise
  }
  private async perform(input: AnimationAdoptionRequest): Promise<AnimationAdoptionReceipt> {
    const { core, projects } = this.d, previous = await projects.replay(input.operationId, input)
    if (previous) return previous.result as AnimationAdoptionReceipt
    const source = await projects.store.workbench({ type: 'animationCall', input: { type: 'renderGet', input: { renderId: input.renderId } } }) as AnimationRender | undefined
    if (!source || source.state !== 'succeeded' || !source.entryId || !source.contentId) throw new Error('Choose a completed animation original.')
    const library = core.getWorkbenchLibraryService(), stored = await library.sources.requireEntry(source.entryId), placement = stored.placements.find(item => item.scope.kind === 'local' && !item.deletedAt)
    if (!placement) throw new Error('The animation original has no active local library placement.')
    if (stored.entry.source.kind !== 'managed_file' || stored.entry.source.fileId !== source.contentId) throw new Error('The animation library identity does not match its accepted original.');
    const original = await library.managed.resolve(source.contentId)
    if (original.content.contentKind !== (source.format === 'mp4' ? 'video' : 'image')) throw new Error('Animation original media kind changed.')
    const base = { operationId: input.operationId, renderId: source.id, animationId: source.animationId, sourceRevision: source.sourceRevision, contentId: source.contentId, entryId: source.entryId, targetKind: input.target.kind }
    const selectionInput = { request: input, contentId: source.contentId }, selectionKey = `${input.operationId}:selection`
    let frozenSelection = await projects.replay(selectionKey, selectionInput)
    const prepareSelection = async () => {
      // Freeze only after the initial target guards. A resumed preparation may
      // already have effects and must never acquire a fresh effect:none proof.
      if (!frozenSelection) { const result = { request: structuredClone(input), entryId: stored.entry.id, placementId: placement.id, expectedEntryRevision: stored.entry.revision, expectedPlacementRevision: placement.revision }; await projects.commit(selectionKey, selectionInput, [], result); frozenSelection = { result } }
      const accepted = frozenSelection.result as { entryId: string; placementId: string; expectedEntryRevision: number; expectedPlacementRevision: number }
      await projects.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'project', ownerId: `animation-adoption:${creativeFingerprint(input.operationId).slice(0, 40)}`, referenceId: 'original', contentId: source.contentId! } })
      return { entryId: accepted.entryId, placementId: accepted.placementId, expectedEntryRevision: accepted.expectedEntryRevision, expectedPlacementRevision: accepted.expectedPlacementRevision }
    }
    let receipt: AnimationAdoptionReceipt
    if (input.target.kind === 'canvas') {
      const target = input.target, data = await core.readVideoToolData()
      const canvas = data.workspaceItems.find(item => item.id === target.workspaceItemId && item.kind === 'canvas')
      if (!canvas || canvas.kind !== 'canvas') throw new Error('The target Canvas is unavailable.')
      // Migrated Canvas tasks retain their original workflow owner. The visible
      // workspace item and the graph owner are separate persisted identities.
      const repository = this.d.workflows.getWorkflowRepository()
      const targetChanged = () => {
        const error = new AnimationError('workflow_revision_conflict', 'The target Canvas changed. Choose its current version before adopting the animation.', '$.target.expectedGraphRevision')
        return frozenSelection ? error : markAuthoritativePreflightRefusal(error, 'animation', error.path)
      }
      let workflow: WorkflowDocument, initialized = false
      try { workflow = await repository.getWorkflow(createPrimaryWorkflow(canvas.workflowOwnerId).id) }
      catch (error) {
        if (!(error instanceof WorkflowNotFoundError)) throw error
        // Do not materialize even an empty graph to reject an invalid version.
        if (target.expectedGraphRevision !== 0) throw targetChanged()
        workflow = await repository.getPrimaryWorkflow(canvas.workflowOwnerId); initialized = true
      }
      if (workflow.projectId !== canvas.workflowOwnerId) throw new Error('The target Canvas workflow owner changed.')
      const commandId = `animation-adopt-${creativeFingerprint(input.operationId).slice(0, 40)}`, completed = workflow.appliedCanvasCommands?.find(record => record.commandId === commandId)
      if (completed) { const draftId = `animation-draft-${creativeFingerprint(input.operationId).slice(0, 40)}`, assigned = completed.nodeIdentityAssignments?.find(item => item.draftNodeId === draftId)?.permanentNodeId; if (!assigned || !workflow.nodes.some(node => node.id === assigned)) throw new Error('The adopted Canvas node was removed; it will not be recreated.'); const receipt: AnimationAdoptionReceipt = { ...base, workspaceItemId: target.workspaceItemId, nodeId: assigned, graphRevision: completed.graphRevision }; await projects.commit(input.operationId, input, [], receipt); return receipt }
      if (workflow.revision !== target.expectedGraphRevision) {
        // A first materialization raced with another write; keep that uncertain
        // boundary separate from an initial read-only version refusal.
        if (initialized) throw new AnimationError('workflow_revision_conflict', 'The target Canvas changed during initialization.', '$.target.expectedGraphRevision')
        throw targetChanged()
      }
      const nodeId = `animation-draft-${creativeFingerprint(input.operationId).slice(0, 40)}`, position = { x: target.x ?? 120, y: target.y ?? 120 }
      if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) throw new Error('Invalid Canvas insertion position.')
      const asset = await library.prepareAsset(await prepareSelection())
      const node: WorkflowNode = { id: nodeId, type: source.format === 'mp4' ? 'video_asset' : 'image_asset', position, data: { assetId: asset.id, assetUrl: asset.assetUrl, name: source.snapshot.title, status: asset.status, namespace: 'public' } }
      const result = await repository.applyCanvasCommand({ commandId, workflowId: workflow.id, expectedGraphRevision: target.expectedGraphRevision, operations: [{ type: 'add_nodes', nodes: [node] }] })
      const journal = result.workflow.appliedCanvasCommands?.find(record => record.commandId === commandId), assigned = journal?.nodeIdentityAssignments?.find(item => item.draftNodeId === nodeId)?.permanentNodeId
      if (!assigned || !result.workflow.nodes.some(node => node.id === assigned)) throw new Error('Canvas adoption did not confirm its permanent node identity.')
      receipt = { ...base, workspaceItemId: target.workspaceItemId, nodeId: assigned, graphRevision: result.workflow.revision }
    } else if (input.target.kind === 'chat') {
      const workspaceItemId = input.target.workspaceItemId, data = await core.readVideoToolData()
      if (!data.workspaceItems.some(item => item.id === workspaceItemId && item.kind === 'chat')) throw new Error('The target Chat is unavailable.')
      await prepareSelection()
      const task = (await projects.list('task')).find(task => task.value.workspaceItemId === workspaceItemId), historyId = `animation-history-${creativeFingerprint(input.operationId).slice(0, 40)}`
      const entry: ImportedChatHistoryEntry = { id: historyId, workspaceItemId, kind: source.format === 'mp4' ? 'video' : 'image', prompt: source.snapshot.title, createdAt: source.createdAt, state: 'succeeded', foreignHistory: false, source: { kind: 'animation', animationId: source.animationId, sourceRevision: source.sourceRevision, renderId: source.id }, outputs: [{ id: `${historyId}-original`, mediaKind: source.format === 'mp4' ? 'video' : 'image', name: original.content.originalName, availability: 'available', contentId: original.content.id, sha256: original.content.sha256, mimeType: original.content.mimeType, sizeBytes: original.content.sizeBytes }] }
      receipt = { ...base, workspaceItemId, historyId }
      await projects.commit(input.operationId, input, [{ kind: 'document', id: historyId, ...(task?.projectId ? { projectId: task.projectId } : {}), expectedRevision: 0, value: { documentKind: 'chat_media_history', workspaceItemId, sourceKind: 'animation', entries: [entry] } }], receipt)
      return receipt
    } else if (input.target.kind === 'storyboard') {
      const target = input.target
      const selection = await prepareSelection()
      const result = await core.getStoryboardRuntime().api.attachStoryboardLibrarySelection({ commandId: `animation-adopt-${creativeFingerprint(input.operationId).slice(0, 40)}`, target: target.target, expectedValueRevision: target.expectedValueRevision, ...selection, role: target.role, ...(target.slotId ? { slotId: target.slotId } : {}) })
      receipt = { ...base, cellId: target.target.cellId, sequence: result.sequence }
    } else throw new Error('Unsupported animation adoption destination.')
    await projects.commit(input.operationId, input, [], receipt)
    return receipt
  }
}
