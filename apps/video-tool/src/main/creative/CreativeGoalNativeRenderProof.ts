import { createHash } from 'node:crypto'
import type { VideoToolData } from '@hoodmagic/storage'
import type { WorkflowDocument, WorkflowNode } from '@hoodmagic/video-core'
import type { AnimationRender } from '../../shared/animation/contracts'
import type { AnimationAdoptionRequest } from '../../shared/animation/adoption'
import type { CreativeRecord } from '../../shared/creative/contracts'
import type { CreativeToolReceipt, CreativeToolScope } from '../../shared/creative/tools'
import type { StoryboardCellAddress } from '../../shared/workbench/storyboardContracts'
import { parseImportedResultSnapshot } from '../../shared/workbench/importedResults'
import { libraryRecord } from '../../shared/workbench/libraryValidation'
import { workbenchFingerprint } from '../workbench/SqliteWorkbenchRecords'
import { directorReferenceOperationId, parseDirectorReferenceTarget } from '../workbench/director/DirectorReferenceService'
import { parseDirectorRenderSnapshot } from '../workbench/director/DirectorSnapshots'
import { canvasCommandFingerprint } from '../workflows/canvasCommandFingerprint'
import type { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'
import { hasGoalNativeAssetBinding } from './CreativeGoalAssetBinding'
import type { GoalTransferJournalSource } from './CreativeGoalChatCanvasTransfer'
import type { GoalAdoptionSnapshot, GoalNativeRef, GoalOriginal, GoalReadContext } from './CreativeGoalTypes'

export type NativeRenderSourceRef = Readonly<{ kind: 'animation_render' | 'director_export'; id: string }>
export type NativeRenderIdentity = Readonly<{
  sourceRef: GoalNativeRef; ownerId: string; sourceRevision: number; state: string
  entryId?: string; contentId?: string; mediaKind: 'image' | 'video'
}>
export type NativeRenderOriginalProof = Readonly<{
  sourceRef: GoalNativeRef; ownerId: string; sourceRevision: number
  entryId: string; contentId: string; original: GoalOriginal
}>
export type NativeRenderTargetState = Readonly<{ data: VideoToolData; workflow?: WorkflowDocument }>
/** Main-only read ports. These return verified bytes/current native state; they
 * must never call an adoption, export recovery or write-capable receipt API. */
export type NativeRenderGoalProofPorts = Readonly<{
  getNativeRenderIdentity?(request: { source: NativeRenderSourceRef; scope: CreativeToolScope }): Promise<NativeRenderIdentity>
  getNativeRenderOriginalProof?(request: { source: NativeRenderSourceRef; scope: CreativeToolScope }): Promise<NativeRenderOriginalProof>
  getNativeRenderTargetState?(request: { target: GoalNativeRef; scope: CreativeToolScope }): Promise<NativeRenderTargetState>
  getNativeRenderAssetOriginalProof?(request: { assetId: string; scope: CreativeToolScope }): Promise<GoalOriginal>
}>
type Dependencies = Readonly<{ projects: CreativeProjectService; ports: NativeRenderGoalProofPorts }>
const record = (value: unknown): Record<string, unknown> => libraryRecord(value) ? value : {}
const same = (a: unknown, b: unknown) => workbenchFingerprint(a) === workbenchFingerprint(b)
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const invalid = (): never => { throw new Error('native_goal_render_proof_unavailable') }
const scopeFor = (context: GoalReadContext): CreativeToolScope => ({ projectId: context.projectId, sessionId: context.sessionId, operationId: `goal-render-proof:${context.rootTurnId}` })

function journal(operation: CreativeRecord, projectId: string): GoalTransferJournalSource {
  const receipt = record(operation.value.receipt), scope = record(operation.value.scope)
  if (operation.projectId !== projectId || operation.value.phase !== 'completed' || receipt.operationId !== operation.id || receipt.tool !== operation.value.tool
    || receipt.projectId !== projectId || scope.projectId !== projectId || scope.operationId !== operation.id || typeof scope.sessionId !== 'string'
    || receipt.sessionId !== scope.sessionId || receipt.workItemId !== scope.workItemId || !Array.isArray(receipt.artifacts)) return invalid()
  return { operation, receipt: receipt as unknown as CreativeToolReceipt, scope: scope as unknown as CreativeToolScope }
}

/** Exact immutable render/export -> publication -> Library entry/placement ->
 * actual managed original. Equal bytes from a different render are never an
 * identity join. Supplies the precise render observation ref and only the
 * unambiguous legacy Library refs that observation may use. */
export async function readGoalNativeRenderSource(d: Dependencies, context: GoalReadContext, source: NativeRenderSourceRef) {
  if (!d.ports.getNativeRenderOriginalProof) throw new Error('native_goal_port_unavailable:getNativeRenderOriginalProof')
  const proof = await d.ports.getNativeRenderOriginalProof({ source, scope: scopeFor(context) })
  if (proof.sourceRef.kind !== source.kind || proof.sourceRef.id !== source.id || proof.original.id !== proof.contentId) return invalid()
  const entry = await d.projects.store.workbench({ type: 'getEntry', input: { entryId: proof.entryId } })
  const content = await d.projects.store.workbench({ type: 'getManagedContent', input: { id: proof.contentId } })
  if (!entry || !content || entry.entry.availability !== 'available' || content.id !== proof.original.id || content.sha256 !== proof.original.sha256
    || content.sizeBytes !== proof.original.sizeBytes || entry.entry.contentKind !== content.contentKind || entry.entry.mimeType !== content.mimeType || entry.entry.sizeBytes !== content.sizeBytes) return invalid()
  const placements = entry.placements.filter(placement => placement.scope.kind === 'local' && !placement.deletedAt)
  if (!placements.length) return invalid()
  let native: unknown, uniquelyAttributedObservation = true
  if (source.kind === 'animation_render') {
    const render = await d.projects.store.workbench({ type: 'animationCall', input: { type: 'renderGet', input: { renderId: source.id } } }) as AnimationRender | undefined
    if (!render || render.id !== source.id || render.state !== 'succeeded' || render.animationId !== proof.ownerId || render.sourceRevision !== proof.sourceRevision
      || render.contentId !== content.id || render.entryId !== entry.entry.id || content.contentKind !== (render.format === 'png' ? 'image' : 'video')
      || entry.entry.source.kind !== 'managed_file' || entry.entry.source.fileId !== content.id) return invalid()
    native = render
    // Animation publication uses the content-addressed managed_file Library
    // source. Separate native renders can therefore share one Library entry.
    // That entry proves the bytes, but a Library observation cannot identify
    // which one of those native renders the model inspected.
    // This Main-only query includes live and archived renders across owners;
    // an unlinked or purged source must not make a shared entry look unique.
    const renders = await d.projects.store.workbench({ type: 'animationCall', input: { type: 'rendersForEntry', input: { entryId: entry.entry.id } } }) as readonly AnimationRender[]
    uniquelyAttributedObservation = renders.length === 1 && renders[0]?.id === render.id
  } else {
    const output = await d.projects.store.workbench({ type: 'getDirectorOutput', input: { exportId: source.id } })
    if (!output || output.exportId !== source.id || output.contentId !== content.id || output.snapshot.sceneId !== proof.ownerId || output.snapshot.sceneRevision !== proof.sourceRevision
      || content.contentKind !== output.snapshot.kind || entry.entry.source.kind !== 'director_export' || entry.entry.source.exportId !== source.id) return invalid()
    parseDirectorRenderSnapshot(output.snapshot); native = output
  }
  const observationRefs = uniquelyAttributedObservation ? placements.map(placement => ({ kind: 'library_entry' as const, id: entry.entry.id, parentId: placement.id, revision: entry.entry.revision })) : []
  const renderObservationRef: GoalNativeRef = { ...source, parentId: proof.ownerId, revision: proof.sourceRevision }
  return { ...proof, entry, content, native, observationRefs, renderObservationRef,
    token: creativeFingerprint({ proof, entry, content, native, observationRefs, renderObservationRef }) }
}

async function producer(d: Dependencies, context: GoalReadContext, source: NativeRenderSourceRef) {
  const tool = source.kind === 'animation_render' ? 'animation_render' : 'director_render', matches: GoalTransferJournalSource[] = []
  for (const operation of await d.projects.list('operation', context.projectId)) if (operation.value.tool === tool && record(record(operation.value.receipt).result).id === source.id) {
    try { matches.push(journal(operation, context.projectId)) } catch { /* Incomplete/foreign journals cannot own a render. */ }
  }
  if (matches.length !== 1) return invalid()
  const saved = matches[0]!, original = await readGoalNativeRenderSource(d, context, source), result = record(saved.receipt.result)
  if (source.kind === 'animation_render' ? result.animationId !== original.ownerId || result.sourceRevision !== original.sourceRevision : result.sceneId !== original.ownerId || result.sceneRevision !== original.sourceRevision) return invalid()
  return { saved, original }
}

async function targetState(d: Dependencies, context: GoalReadContext, target: GoalNativeRef) {
  if (!d.ports.getNativeRenderTargetState) throw new Error('native_goal_port_unavailable:getNativeRenderTargetState')
  const state = await d.ports.getNativeRenderTargetState({ target, scope: scopeFor(context) })
  if (target.kind === 'canvas_node') {
    const workflow = state.workflow
    if (!target.parentId || !workflow || workflow.id !== target.parentId || !workflow.nodes.some(node => node.id === target.id)) return invalid()
    const workspaceItemId = await d.projects.canvasWorkspaceItemId(workflow.projectId)
    if (!workspaceItemId) return invalid()
    await d.projects.assertTask(context.projectId, workspaceItemId)
    if (!state.data.workspaceItems.some(item => item.kind === 'canvas' && item.id === workspaceItemId && item.workflowOwnerId === workflow.projectId)) return invalid()
    return { ...state, workspaceItemId }
  }
  if (target.kind !== 'task') return invalid()
  await d.projects.assertTask(context.projectId, target.id)
  if (!state.data.workspaceItems.some(item => item.id === target.id && item.kind === 'chat')) return invalid()
  return { ...state, workspaceItemId: target.id }
}

async function assetOriginal(d: Dependencies, context: GoalReadContext, state: NativeRenderTargetState, assetId: string, original: GoalOriginal) {
  const assets = state.data.assetCache.items.filter(asset => asset.id === assetId), asset = assets[0]
  if (assets.length !== 1 || !asset || asset.status !== 'Active' || asset.contentHash !== original.sha256 || asset.sizeBytes !== original.sizeBytes || !d.ports.getNativeRenderAssetOriginalProof) return invalid()
  const bytes = await d.ports.getNativeRenderAssetOriginalProof({ assetId, scope: scopeFor(context) })
  if (bytes.id !== asset.id || bytes.sha256 !== original.sha256 || bytes.sizeBytes !== original.sizeBytes) return invalid()
  return asset
}

function nodeAssignment(workflow: WorkflowDocument, commandId: string, draft: WorkflowNode, revision: number, nodeId: string) {
  const command = workflow.appliedCanvasCommands?.find(command => command.commandId === commandId)
  if (!command || command.graphRevision !== revision + 1 || !same(command.changedNodeIds, [nodeId]) || command.changedEdgeIds.length
    || command.nodeIdentityAssignments?.length !== 1 || command.nodeIdentityAssignments[0]?.draftNodeId !== draft.id || command.nodeIdentityAssignments[0]?.permanentNodeId !== nodeId
    || command.payloadFingerprint !== canvasCommandFingerprint({ commandId, workflowId: workflow.id, expectedGraphRevision: revision, operations: [{ type: 'add_nodes', nodes: [draft] }] })) return invalid()
  return command
}

async function animationAdoption(d: Dependencies, context: GoalReadContext, saved: GoalTransferJournalSource, target: GoalNativeRef) {
  const result = record(saved.receipt.result), native = await d.projects.store.workbench({ type: 'creativeReceipt', input: { operationId: saved.operation.id } })
  const frozen = await d.projects.store.workbench({ type: 'creativeReceipt', input: { operationId: `${saved.operation.id}:selection` } }), selection = record(frozen?.result)
  const request = selection.request as AnimationAdoptionRequest | undefined
  if (!native || !same(native.result, result) || !request || request.operationId !== saved.operation.id || request.renderId !== result.renderId
    || !same((await d.projects.replay(`${saved.operation.id}:selection`, { request, contentId: result.contentId }))?.result, selection)
    || !same((await d.projects.replay(saved.operation.id, request))?.result, result)) return invalid()
  const source: NativeRenderSourceRef = { kind: 'animation_render', id: request.renderId }, from = await producer(d, context, source), render = from.original.native as AnimationRender
  if (result.operationId !== saved.operation.id || result.animationId !== render.animationId || result.sourceRevision !== render.sourceRevision
    || result.contentId !== render.contentId || result.entryId !== render.entryId || result.targetKind !== request.target.kind
    || selection.entryId !== from.original.entryId || !from.original.entry.placements.some(placement => placement.id === selection.placementId && placement.scope.kind === 'local' && !placement.deletedAt)
    || saved.operation.value.fingerprint !== creativeFingerprint({ scope: saved.scope, tool: 'animation_adopt', args: { animationId: render.animationId, renderId: render.id, target: request.target } })) return invalid()
  let state: unknown, createdRef: GoalNativeRef | undefined
  if (request.target.kind === 'canvas') {
    if (target.kind !== 'canvas_node' || result.nodeId !== target.id) return undefined
    const current = await targetState(d, context, target), workflow = current.workflow!, node = workflow.nodes.find(node => node.id === target.id)!
    if (current.workspaceItemId !== request.target.workspaceItemId || result.workspaceItemId !== current.workspaceItemId || result.graphRevision !== request.target.expectedGraphRevision + 1 || node.type !== (render.format === 'png' ? 'image_asset' : 'video_asset')) return invalid()
    if (node.type !== 'image_asset' && node.type !== 'video_asset') return invalid()
    const selectedAsset = current.data.assetCache.items.find(asset => asset.id === node.data.assetId), library = selectedAsset?.librarySelection
    if (!selectedAsset) return invalid()
    if (library?.entryId !== from.original.entryId || library.placementId !== selection.placementId || library.origin !== 'local') return undefined
    const asset = await assetOriginal(d, context, current, node.data.assetId, from.original.original)
    if (!hasGoalNativeAssetBinding(node.data, asset)) return undefined
    const draft: WorkflowNode = { id: `animation-draft-${creativeFingerprint(saved.operation.id).slice(0, 40)}`, type: render.format === 'png' ? 'image_asset' : 'video_asset', position: { x: request.target.x ?? 120, y: request.target.y ?? 120 }, data: { assetId: asset.id, assetUrl: asset.assetUrl, name: render.snapshot.title, status: asset.status, namespace: 'public' } }
    const command = nodeAssignment(workflow, `animation-adopt-${creativeFingerprint(saved.operation.id).slice(0, 40)}`, draft, request.target.expectedGraphRevision, target.id)
    createdRef = { ...target, revision: command.graphRevision }; state = { current, node, asset, command }
  } else if (request.target.kind === 'chat') {
    if (target.kind !== 'task' || target.id !== request.target.workspaceItemId) return undefined
    const current = await targetState(d, context, target), historyId = `animation-history-${creativeFingerprint(saved.operation.id).slice(0, 40)}`, history = await d.projects.get('document', historyId), value = record(history?.value)
    const entries = Array.isArray(value.entries) ? value.entries.map(record) : [], entry = entries[0], outputs = Array.isArray(entry?.outputs) ? entry.outputs.map(record) : [], output = outputs[0]
    if (!history || history.projectId !== context.projectId || result.historyId !== historyId || result.workspaceItemId !== current.workspaceItemId || value.documentKind !== 'chat_media_history' || value.workspaceItemId !== target.id || value.sourceKind !== 'animation'
      || entries.length !== 1 || entry?.id !== historyId || entry.workspaceItemId !== target.id || entry.state !== 'succeeded' || entry.foreignHistory !== false
      || !same(entry.source, { kind: 'animation', animationId: render.animationId, sourceRevision: render.sourceRevision, renderId: render.id })
      || outputs.length !== 1 || output?.id !== `${historyId}-original` || output.contentId !== from.original.contentId || output.sha256 !== from.original.original.sha256 || output.sizeBytes !== from.original.original.sizeBytes || output.availability !== 'available') return invalid()
    state = { current, history }
  } else {
    if (target.kind !== 'storyboard_cell' || target.parentId !== request.target.target.bookId || target.id !== request.target.target.cellId) return undefined
    const commandId = `animation-adopt-${creativeFingerprint(saved.operation.id).slice(0, 40)}`
    const mediaRequest = { commandId, target: request.target.target, expectedValueRevision: request.target.expectedValueRevision, entryId: selection.entryId, placementId: selection.placementId, expectedEntryRevision: selection.expectedEntryRevision, expectedPlacementRevision: selection.expectedPlacementRevision, role: request.target.role, ...(request.target.slotId ? { slotId: request.target.slotId } : {}) }
    const selected = await storyboardSelection(d, request.target.target, commandId, workbenchFingerprint(mediaRequest), from.original.contentId)
    if (!selected) return undefined
    state = selected
    if (result.cellId !== target.id || result.sequence !== selected.receipt.sequence) return invalid()
  }
  return { selection: { sourceOperationId: from.saved.operation.id, original: from.original.original, nativeAdoptionOperationId: saved.operation.id }, createdRef, token: creativeFingerprint({ saved, native, frozen, from, state }) }
}

async function storyboardSelection(d: Dependencies, address: StoryboardCellAddress, commandId: string, requestFingerprint: string, contentId: string, directorId?: string) {
  const receipt = await d.projects.store.workbench({ type: 'getStoryboardCommandReceipt', input: { commandId, bookId: address.bookId, requestFingerprint } })
  const cell = await d.projects.store.workbench({ type: 'getStoryboardCell', input: { target: address } })
  const versionId = `sbv-${digest(`${commandId}:${contentId}`)}`, version = await d.projects.store.workbench({ type: 'getStoryboardVersion', input: { versionId, cellId: address.cellId } })
  if (!receipt || receipt.commandId !== commandId || receipt.bookId !== address.bookId || cell.cellId !== address.cellId || cell.bookId !== address.bookId || cell.rowId !== address.rowId || cell.columnId !== address.columnId
    || !receipt.event.changedCellIds.includes(cell.cellId) || !version || version.cellId !== cell.cellId || version.origin !== 'import' || version.mediaSource?.contentId !== contentId || version.mediaSource.availability !== 'available'
    || directorId !== undefined && version.mediaSource.director?.exportId !== directorId) return invalid()
  if (!('slots' in cell.value) || !cell.value.slots.some(slot => slot.selectedVersionId === versionId)) return undefined
  return { receipt, cell, version }
}

async function directorAdoption(d: Dependencies, context: GoalReadContext, saved: GoalTransferJournalSource, target: GoalNativeRef) {
  const native = await d.projects.store.workbench({ type: 'getOperation', input: { id: directorReferenceOperationId(saved.operation.id) } }), intent = record(native?.privateData), frozen = record(intent.frozen)
  if (!native || native.kind !== 'director_reference' || native.state !== 'published' || intent.version !== 1) return invalid()
  const request = parseDirectorReferenceTarget(intent.request), result = record(saved.receipt.result)
  if (request.operationId !== saved.operation.id || native.fingerprint !== workbenchFingerprint(request)
    || saved.operation.value.fingerprint !== workbenchFingerprint({ tool: 'director_attach', input: { exportId: request.exportId, target: request.target }, projectId: saved.scope.projectId, sessionId: saved.scope.sessionId, workItemId: saved.scope.workItemId })) return invalid()
  const from = await producer(d, context, { kind: 'director_export', id: request.exportId }), snapshot = parseDirectorRenderSnapshot(frozen.source)
  if (frozen.entryId !== from.original.entryId || frozen.contentId !== from.original.contentId || !same(snapshot, record(from.original.native).snapshot)
    || frozen.assetId !== `director-asset-${workbenchFingerprint(native.id).slice(0, 40)}` || result.operationId !== saved.operation.id || result.entryId !== from.original.entryId || result.workspaceItemId !== request.target.workspaceItemId) return invalid()
  let state: unknown, createdRef: GoalNativeRef | undefined
  if (request.target.kind === 'canvas') {
    if (target.kind !== 'canvas_node' || result.nodeId !== target.id) return undefined
    const current = await targetState(d, context, target), workflow = current.workflow!, node = workflow.nodes.find(node => node.id === target.id)!, draft = frozen.node as WorkflowNode
    const published = parseImportedResultSnapshot(frozen.result), stored = await d.projects.store.workbench({ type: 'getImportedSnapshot', input: { snapshotId: published.id, workflowId: workflow.id } })
    if (request.target.workspaceItemId !== current.workspaceItemId || !stored || !same(stored, published) || published.directorExportId !== request.exportId || published.sourceNodeId !== target.id || frozen.publishedNodeId !== target.id
      || published.workflowId !== workflow.id || published.workspaceItemId !== current.workspaceItemId || published.outputs.length !== 1) return invalid()
    if (node.type !== 'imported_result' || !same(node.data.reference, { snapshotId: published.id, outputId: published.selectedOutputId })) return undefined
    const output = published.outputs[0]!, content = output.content
    if (content.kind !== 'managed' || content.contentId !== from.original.contentId || content.sha256 !== from.original.original.sha256 || content.sizeBytes !== from.original.original.sizeBytes || content.assetId !== frozen.assetId || output.id !== published.selectedOutputId) return invalid()
    const asset = await assetOriginal(d, context, current, String(frozen.assetId), from.original.original)
    if (asset.directorExportId !== request.exportId) return invalid()
    const command = nodeAssignment(workflow, `director-insert:${workbenchFingerprint(native.id)}`, draft, request.target.expectedGraphRevision, target.id)
    if (record(native.publicResult).workflowId !== workflow.id || record(native.publicResult).workspaceItemId !== current.workspaceItemId) return invalid()
    createdRef = { ...target, revision: command.graphRevision }; state = { current, published, stored, asset, command }
  } else {
    if (target.kind !== 'task' || target.id !== request.target.workspaceItemId) return undefined
    const current = await targetState(d, context, target), item = current.data.workspaceItems.find(item => item.id === target.id && item.kind === 'chat')
    if (item?.kind !== 'chat' || result.draftRevision !== request.target.expectedDraftRevision + 1 || record(native.publicResult).draftRevision !== result.draftRevision || record(native.publicResult).entryId !== result.entryId) return invalid()
    const reference = item.videoDraft?.composer?.videoReferences?.filter(ref => ref.selectionId === `director-selection-${workbenchFingerprint(native.id)}`)
    if (!reference?.length) return undefined
    if (reference.length !== 1 || reference[0]?.assetId !== frozen.assetId || reference[0]?.role !== (snapshot.kind === 'video' ? 'reference_video' : 'reference_image')) return invalid()
    const asset = await assetOriginal(d, context, current, String(frozen.assetId), from.original.original)
    if (asset.directorExportId !== request.exportId) return invalid()
    state = { current, item, reference, asset }
  }
  return { selection: { sourceOperationId: from.saved.operation.id, original: from.original.original, nativeAdoptionOperationId: saved.operation.id }, createdRef, token: creativeFingerprint({ saved, native, from, state }) }
}

async function directorStoryboardAdoption(d: Dependencies, context: GoalReadContext, saved: GoalTransferJournalSource, target: GoalNativeRef) {
  if (target.kind !== 'storyboard_cell' || !target.parentId) return undefined
  // Read the exact accepted native request. Earlier commands without this
  // retained proof stay unavailable; current revisions/slots are never used
  // to guess historical arguments or to submit a replacement command.
  const proof = await d.projects.store.workbench({ type: 'getStoryboardCommandProof', input: { commandId: saved.operation.id, bookId: target.parentId } })
  const wrapper = record(proof?.request), accepted = record(wrapper.acceptedRequest), version = record(accepted.version), acceptedDirector = record(record(version.mediaSource).director), address = record(accepted.target)
  if (!proof || wrapper.kind !== 'attach_media' || wrapper.commandId !== saved.operation.id || accepted.commandId !== saved.operation.id
    || !same(wrapper.target, accepted.target) || address.bookId !== target.parentId || address.cellId !== target.id
    || !Number.isSafeInteger(accepted.expectedValueRevision) || Number(accepted.expectedValueRevision) < 0 || typeof acceptedDirector.exportId !== 'string'
    || accepted.requestFingerprint !== wrapper.requestFingerprint || !same(proof.receipt, saved.receipt.result)) return invalid()
  const request = { commandId: saved.operation.id, target: accepted.target, expectedValueRevision: accepted.expectedValueRevision, exportId: acceptedDirector.exportId, role: accepted.role, ...(accepted.slotId === undefined ? {} : { slotId: accepted.slotId }) }
  if (wrapper.requestFingerprint !== workbenchFingerprint(request)) return invalid()
  const { commandId: _commandId, ...args } = request
  if (saved.operation.value.fingerprint !== workbenchFingerprint({ tool: 'storyboard_attach_director', input: args, projectId: saved.scope.projectId, sessionId: saved.scope.sessionId, workItemId: saved.scope.workItemId })) return invalid()
  const from = await producer(d, context, { kind: 'director_export', id: request.exportId }), snapshot = record(record(from.original.native).snapshot)
  const state = await storyboardSelection(d, address as StoryboardCellAddress, saved.operation.id, String(wrapper.requestFingerprint), from.original.contentId, request.exportId)
  if (!state) return undefined
  if (!same(state.version, version) || !same(state.version.mediaSource?.director, { exportId: request.exportId, sceneId: from.original.ownerId, sceneRevision: from.original.sourceRevision, shotId: snapshot.shotId, cameraId: snapshot.cameraId })) return invalid()
  return { selection: { sourceOperationId: from.saved.operation.id, original: from.original.original, nativeAdoptionOperationId: saved.operation.id }, token: creativeFingerprint({ saved, proof, from, state }) }
}

/** Current target + original native adoption receipt, read without recovering
 * any pending side effect. Relevant missing legacy proof remains Blocked. */
export async function readGoalNativeRenderAdoptions(d: Dependencies, context: GoalReadContext, target: GoalNativeRef): Promise<GoalAdoptionSnapshot> {
  const selections: GoalAdoptionSnapshot['selections'][number][] = [], tokens: string[] = []
  // Node IDs are local to a workflow (e.g. every new Canvas can have video-1).
  // Resolve the actual target owner before opening candidate native journals.
  // Explicit foreign owners are irrelevant; missing proof for this exact
  // owner/node still reaches the strict readers below and remains Blocked.
  const workspaceItemId = target.kind === 'canvas_node' ? (await targetState(d, context, target)).workspaceItemId : undefined
  for (const operation of await d.projects.list('operation', context.projectId)) {
    const tool = operation.value.tool
    if (!['animation_adopt', 'director_attach', 'storyboard_attach_director'].includes(String(tool))) continue
    const result = record(record(operation.value.receipt).result), event = record(result.event)
    const relevant = target.kind === 'canvas_node' ? result.nodeId === target.id
      : target.kind === 'task' ? result.workspaceItemId === target.id && (tool === 'director_attach' || result.targetKind === 'chat')
      : target.kind === 'storyboard_cell' ? tool === 'storyboard_attach_director'
        ? result.bookId === target.parentId && Array.isArray(event.changedCellIds) && event.changedCellIds.includes(target.id)
        : result.cellId === target.id : false
    if (!relevant) continue
    if (target.kind === 'canvas_node' && typeof result.workspaceItemId === 'string' && result.workspaceItemId !== workspaceItemId) continue
    const saved = journal(operation, context.projectId)
    const proof = tool === 'animation_adopt' ? await animationAdoption(d, context, saved, target) : tool === 'director_attach' ? await directorAdoption(d, context, saved, target) : await directorStoryboardAdoption(d, context, saved, target)
    if (proof) { selections.push(proof.selection); tokens.push(proof.token) }
  }
  return { targetRef: target, selections, token: creativeFingerprint({ target, selections, tokens }) }
}

export async function readGoalNativeRenderCreation(d: Dependencies, context: GoalReadContext, saved: GoalTransferJournalSource): Promise<readonly GoalNativeRef[]> {
  const result = record(saved.receipt.result)
  if (!['animation_adopt', 'director_attach'].includes(saved.receipt.tool) || typeof result.nodeId !== 'string' || typeof result.workspaceItemId !== 'string') return invalid()
  const parentId = (await d.ports.getNativeRenderTargetState?.({ target: { kind: 'task', id: result.workspaceItemId }, scope: scopeFor(context) }))?.workflow?.id
  if (!parentId) return invalid()
  const target: GoalNativeRef = { kind: 'canvas_node', id: result.nodeId, parentId }
  const proof = saved.receipt.tool === 'animation_adopt' ? await animationAdoption(d, context, saved, target) : await directorAdoption(d, context, saved, target)
  if (!proof?.createdRef) return invalid()
  return [proof.createdRef]
}
