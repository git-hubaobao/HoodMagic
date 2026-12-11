import { createHash } from 'node:crypto'
import type { AssetItem } from '@hoodmagic/video-core'
import type { CreativeRecord } from '../../shared/creative/contracts'
import type { CreativeToolReceipt, CreativeToolScope } from '../../shared/creative/tools'
import type { LibraryImportBatch, LibraryImportItem, LibraryOriginalSelection } from '../../shared/workbench/libraryContracts'
import { libraryRecord } from '../../shared/workbench/libraryValidation'
import { workbenchFingerprint } from '../workbench/SqliteWorkbenchRecords'
import type { WorkbenchOperation } from '../workbench/WorkbenchStoreContracts'
import type { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'
import { hasGoalNativeAssetBinding } from './CreativeGoalAssetBinding'
import type { GoalTransferJournalSource } from './CreativeGoalChatCanvasTransfer'
import type { GoalAdoptionSnapshot, GoalNativeRef, GoalOriginal, GoalReadContext } from './CreativeGoalTypes'
import type { NativeRenderGoalProofPorts } from './CreativeGoalNativeRenderProof'
import { projectNativeChatCanvasResult, validateNativeChatCanvasResult } from './tools/NativeChatCanvasResultSchemas'

export type GoalLibraryCanvasAdoptionPorts = Pick<NativeRenderGoalProofPorts, 'getNativeRenderTargetState'> & Readonly<{
  /** Main reads both actual originals; this never downloads or recovers a file. */
  getLibraryPreparedAssetProof?(request: { entryId: string; placementId: string; contentId: string; assetId: string; scope: CreativeToolScope }): Promise<Readonly<{ asset: AssetItem; original: GoalOriginal; libraryOriginal: GoalOriginal }>>
}>
type Dependencies = Readonly<{ projects: CreativeProjectService; ports: GoalLibraryCanvasAdoptionPorts }>
type ImportProof = Readonly<{ operation: WorkbenchOperation; batch: LibraryImportBatch; item: LibraryImportItem; child: WorkbenchOperation; contentId: string }>
const record = (value: unknown): Record<string, unknown> => libraryRecord(value) ? value : {}
const same = (a: unknown, b: unknown) => workbenchFingerprint(a) === workbenchFingerprint(b)
const invalid = (): never => { throw new Error('native_goal_library_canvas_adoption_proof_unavailable') }
const integer = (value: unknown, minimum = 0): value is number => Number.isSafeInteger(value) && Number(value) >= minimum
const identity = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 240 && !/[\u0000-\u001f\u007f]/u.test(value)
const toolFingerprint = (tool: string, input: unknown, scope: CreativeToolScope) => workbenchFingerprint({ tool, input, projectId: scope.projectId, sessionId: scope.sessionId, workItemId: scope.workItemId })
const scopeFor = (context: GoalReadContext): CreativeToolScope => ({ projectId: context.projectId, sessionId: context.sessionId, operationId: `goal-library-proof:${context.rootTurnId}` })

function matchesPreparedAssetReceipt(asset: AssetItem, value: unknown): boolean {
  try { validateNativeChatCanvasResult('library_prepare_asset', value) } catch { return false }
  const current = record(projectNativeChatCanvasResult('library_prepare_asset', asset)), saved = record(value)
  const { updatedAt: currentUpdatedAt, width: currentWidth, height: currentHeight, ...currentIdentity } = current
  const { updatedAt: savedUpdatedAt, width: savedWidth, height: savedHeight, ...savedIdentity } = saved
  // The native Canvas binder can fill previously absent verified dimensions
  // and advance updatedAt through CanvasAssetVerifiedFacts. That enrichment
  // does not change the original prepare's immutable source/content identity.
  // Existing recorded dimensions must still match exactly; newly added image
  // facts must agree with the Main-inspected original's existing media facts.
  const facts = record(current.videoInputMediaFacts)
  const dimension = (before: unknown, now: unknown, verified: unknown) => before === undefined
    ? now === undefined || current.assetType === 'Image' && integer(now, 1) && now === verified
    : before === now
  return same(currentIdentity, savedIdentity)
    && typeof currentUpdatedAt === 'string' && typeof savedUpdatedAt === 'string'
    && Number.isFinite(Date.parse(currentUpdatedAt)) && Number.isFinite(Date.parse(savedUpdatedAt)) && Date.parse(currentUpdatedAt) >= Date.parse(savedUpdatedAt)
    && dimension(savedWidth, currentWidth, facts.width) && dimension(savedHeight, currentHeight, facts.height)
}

function journalSource(operation: CreativeRecord, context: GoalReadContext): GoalTransferJournalSource | undefined {
  const receipt = record(operation.value.receipt), scope = record(operation.value.scope)
  if (operation.projectId !== context.projectId || operation.value.phase !== 'completed' || receipt.phase !== 'completed'
    || operation.value.tool !== receipt.tool || receipt.operationId !== operation.id || scope.operationId !== operation.id
    || receipt.projectId !== context.projectId || scope.projectId !== context.projectId || !identity(scope.sessionId)
    || receipt.sessionId !== scope.sessionId || receipt.workItemId !== scope.workItemId || !Array.isArray(receipt.artifacts)) return undefined
  return { operation, receipt: receipt as unknown as CreativeToolReceipt, scope: scope as unknown as CreativeToolScope }
}

async function preparedSources(d: Dependencies, context: GoalReadContext, selection: LibraryOriginalSelection) {
  const candidates: GoalTransferJournalSource[] = []
  for (const operation of await d.projects.list('operation', context.projectId)) {
    if (operation.value.tool !== 'library_prepare_asset') continue
    const saved = journalSource(operation, context), result = record(saved?.receipt.result), selected = record(result.librarySelection)
    if (!saved || selected.entryId !== selection.entryId || selected.placementId !== selection.placementId || !identity(result.id)) continue
    // Legacy operations can be proved only by exactly recomputing their closed
    // no-optional input; private arguments on new records fix both revisions.
    const args = operation.value.args === undefined ? selection : record(operation.value.args)
    if (!same(args, selection) || operation.value.fingerprint !== toolFingerprint('library_prepare_asset', args, saved.scope)) continue
    if ((await d.projects.session(saved.scope.sessionId)).projectId !== context.projectId) continue
    candidates.push(saved)
  }
  if (!candidates.length || new Set(candidates.map(saved => record(saved.receipt.result).id)).size !== 1) return invalid()
  // Repeating the exact native preparation does not CREATE another source.
  // Use a stable canonical real operation and retain every supporting receipt.
  return candidates.sort((a, b) => a.operation.createdAt.localeCompare(b.operation.createdAt) || a.operation.id.localeCompare(b.operation.id))
}

async function importSources(d: Dependencies, asset: AssetItem, selection: LibraryOriginalSelection) {
  const stored = await d.projects.store.workbench({ type: 'getEntry', input: { entryId: selection.entryId } })
  const entry = stored?.entry, placement = stored?.placements.find(item => item.id === selection.placementId && !item.deletedAt)
  if (!entry || !placement || entry.id !== selection.entryId || placement.entryId !== entry.id || entry.revision !== selection.expectedEntryRevision
    || placement.revision !== selection.expectedPlacementRevision || asset.librarySelection?.origin !== placement.scope.kind
    || (placement.scope.kind === 'cloud' ? asset.librarySelection?.connectionId !== placement.scope.connectionId : asset.librarySelection?.connectionId !== undefined)) return invalid()
  const imports: ImportProof[] = []
  let cursor: { updatedAt: string; id: string } | undefined
  for (;;) {
    const page = await d.projects.store.workbench({ type: 'listOperations', input: { kinds: ['library_import', 'library_upload'], limit: 500, ...(cursor ? { cursor } : {}) } })
    for (const operation of page) {
      const value = record(operation.publicResult), intent = record(operation.privateData), target = record(intent.target)
      if (!Array.isArray(value.items) || !['completed', 'partial', 'cancelled'].includes(String(value.state)) || operation.state !== value.state
        || value.id !== operation.id || intent.version !== 1 || !Array.isArray(intent.sources)
        || operation.kind !== (placement.scope.kind === 'cloud' ? 'library_upload' : 'library_import')
        || intent.mode !== (placement.scope.kind === 'cloud' ? 'upload' : 'import') || !same(value.scope, placement.scope)
        || !same(target.scope, placement.scope) || value.folderId !== target.folderId) continue
      const sources = intent.sources.map(item => record(item)), originalSources = sources.map(({ id: _assignedId, ...source }) => source)
      if (operation.fingerprint !== workbenchFingerprint({ target: intent.target, sources: originalSources, mode: intent.mode, ...(intent.connectionFingerprint ? { connectionFingerprint: intent.connectionFingerprint } : {}) })) continue
      for (const raw of value.items) {
        const item = record(raw)
        if (item.state !== 'succeeded' || item.entryId !== entry.id || item.placementId !== placement.id || !integer(item.entryRevision, 1)
          || Number(item.entryRevision) > entry.revision || !identity(item.id) || sources.filter(source => source.id === item.id).length !== 1) continue
        const id = `library-item:${createHash('sha256').update(JSON.stringify([operation.id, item.id])).digest('hex')}`
        const child = await d.projects.store.workbench({ type: 'getOperation', input: { id } })
        const childIntent = record(child?.privateData), childResult = record(child?.publicResult), contentId = childIntent.contentId
        if (!child || child.id !== id || child.kind !== 'library_item' || child.state !== 'completed' || childIntent.version !== 1
          || child.fingerprint !== workbenchFingerprint(childIntent) || !same(childIntent.source, entry.source) || !same(childIntent.target, intent.target)
          || !same(childResult, { entryId: entry.id, placementId: placement.id, entryRevision: item.entryRevision })
          || typeof contentId !== 'string' || !/^[a-f0-9]{64}\.[a-z0-9]{1,12}$/u.test(contentId) || contentId.split('.')[0] !== asset.contentHash
          || asset.id !== `artifact-${workbenchFingerprint({ entryId: entry.id, placementId: placement.id, contentId }).slice(0, 32)}`) continue
        const content = await d.projects.store.workbench({ type: 'getManagedContent', input: { id: contentId } })
        if (!content || content.id !== contentId || content.sha256 !== asset.contentHash || content.sizeBytes !== asset.sizeBytes
          || content.contentKind !== entry.contentKind || content.mimeType !== asset.mimeType
          || (entry.source.kind === 'managed_file' && entry.source.fileId !== contentId)) continue
        imports.push({ operation, batch: value as unknown as LibraryImportBatch, item: item as unknown as LibraryImportItem, child, contentId })
      }
    }
    if (page.length < 500) break
    const last = page.at(-1)!, next = { updatedAt: last.updatedAt, id: last.id }
    if (cursor && same(cursor, next)) return invalid()
    cursor = next
  }
  if (!imports.length || new Set(imports.map(value => value.contentId)).size !== 1) return invalid()
  return { entry, placement, imports, contentId: imports[0]!.contentId }
}

/** Existing media source only: exact Library entry + placement + entry revision,
 * a genuine prepare receipt and terminal native import's successful child. No
 * parallel store, source CREATE, recovery, cloud download or generation occurs. */
export async function readGoalLibrarySource(d: Dependencies, context: GoalReadContext, ref: GoalNativeRef) {
  if (ref.kind !== 'library_entry' || !identity(ref.id) || !identity(ref.parentId) || !integer(ref.revision, 1)) return invalid()
  if (!d.ports.getLibraryPreparedAssetProof) throw new Error('native_goal_port_unavailable:getLibraryPreparedAssetProof')
  const stored = await d.projects.store.workbench({ type: 'getEntry', input: { entryId: ref.id } })
  const placement = stored?.placements.find(item => item.id === ref.parentId && !item.deletedAt)
  if (!stored || stored.entry.revision !== ref.revision || !placement || placement.entryId !== ref.id || !['image', 'video', 'audio'].includes(stored.entry.contentKind)) return invalid()
  const selection: LibraryOriginalSelection = { entryId: ref.id, placementId: ref.parentId, expectedEntryRevision: ref.revision, expectedPlacementRevision: placement.revision }
  const prepareSources = await preparedSources(d, context, selection), savedPrepare = prepareSources[0]!, preparedAsset = record(savedPrepare.receipt.result) as unknown as AssetItem
  const library = await importSources(d, preparedAsset, selection)
  const proof = await d.ports.getLibraryPreparedAssetProof({ entryId: ref.id, placementId: ref.parentId, contentId: library.contentId, assetId: preparedAsset.id, scope: savedPrepare.scope })
  if (proof.asset.id !== preparedAsset.id || !same(proof.asset.librarySelection, preparedAsset.librarySelection)
    || prepareSources.some(saved => !matchesPreparedAssetReceipt(proof.asset, saved.receipt.result))
    || proof.original.id !== proof.asset.id || proof.libraryOriginal.id !== library.contentId
    || proof.original.sha256 !== proof.asset.contentHash || proof.original.sizeBytes !== proof.asset.sizeBytes
    || proof.libraryOriginal.sha256 !== proof.original.sha256 || proof.libraryOriginal.sizeBytes !== proof.original.sizeBytes || !integer(proof.original.sizeBytes, 1)) return invalid()
  const sourceOriginal: GoalOriginal = { id: ref.id, sha256: proof.original.sha256, sizeBytes: proof.original.sizeBytes }
  const observationRefs: readonly GoalNativeRef[] = [{ kind: 'library_entry', id: ref.id, parentId: ref.parentId, revision: ref.revision }]
  return { ...proof, ...library, savedPrepare, prepareSources, sourceRef: observationRefs[0]!, sourceOriginal, observationRefs,
    token: creativeFingerprint({ ref, selection, asset: proof.asset, original: proof.original, libraryOriginal: proof.libraryOriginal,
      prepare: prepareSources.map(saved => [saved.operation.id, saved.operation.revision]), entry: library.entry, placement: library.placement,
      imports: library.imports.map(value => ({ operation: value.operation, item: value.item, child: value.child })) }) }
}

/** Current native reference binding, not a generated output. The exact binding
 * journal and graph command identify its real operation. Editing/moving the
 * native node is allowed while the exact original remains currently bound. */
export async function readGoalLibraryCanvasBindings(d: Dependencies, context: GoalReadContext, target: GoalNativeRef): Promise<GoalAdoptionSnapshot> {
  if (target.kind !== 'canvas_node' || !target.parentId) return invalid()
  if (!d.ports.getNativeRenderTargetState) throw new Error('native_goal_port_unavailable:getNativeRenderTargetState')
  const state = await d.ports.getNativeRenderTargetState({ target, scope: scopeFor(context) }), workflow = state.workflow
  const node = workflow?.nodes.find(item => item.id === target.id)
  if (!workflow || workflow.id !== target.parentId || !node) return invalid()
  const selections: GoalAdoptionSnapshot['selections'][number][] = [], proofs: unknown[] = []
  if (node.type === 'image_asset' || node.type === 'video_asset' || node.type === 'audio_asset') {
    const asset = state.data.assetCache.items.find(item => item.id === node.data.assetId), source = asset?.librarySelection
    if (asset && source) {
      const matching: { operationId: string; revision: number; command: unknown }[] = []
      for (const operation of await d.projects.list('operation', context.projectId)) {
        if (operation.value.tool !== 'canvas_bind_asset') continue
        const saved = journalSource(operation, context), result = record(saved?.receipt.result)
        if (!saved || result.workflowId !== workflow.id || result.nodeId !== node.id || result.assetId !== asset.id || !integer(result.workflowRevision, 1)) continue
        const expected = { workflowId: workflow.id, nodeId: node.id, expectedWorkflowRevision: result.workflowRevision - 1, assetId: asset.id }
        const args: Readonly<Record<string, unknown>> = operation.value.args === undefined ? expected : record(operation.value.args)
        const command = workflow.appliedCanvasCommands?.find(item => item.commandId === operation.id)
        if (Object.keys(args).some(key => !['workflowId', 'nodeId', 'expectedWorkflowRevision', 'assetId', 'expectedExistingAssetId'].includes(key))
          || !same({ workflowId: args.workflowId, nodeId: args.nodeId, expectedWorkflowRevision: args.expectedWorkflowRevision, assetId: args.assetId }, expected)
          || args.expectedExistingAssetId !== undefined && !identity(args.expectedExistingAssetId)
          || operation.value.fingerprint !== toolFingerprint('canvas_bind_asset', args, saved.scope)
          || !same(result, { ok: true, workflowId: workflow.id, workflowRevision: result.workflowRevision, nodeId: node.id, assetId: asset.id })
          || !command || command.graphRevision !== result.workflowRevision || command.changedNodeIds.length !== 1 || command.changedNodeIds[0] !== node.id
          || (command.nodeIdentityAssignments?.length ?? 0) !== 0 || typeof command.payloadFingerprint !== 'string' || !/^[a-f0-9]{64}$/u.test(command.payloadFingerprint)) continue
        if ((await d.projects.session(saved.scope.sessionId)).projectId !== context.projectId) continue
        matching.push({ operationId: operation.id, revision: operation.revision, command })
      }
      // Render adoption has its own native proof. A librarySelection field on
      // that asset alone must not force a missing assistant preparation error.
      if (matching.length) {
        const stored = await d.projects.store.workbench({ type: 'getEntry', input: { entryId: source.entryId } })
        if (!stored) return invalid()
        const original = await readGoalLibrarySource(d, context, { kind: 'library_entry', id: source.entryId, parentId: source.placementId, revision: stored.entry.revision })
        if (original.asset.id !== asset.id || node.type !== (asset.assetType === 'Image' ? 'image_asset' : asset.assetType === 'Video' ? 'video_asset' : 'audio_asset')
          || !hasGoalNativeAssetBinding(node.data, asset) || node.data.namespace !== 'hoodmagic') return invalid()
        for (const match of matching) {
          proofs.push({ sourceToken: original.token, ...match })
          selections.push({ sourceOperationId: original.savedPrepare.operation.id, original: original.sourceOriginal, nativeAdoptionOperationId: match.operationId })
        }
      }
    }
  }
  return { targetRef: target, selections, token: creativeFingerprint({ target, workflow, node, proofs, selections }) }
}
