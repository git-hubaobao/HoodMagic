import { verifiedShotDraft } from '../CanvasShotDelegation'
import type { HarnessWork } from '../runtime/HarnessScheduler'
import sharp from 'sharp'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { AnimationApi } from '../../../shared/animation/contracts'
import type { CreativeObjectRef, CreativeToolReceipt, CreativeToolScope } from '../../../shared/creative/tools'
import { libraryRecord, libraryScopeKey, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { createControlledGenerationArtifactPathResolver } from '../../features/generation/sqlite/ControlledGenerationArtifactPathResolver'
import type { ChatTextService } from '../../workbench/chatText/ChatTextService'
import type { CreativeProjectService } from '../CreativeProjectService'
import { CreativeDeliveryVerifier, type CreativeDeliveryProof } from './CreativeDeliveryVerifier'
import type { LibraryScope } from '../../../shared/workbench/libraryContracts'
import { creativeObjectIdentity, creativeObjectLinks } from '../CreativeObjectIdentity'
import { resolveCreativeCanvasResult } from '../CreativeCanvasResultScope'
import { substantiveCanvasContent, substantiveDirectorContent, substantiveStoryboardText } from './CreativeSubstantiveContent'
import { parseAnimationContent } from '../../../shared/animation/model'
import { readDirectorExportSnapshot } from '../../workbench/director/readDirectorExportSnapshot'
import { resolveAssetOriginal } from '../../assets/AssetOriginalResolver'
import { checkEditAgentPublication } from '../../editProjects/EditAgentDelivery'
import type { EditProjectService } from '../../editProjects/EditProjectService'
import { checkId, photoDir, photoKey, type PhotoRecord } from '../../photo-editor/PhotoFiles'

import { inspectCreativeLocalOriginal as original } from './CreativeLocalOriginal'
import { readCreativeChatImageOriginals } from './CreativeChatImageOriginals'
export { inspectCreativeLocalOriginal } from './CreativeLocalOriginal'

type Original = NonNullable<CreativeDeliveryProof['originals']>[number]
const complete = (ref: CreativeObjectRef, originals?: readonly Original[]): CreativeDeliveryProof => ({ ref, state: 'completed', ...(originals ? { originals } : {}) })
const unavailable = (ref: CreativeObjectRef, reason: string): CreativeDeliveryProof => ({ ref, state: 'unavailable', reason })
const pending = (ref: CreativeObjectRef, state: string): CreativeDeliveryProof => ({ ref, state: ['submission_unknown', 'cancel_unknown', 'unknown', 'interrupted'].includes(state) ? 'outcome_unknown' : state === 'cancelled' ? 'cancelled' : ['failed', 'expired', 'deleted', 'unavailable'].includes(state) ? 'unavailable' : 'accepted', reason: state, ...(['failed','expired'].includes(state)?{terminalFailure:true}:{}) })
const object = (value: unknown): Record<string, unknown> => libraryRecord(value) ? value : {}

/** Production Main readers; existence of a project link alone never proves a delivery. */
export function createProductionCreativeDeliveryVerifier(d: {
  core: MainCoreRuntime; workflows: MainWorkflowRuntime; projects: CreativeProjectService; chatText: ChatTextService; animation: AnimationApi
  photoEditor?: Pick<import('../../photo-editor/PhotoEditorService').PhotoEditorService, 'assertProject' | 'versions'>
  editProjects?: Pick<EditProjectService, 'inspectSaved'|'getOperation'>
}): CreativeDeliveryVerifier {
  // All readers are read-only and may inspect trash. Public verify/collect still
  // require active scope before entering them; deletion is the sole inactive caller.
  const assertTask = async(projectId:string,workspaceItemId:string)=>{await d.projects.requireProject(projectId,false);if(!(await d.projects.list('task',projectId)).some(task=>task.value.phase==='committed'&&task.value.workspaceItemId===workspaceItemId))throw new Error('The native task is outside this project.')}
  const canvasTask = async (ownerId: string) => { const id = await d.projects.canvasWorkspaceItemId(ownerId); if (!id) throw new Error('The native Canvas owner is unavailable.'); return id }
  const linked = async (scope: CreativeToolScope, ref: CreativeObjectRef) => {
    if (!creativeObjectLinks(await d.projects.list('link', scope.projectId), ref).length) throw new WorkbenchInputError('creative_delivery_owner_invalid', 'The object is outside this project.')
  }
  const runOwner = async (scope: CreativeToolScope, run: GenerationRun) => {
    if (run.owner?.kind === 'chat' || run.owner?.kind === 'canvas') await assertTask(scope.projectId, run.owner.workspaceItemId)
    else if (run.owner?.kind === 'storyboard') await linked(scope, { kind: 'storyboard', id: run.owner.bookId })
    else await assertTask(scope.projectId, await canvasTask((await d.workflows.getWorkflowRepository().getWorkflow(run.workflowId)).projectId))
  }
  const artifactOriginal = async (artifact: GenerationArtifact, ratio?: string): Promise<Original & { wrongRatio?: true }> => {
    if (artifact.availability !== 'available') throw new Error('The generation artifact is unavailable.')
    if (artifact.mediaKind === 'text') {
      const text = await d.workflows.getGenerationRuntimeHost().resolveTextArtifact(artifact)
      if (text === undefined || !text.trim()) throw new Error('The text original is missing or empty.')
      const sha256 = createHash('sha256').update(text).digest('hex')
      if (artifact.contentIdentity.replace(/^sha256:/u, '') !== sha256) throw new Error('The text original has a different identity.')
      return { id: artifact.id, sha256, sizeBytes: Buffer.byteLength(text) }
    }
    const path = await createControlledGenerationArtifactPathResolver(d.core.getVideoToolDataDir())(artifact)
    if (!path) throw new Error('The managed generation original is missing or corrupt.')
    const proof = await original(artifact.id, path, { sha256: artifact.contentIdentity })
    if (artifact.mediaKind === 'image' && ratio && /^[1-9]\d*:[1-9]\d*$/u.test(ratio)) {
      const { width, height } = await sharp(path).metadata()
      const [w, h] = ratio.split(':').map(Number)
      // Compare proportions, allowing 1% for provider grid rounding. Pixel tier is advisory.
      if (Math.abs(width * h! - height * w!) > height * w! * 0.01) return { ...proof, wrongRatio: true }
    }
    return proof
  }
  const outputProofs = async (ref: CreativeObjectRef, ids: readonly string[], failedOutputCount: number, readOriginal: (id: string) => Promise<Original>): Promise<CreativeDeliveryProof[]> => {
    const originals: Original[] = [], proofs: CreativeDeliveryProof[] = []
    let missing = 0
    for (const id of ids) {
      try { originals.push(await readOriginal(id)) } catch { missing++ }
    }
    if (originals.length) proofs.push(complete(ref, originals))
    // Missing declared originals remain independent from known failed outputs:
    // retaining one good original must not hide another unavailable original.
    if (missing || !ids.length && !failedOutputCount) proofs.push(unavailable(ref, 'The successful native task has missing or unreadable authoritative originals.'))
    if (failedOutputCount > 0) proofs.push({ ...unavailable(ref, `The native task finished with ${failedOutputCount} failed output(s).`), terminalFailure: true })
    return proofs
  }
  const generation = async (runId: string, source: CreativeToolReceipt, scope: CreativeToolScope): Promise<readonly CreativeDeliveryProof[]> => {
    const host = d.workflows.getGenerationRuntimeHost(), run = await host.queries.requireRun(runId)
    const ref: CreativeObjectRef = { kind: 'generation_run', id: run.id, revision: run.revision }
    await runOwner(scope, run)
    // Reads of somebody else's successful run are never accepted as this work's submission.
    if (run.commandId !== source.operationId) return [unavailable(ref, 'The run was not submitted by the original work operation.')]
    if (/submission_unknown|cancel(?:lation)?_unknown/u.test(run.error?.code??''))return [pending(ref,'unknown')]
    if (run.status !== 'succeeded') return [pending(ref, run.status)]
    const artifacts = await host.queries.getArtifacts(run.id)
    const evidence = run.outputSummary?.parameterEvidence
    const ratio = evidence?.intent.aspectRatio ?? evidence?.frozen.aspectRatio
    let wrongRatio = false
    const proofs = await outputProofs(ref, run.artifactIds, run.outputSummary?.failedOutputCount ?? 0, async id => {
      const artifact = artifacts.find(item => item.id === id && item.runId === run.id && item.workflowId === run.workflowId && item.nodeId === run.nodeId && item.mediaKind === run.mediaKind)
      if (!artifact) throw new Error('The authoritative artifact owner does not match.')
      const { wrongRatio: mismatch, ...proof } = await artifactOriginal(artifact, ratio)
      if (mismatch) wrongRatio = true
      return proof
    })
    if (wrongRatio) proofs.push({ ...unavailable(ref, 'The original image does not match the requested aspect ratio.'), terminalFailure: true })
    if (run.owner?.kind === 'chat' && run.mediaKind === 'text') {
      const records = await d.projects.store.workbench({ type: 'chatTextGenerationRecords', input: { workspaceItemId: run.owner.workspaceItemId } })
      const view = records.find(record => record.runId === run.id)
      if (!view || view.messageId !== run.owner.messageId || view.outputs.length !== run.artifactIds.length || view.outputs.some(output => output.runId !== run.id || !run.artifactIds.includes(output.artifactId) || output.outcome === 'target_deleted')) proofs.push(unavailable(ref, 'Native Chat text has not published its immutable output history.'))
    }
    return proofs
  }
  const imageTask = async (ref: CreativeObjectRef, scope: CreativeToolScope): Promise<readonly CreativeDeliveryProof[]> => {
    if (!ref.parentId || ref.revision !== undefined) return [unavailable(ref, 'The exact Chat image task identity is unavailable.')]
    await assertTask(scope.projectId, ref.parentId)
    const task = (await d.core.getImageTaskCoordinator().list()).find(item => item.id === ref.id)
    if (!task || task.request.origin.kind !== 'chat' || task.request.origin.workspaceItemId !== ref.parentId) return [unavailable(ref, 'The image task belongs to a different Chat.')]
    if (/submission_unknown|cancel(?:lation)?_unknown|interrupted_ambiguous/u.test(task.error?.code??''))return [pending(ref,'unknown')]
    if (task.status !== 'succeeded') return [pending(ref, task.status)]
    const delivery = await readCreativeChatImageOriginals(d.core, task)
    const proofs: CreativeDeliveryProof[] = []
    if (delivery.originals.length) proofs.push(complete(ref, delivery.originals.map(({ proof }) => proof)))
    const failed = task.result?.failedOutputCount ?? 0
    if (delivery.originals.length + failed < delivery.requestedCount) proofs.push(unavailable(ref, 'The successful native task has missing or unreadable authoritative originals.'))
    if (failed > 0) proofs.push({ ...unavailable(ref, `The native task finished with ${failed} failed output(s).`), terminalFailure: true })
    return proofs
  }
  const inspectRef = async (ref: CreativeObjectRef, source: CreativeToolReceipt, scope: CreativeToolScope): Promise<CreativeDeliveryProof> => {
    switch (ref.kind) {
      case 'task': {
        await assertTask(scope.projectId, ref.id)
        const task = (await d.core.readVideoToolData()).workspaceItems.find(item => item.id === ref.id)
        return task ? complete(ref) : unavailable(ref, 'The real child task no longer exists.')
      }
      case 'workflow': case 'canvas_node': {
        const workflowId = ref.kind === 'workflow' ? ref.id : ref.parentId
        if (!workflowId) return unavailable(ref, 'The node has no authoritative workflow owner.')
        await resolveCreativeCanvasResult({ projects: d.projects, repository: d.workflows.getWorkflowRepository() }, { projectId: scope.projectId, kind: ref.kind, id: ref.id, ...(ref.parentId !== undefined ? { parentId: ref.parentId } : {}), ...(ref.revision !== undefined ? { revision: ref.revision } : {}) })
        return complete(ref)
      }
      case 'chat_message': {
        if (!ref.parentId) return unavailable(ref, 'The native message has no Chat owner.')
        await assertTask(scope.projectId, ref.parentId)
        const message = await d.chatText.get({ workspaceItemId: ref.parentId, messageId: ref.id })
        if (!message || message.deletedAt) return unavailable(ref, 'The native Chat message is missing.')
        const versions = await d.chatText.versions({ workspaceItemId: ref.parentId, messageId: ref.id })
        const version = versions.find(item => item.revision === ref.revision)
        if (!version?.text.trim() || object(source.result).id !== ref.id || object(source.result).text !== version.text) return unavailable(ref, 'The delivered native message version is unavailable.')
        return complete(ref, [{ id: `${ref.id}:${version.revision}`, sha256: createHash('sha256').update(version.text).digest('hex'), sizeBytes: Buffer.byteLength(version.text) }])
      }
      case 'storyboard': {
        await linked(scope, ref)
        const view = await d.core.getStoryboardRuntime().api.getStoryboardBook(ref.id)
        return !view.book.deletedAt && (ref.revision === undefined || view.book.revision >= ref.revision) ? complete(ref) : unavailable(ref, 'The formal Storyboard version is unavailable.')
      }
      case 'director_scene': {
        await linked(scope, ref)
        const scene = await d.projects.store.workbench({ type: 'getDirectorScene', input: { sceneId: ref.id } })
        if (!scene) return unavailable(ref, 'The formal Director scene is unavailable.')
        return !scene.deletedAt && (ref.revision === undefined || scene.revision >= ref.revision) ? complete(ref) : unavailable(ref, 'The formal Director scene is unavailable.')
      }
      case 'director_export': {
        const output = (await readDirectorExportSnapshot(d.projects.store, ref.id)).export
        await linked(scope, { kind: 'director_scene', id: output.sceneId })
        if (output.state !== 'completed') return pending(ref, output.state)
        if (!output.contentId || !output.entryId) return unavailable(ref, 'The Director export has no managed original.')
        const resolved = await d.core.getWorkbenchLibraryService().managed.resolve(output.contentId)
        const entry = await d.core.getWorkbenchLibraryService().sources.requireEntry(output.entryId)
        if (entry.entry.source.kind !== 'director_export' || entry.entry.source.exportId !== output.id) return unavailable(ref, 'The Director original is registered to a different export.')
        return complete(ref, [await original(output.contentId, resolved.filePath, { sha256: resolved.content.sha256, sizeBytes: resolved.content.sizeBytes })])
      }
      case 'library_folder': {
        await linked(scope, ref)
        if (source.tool !== 'library_mutate' || object(source.result).folderId !== ref.id) return unavailable(ref, 'The folder was not created by this original tool operation.')
        const library = d.core.getWorkbenchLibraryService()
        const connections = await library.dependencies.listCloudConnections()
        const scopes: LibraryScope[] = [{ kind: 'local' }, ...[...new Set(connections.flatMap(connection => connection.connectionId ? [connection.connectionId] : []))].map(connectionId => ({ kind: 'cloud' as const, connectionId }))]
        for (const folderScope of scopes) {
          const page = await library.dependencies.store.workbench({ type: 'list', input: { scope: folderScope, limit: 1 } })
          const folder = page.folders.find(folder => folder.id === ref.id)
          if (folder) return ref.revision === undefined || folder.revision >= ref.revision ? complete(ref) : unavailable(ref, 'The delivered folder revision is unavailable.')
        }
        return unavailable(ref, 'The created native library folder no longer exists.')
      }
      case 'edit_project': {
        await linked(scope, ref)
        if (!d.editProjects) return unavailable(ref, 'The local editing project service is unavailable.')
        const project = await d.editProjects.inspectSaved(ref.id), result = object(source.result)
        if (project.id !== ref.id || ref.revision !== undefined && project.revision < ref.revision)
          return unavailable(ref, 'The saved sequence revision is unavailable.')
        if (['editing_assemble','editing_adjust'].includes(source.tool)) {
          const receipt = object(result.receipt)
          const saved = typeof receipt.operationId === 'string' && await d.editProjects.getOperation({editProjectId:ref.id, operationId:receipt.operationId})
          if (!saved || saved.resultingRevision !== ref.revision || saved.editProjectId !== result.editProjectId)
            return unavailable(ref, 'The original timeline operation is missing.')
        }
        if (['editing_preview','editing_review','editing_render'].includes(source.tool) &&
            (project.revision !== ref.revision || !await checkEditAgentPublication(d.core.getVideoToolDataDir(), project, scope, source.tool, result)))
          return unavailable(ref, 'The approved edit revision or its registered output changed.')
        return complete(ref)
      }
      case 'photocraft': {
        await linked(scope, ref)
        const row = await d.projects.get<PhotoRecord>('settings',photoKey(checkId(ref.id)))
        const version = ref.revision ? row?.value.versions[ref.revision-1] : row?.value.versions.at(-1)
        // Toolbox documents live in the local store without a file-project ID.
        // The grant above proves access to this exact document. Also require
        // the active editor to recognize both the scope and saved revision.
        if (row && row.projectId === undefined && d.photoEditor && version) {
          d.photoEditor.assertProject(scope.projectId)
          const history = await d.photoEditor.versions(ref.id)
          if (!history.some(item => item.revision === version.revision))
            return unavailable(ref, 'The linked local image revision is unavailable.')
        } else if (row?.projectId !== scope.projectId) {
          return unavailable(ref, 'The layered image belongs to another project.')
        }
        if (!row || row.value.id !== ref.id || !version ||
            ref.revision !== undefined && version.revision !== ref.revision ||
            ![version.png,version.source].every(hash => /^[a-f0-9]{64}$/u.test(hash)))
          return unavailable(ref, 'The original layered version is unavailable.')
        const result = object(source.result)
        if (source.tool === 'photocraft_publish' && (result.id !== ref.id || result.revision !== version.revision || result.sha256 !== version.png))
          return unavailable(ref, 'The PNG belongs to a different document version.')
        const dir = photoDir(d.core.getVideoToolDataDir())
        const files = await Promise.all(([[version.source,'.pcraft'],[version.png,'.png']] as const).map(([hash,ext]) =>
          original(hash + ext, join(dir,hash + ext), { roots:[dir],sha256:hash })))
        return complete(ref,files)
      }
      case 'library_entry': {
        await linked(scope, ref)
        const library = d.core.getWorkbenchLibraryService()
        const stored = await library.sources.requireEntry(ref.id)
        const placement = stored.placements.find(item => item.scope.kind === 'local' && !item.deletedAt && (!ref.parentId || item.id === ref.parentId))
        if (!placement) return unavailable(ref, 'There is no active local original placement.')
        if (['photocraft_publish','editing_preview','editing_render','animation_sound_create'].includes(source.tool)) {
          const result = object(source.result), selected = object(result.selection)
          if (ref.id !== result.entryId || placement.id !== (result.placementId ?? selected.placementId) ||
            placement.revision !== (result.placementRevision ?? selected.expectedPlacementRevision) ||
            stored.entry.revision !== (result.entryRevision ?? selected.expectedEntryRevision) ||
            ref.revision !== stored.entry.revision || stored.entry.source.kind !== 'managed_file' || stored.entry.source.fileId !== result.contentId)
            return unavailable(ref, 'The registered publication or its placement changed.')
          const {content,filePath} = await library.managed.resolve(stored.entry.source.fileId)
          if (content.sha256 !== result.sha256) return unavailable(ref, 'The original hash differs from the publication receipt.')
          return complete(ref, [await original(content.id,filePath,{sha256:content.sha256,sizeBytes:content.sizeBytes})])
        }
        const resolved = await library.sources.resolveLocal(stored.entry)
        return complete(ref, ['text' in resolved ? { id: ref.id, sha256: createHash('sha256').update(resolved.text).digest('hex'), sizeBytes: Buffer.byteLength(resolved.text) } : await original(ref.id, resolved.filePath, { sizeBytes: resolved.sizeBytes })])
      }
      case 'asset': {
        await linked(scope, ref)
        const asset = (await d.core.readVideoToolData()).assetCache.items.find(item => item.id === ref.id)
        if (!asset || asset.status !== 'Active') return unavailable(ref, 'The registered asset is unavailable.')
        const library = d.core.getWorkbenchLibraryService()
        if (asset.librarySelection) {
          // A prepared asset is a view of an existing original placement. The
          // native library deliberately does not create a legacy_asset alias.
          const selection = asset.librarySelection, stored = await library.sources.requireEntry(selection.entryId)
          const placement = stored.placements.find(item => item.id === selection.placementId && !item.deletedAt && item.scope.kind === selection.origin
            && (item.scope.kind !== 'cloud' || item.scope.connectionId === selection.connectionId))
          if (!placement || !asset.contentHash || !/^[a-f0-9]{64}$/u.test(asset.contentHash)) return unavailable(ref, 'The prepared asset no longer has its exact active original placement.')
          if (source.tool === 'library_prepare_asset') {
            const accepted = object(source.result), acceptedSelection = object(accepted.librarySelection)
            const target = source.targets.find(item => item.kind === 'library_entry' && item.id === selection.entryId && item.parentId === selection.placementId)
            if (accepted.id !== asset.id || accepted.contentHash !== asset.contentHash || accepted.sizeBytes !== asset.sizeBytes
              || acceptedSelection.entryId !== selection.entryId || acceptedSelection.placementId !== selection.placementId || acceptedSelection.origin !== selection.origin || acceptedSelection.connectionId !== selection.connectionId
              || !target || target.revision !== stored.entry.revision) return unavailable(ref, 'The prepared asset differs from its original Main receipt or selected version.')
          }
          await library.sources.requireSelection(selection.entryId, selection.placementId, stored.entry.revision, placement.revision)
          const resolved = await resolveAssetOriginal(asset, { managed: library.managed })
          if (!('filePath' in resolved)) return unavailable(ref, 'The prepared media asset has no local file original.')
          return complete(ref, [await original(ref.id, resolved.filePath, { sha256: asset.contentHash, ...(asset.sizeBytes === undefined ? {} : { sizeBytes: asset.sizeBytes }) })])
        }
        const entry = await library.dependencies.store.workbench({ type: 'findSource', input: { source: { kind: 'legacy_asset', assetId: ref.id } } })
        if (!entry) return unavailable(ref, 'The asset has no registered original.')
        const resolved = await library.sources.resolveLocal(entry.entry)
        if (!('filePath' in resolved)) return unavailable(ref, 'The media asset has no local file original.')
        return complete(ref, [await original(ref.id, resolved.filePath, { ...(asset.sizeBytes !== undefined ? { sizeBytes: asset.sizeBytes } : {}), ...(asset.contentHash ? { sha256: asset.contentHash } : {}) })])
      }
      case 'template': {
        await linked(scope, ref)
        const template = await d.core.getWorkbenchTemplateService().getWorkbenchTemplate(ref.id)
        return template ? complete(ref) : unavailable(ref, 'The published template is unavailable.')
      }
      case 'animation': {
        await linked(scope, ref)
        const document = await d.animation.get(ref.id)
        if (document.deletedAt) return unavailable(ref, 'The animation document has been removed.')
        const version = ref.revision === undefined ? document : (await d.animation.versions(ref.id)).find(item => item.revision === ref.revision)
        return version ? complete(ref) : unavailable(ref, 'The immutable animation version is unavailable.')
      }
      case 'video_task': {
        if (!ref.parentId) return unavailable(ref, 'The video has no Chat owner.')
        await assertTask(scope.projectId, ref.parentId)
        const coordinator = d.core.getVideoTaskCoordinator(), task = (await d.core.readVideoToolData()).tasks.find(item => item.id === ref.id)
        if (!task || task.hidden || task.origin?.kind !== 'quick_generate' || task.conversationId !== ref.parentId || task.origin.conversationId !== ref.parentId) return unavailable(ref, 'The video task belongs to a different Chat.')
        if (/submission_unknown|cancel(?:lation)?_unknown/u.test(task.error?.code??''))return pending(ref,'unknown')
        if (task.status !== 'succeeded') return pending(ref, task.status)
        if (task.localSaveStatus === 'pending') return pending(ref, 'local_save_pending')
        if (task.localSaveStatus === 'failed') return unavailable(ref, 'The remote video could not be saved locally.')
        // Read inspection never triggers the legacy automatic recovery list.
        // Resolve the authoritative original through the Main-only coordinator.
        const artifact = await coordinator.resolveMediaArtifact(task.id)
        if (!artifact) return unavailable(ref, 'The successful remote video has no saved local original.')
        return complete(ref, [await original(task.id, artifact.filePath, { roots: [join(d.core.getVideoToolDataDir(), 'generated-results')] })])
      }
      default: return unavailable(ref, 'This object kind has no production delivery reader.')
    }
  }
  const inspectRefs = async (refs: readonly CreativeObjectRef[], source: CreativeToolReceipt, scope: CreativeToolScope): Promise<readonly CreativeDeliveryProof[]> => (await Promise.all(refs.map(ref => ref.kind === 'generation_run' ? generation(ref.id, source, scope) : ref.kind === 'image_task' ? imageTask(ref, scope) : inspectRef(ref, source, scope).then(proof => [proof])))).flat()
  const inspect = async (source: CreativeToolReceipt, scope: CreativeToolScope): Promise<readonly CreativeDeliveryProof[]> => {
    const result = object(source.result)
    try {
      if (source.tool === 'canvas_apply') {
        // Only the committed graph and its changed nodes can attest to this
        // edit. Historical generations require their own submission receipts.
        const graph = object(result.workflow)
        const changed = new Set(Array.isArray(result.changedNodeIds) ? result.changedNodeIds : [])
        if (result.commandId !== source.operationId || !Number.isSafeInteger(result.graphRevision) ||
            graph.revision !== result.graphRevision || typeof graph.id !== 'string' ||
            !source.artifacts.some(ref => ref.kind === 'workflow' && ref.id === graph.id && ref.revision === graph.revision) ||
            source.artifacts.some(ref => ref.kind === 'generation_run' ||
              ref.kind === 'workflow' && (ref.id !== graph.id || ref.revision !== graph.revision) ||
              ref.kind === 'canvas_node' && (ref.parentId !== graph.id || ref.revision !== graph.revision || !changed.has(ref.id)))) {
          return source.artifacts.map(ref => unavailable(ref, 'The Canvas edit receipt does not match its command or changed targets.'))
        }
      }
      if (source.tool === 'library_import' || source.tool === 'library_upload') {
        const library = d.core.getWorkbenchLibraryService()
        // The immutable original batch is keyed by Main's admitted operation, not a model-supplied entry ID.
        const batch = await library.batches.get(source.operationId)
        if (batch.id !== source.operationId || batch.id !== result.id || batch.scope.kind !== (source.tool==='library_upload'?'cloud':'local') || libraryScopeKey(batch.scope)!==libraryScopeKey(result.scope as LibraryScope)) return []
        if(!batch.items.length)return []
        if (!['completed', 'partial', 'cancelled'].includes(batch.state)) return [pending({ kind: 'library_entry', id: batch.id }, batch.state)]
        const proofs: CreativeDeliveryProof[] = []
        for (const item of batch.items) {
          const itemRef: CreativeObjectRef = { kind: 'library_entry', id: item.entryId ?? item.id }
          if (item.state !== 'succeeded') {
            let unknown = /submission_unknown|cancel(?:lation)?_unknown|upload_status_unknown/u.test(item.errorCode ?? '')
            if (source.tool === 'library_upload') {
              try {
                // DurableLibraryBatches retains the native item identity. Its
                // processor uses this exact child journal key before any PUT.
                // A failed batch item can hide a lost upload response behind
                // import_failed; only its original journal can disambiguate it.
                const id = `library-item:${createHash('sha256').update(JSON.stringify([batch.id, item.id])).digest('hex')}`
                const child = await library.dependencies.store.workbench({ type: 'getOperation', input: { id } })
                if (child && child.kind !== 'library_item') throw new Error('The native library child identity is invalid.')
                unknown ||= !!child && ['submitting', 'submission_unknown', 'uploaded'].includes(child.state)
              } catch {
                proofs.push(unavailable(itemRef, 'The original native library item journal is unreadable.'))
                continue
              }
            }
            if (unknown) proofs.push(pending(itemRef, 'unknown'))
            else if (item.state === 'failed') proofs.push(pending(itemRef, 'failed'))
            else if (batch.state === 'cancelled' && ['cancelled', 'not_started'].includes(item.state)) proofs.push(pending(itemRef, 'cancelled'))
            else if (batch.state === 'partial' && ['cancelled', 'not_started'].includes(item.state)) proofs.push({ ...unavailable(itemRef, `The native library batch ended with item ${item.state} (${item.reason ?? 'paused'}); an explicit original-batch action is required.`), terminalFailure: true })
            else proofs.push(unavailable(itemRef, 'The terminal native library batch has an unfinished item receipt.'))
            continue
          }
          if (!item.entryId) { proofs.push(unavailable(itemRef, 'The successful native library item has no original entry receipt.')); continue }
          try {
            const stored = await library.sources.requireEntry(item.entryId), ref: CreativeObjectRef = { kind: 'library_entry', id: stored.entry.id, revision: item.entryRevision ?? stored.entry.revision }
            if (proofs.some(proof => proof.state === 'completed' && proof.ref.id === ref.id)) continue
            if (!stored.placements.some(placement => placement.id === item.placementId && libraryScopeKey(placement.scope) === libraryScopeKey(batch.scope) && !placement.deletedAt)) { proofs.push(unavailable(ref, 'The imported original placement is unavailable.')); continue }
            const resolved = await library.sources.resolveLocal(stored.entry)
            proofs.push(complete(ref, ['text' in resolved ? { id: ref.id, sha256: createHash('sha256').update(resolved.text).digest('hex'), sizeBytes: Buffer.byteLength(resolved.text) } : await original(ref.id, resolved.filePath, { sizeBytes: resolved.sizeBytes })]))
          } catch {
            // One unavailable original must not erase the independently readable
            // originals accepted by the same immutable native batch.
            proofs.push(unavailable(itemRef, 'The imported native library original is missing or unreadable.'))
          }
        }
        return proofs
      }
      if (source.tool === 'storyboard_generate') {
        const target = object(result.target)
        if (typeof target.bookId !== 'string' || typeof target.rowId !== 'string' || typeof target.columnId !== 'string' || typeof target.cellId !== 'string') return []
        const view = await d.core.getStoryboardRuntime().api.getStoryboardGeneration({ commandId: source.operationId, target: target as { bookId: string; rowId: string; columnId: string; cellId: string } })
        if (!view?.runId) return [pending({ kind: 'storyboard', id: target.bookId }, view?.state ?? 'preparing')]
        const proofs = await generation(view.runId, source, scope)
        if (proofs.some(proof => proof.state !== 'completed' || proof.terminalFailure)) return proofs
        try {
          const versions = await d.core.getStoryboardRuntime().api.listStoryboardCellVersions(view.target)
          if (!view.versionIds.length || view.versionIds.some(id => !versions.some(version => version.versionId === id && version.sourceRunId === view.runId))) return [...proofs, unavailable(proofs[0]!.ref, 'The generated originals are not in the formal cell version history.')]
        } catch {
          // A separate history read failure cannot erase originals already
          // verified from the exact accepted generation and managed bytes.
          return [...proofs, unavailable(proofs[0]!.ref, 'The formal cell version history could not be read.')]
        }
        return proofs
      }
      if (source.tool === 'director_render') {
        if (typeof result.id !== 'string') return []
        return [await inspectRef({ kind: 'director_export', id: result.id }, source, scope)]
      }
      if (source.tool === 'animation_render') {
        const animationId = typeof result.animationId === 'string' ? result.animationId : source.artifacts.find(ref => ref.kind === 'animation')?.id
        if (!animationId || typeof result.id !== 'string') return []
        await linked(scope, { kind: 'animation', id: animationId })
        const render = (await d.animation.renders(animationId)).find(item => item.id === result.id)
        const ref: CreativeObjectRef = { kind: 'animation', id: animationId, ...(render ? { revision: render.sourceRevision } : {}) }
        if (!render || render.state !== 'succeeded') return [pending(ref, render?.state ?? 'unavailable')]
        if (!render.contentId || !render.entryId) return [unavailable(ref, 'The successful animation render has no managed registered original.')]
        const resolved = await d.core.getWorkbenchLibraryService().managed.resolve(render.contentId)
        await d.core.getWorkbenchLibraryService().sources.requireEntry(render.entryId)
        return [complete(ref, [await original(render.contentId, resolved.filePath, { sha256: resolved.content.sha256, sizeBytes: resolved.content.sizeBytes })])]
      }
      if (['canvas_generate', 'chat_text_generate', 'chat_audio_generate'].includes(source.tool)) {
        const run = object(result.run), runId = typeof run.id === 'string' ? run.id : typeof result.runId === 'string' ? result.runId : typeof result.id === 'string' ? result.id : undefined
        return runId ? await generation(runId, source, scope) : []
      }
      // Native image/video task IDs are Main-derived from the admitted operation, not model claims.
      if (source.tool === 'chat_image_generate' || source.tool === 'chat_video_generate') {
        const kind = source.tool === 'chat_image_generate' ? 'image_task' : 'video_task'
        const refs = source.artifacts.filter(ref => ref.kind === kind)
        const expected = `creative-${kind === 'image_task' ? 'image' : 'video'}-${createHash('sha256').update(JSON.stringify(source.operationId)).digest('hex').slice(0, 32)}`
        if (!refs.length || refs.some(ref => ref.id !== expected)) return []
        return await inspectRefs(refs, source, scope)
      }
      const refs = source.artifacts.filter((ref, index, all) => all.findIndex(other => creativeObjectIdentity(other) === creativeObjectIdentity(ref) && other.revision === ref.revision) === index)
      return await inspectRefs(refs, source, scope)
    } catch {
      return source.artifacts.length ? source.artifacts.map(ref => unavailable(ref, 'The production object or its verified original could not be read.')) : []
    }
  }
  return new CreativeDeliveryVerifier({ projects: d.projects, inspect, substantive: async (source, scope) => {
    const proofs = await inspect(source, scope)
    if (!proofs.length || proofs.some(proof => proof.state !== 'completed' || proof.terminalFailure)) return false
    if (['canvas_generate', 'chat_text_generate', 'chat_audio_generate', 'chat_image_generate', 'chat_video_generate', 'storyboard_generate', 'director_render', 'animation_render', 'library_import', 'library_upload'].includes(source.tool)) return proofs.some(proof => !!proof.originals?.length)
    if (source.tool === 'canvas_apply' && scope.workItemId) {
      const work = await d.projects.get('work', scope.workItemId)
      const grant = (work?.value as HarnessWork | undefined)?.canvasGrant
      if (grant?.shots) {
        if (work?.projectId !== scope.projectId || grant.sessionId !== scope.sessionId || grant.workItemId !== scope.workItemId ||
            grant.shots.projectId !== scope.projectId || grant.shots.boardId !== grant.boardId) return false
        const result = source.result as import('@hoodmagic/video-core').CanvasCommandResult
        if (result.commandId !== source.operationId || result.workflow.id !== grant.workflowId) return false
        const {workflow,workspaceItemId} = await resolveCreativeCanvasResult({projects:d.projects,repository:d.workflows.getWorkflowRepository()},
          {projectId:scope.projectId, kind:'workflow',id:grant.workflowId})
        if (workspaceItemId !== grant.boardId) return false
        const doc = await d.core.getStoryboardRuntime().documents.get(grant.shots.command.bookId)
        return verifiedShotDraft(grant.shots, workflow, result, doc)
      }
    }
    for (const ref of source.artifacts) {
      if (ref.kind === 'workflow' || ref.kind === 'canvas_node') {
        const { workflow } = await resolveCreativeCanvasResult({ projects: d.projects, repository: d.workflows.getWorkflowRepository() }, { projectId: scope.projectId, kind: ref.kind, id: ref.id, ...(ref.parentId ? { parentId: ref.parentId } : {}) })
        if (substantiveCanvasContent(workflow)) return true
        for (const node of workflow.nodes) {
          if ((node.type !== 'image_asset' && node.type !== 'video_asset' && node.type !== 'audio_asset') || node.data.placeholder) continue
          try {
            const proof = await inspectRef({ kind: 'asset', id: node.data.assetId }, source, scope)
            if (proof.state === 'completed' && proof.originals?.length) return true
          } catch { /* A guessed URL or unrelated asset grants no delivery credit. */ }
        }
      } else if (ref.kind === 'edit_project') {
        const project = await d.editProjects?.inspectSaved(ref.id)
        if (source.tool === 'editing_create' && project && scope.workItemId) {
          // Only an explicit empty-project assignment can finish at CREATE.
          // Read the saved sequence, not the model's description of it.
          const [owner, work] = await Promise.all([
            d.projects.get('operation', `delegate-turn:${scope.workItemId}`),
            d.projects.get('work', scope.workItemId),
          ])
          const name = owner?.value.emptyEditProjectName, result = object(source.result)
          return owner?.projectId === scope.projectId && owner.value.sessionId === scope.sessionId &&
            owner.value.workItemId === scope.workItemId && typeof name === 'string' && !!name.trim() &&
            work?.projectId === scope.projectId && work.value.sessionId === scope.sessionId &&
            work.value.role === 'editing' && !work.value.goalScope && !work.value.parentWorkItemId &&
            !work.value.reviewRequired && !work.value.continuation &&
            result.editProjectId === ref.id && result.revision === ref.revision && result.name === name &&
            project.id === ref.id && project.revision === ref.revision && project.name === name &&
            !project.canvas && project.sequence.tracks.some(track => track.kind === 'video') &&
            project.sequence.tracks.every(track => track.clips.length === 0)
        }
        if (project?.sequence.tracks.some(track => !track.hidden && track.kind === 'video' && track.clips.length > 0) &&
          ['editing_assemble','editing_adjust','editing_preview','editing_review','editing_render'].includes(source.tool)) return true
      } else if (ref.kind === 'photocraft') {
        if (['photocraft_import','photocraft_edit','photocraft_publish'].includes(source.tool)) return true
      } else if (ref.kind === 'chat_message' && ref.parentId) {
        const current = await d.chatText.get({ workspaceItemId: ref.parentId, messageId: ref.id })
        if (current && !current.deletedAt && current.text.trim()) return true
      } else if (ref.kind === 'storyboard') {
        const document = await d.core.getStoryboardRuntime().api.getStoryboardBook(ref.id)
        if (substantiveStoryboardText(document)) return true
        for (const cell of document.cells) {
          if (cell.value.kind !== 'media' && cell.value.kind !== 'motion') continue
          const versions = await d.core.getStoryboardRuntime().api.listStoryboardCellVersions(cell)
          for (const slot of cell.value.slots) {
            const selected = slot.selectedVersionId ? versions.find(version => version.versionId === slot.selectedVersionId && version.cellId === cell.cellId) : undefined
            if (!selected?.mediaSource || selected.mediaSource.availability !== 'available') continue
            const resolved = await d.core.getWorkbenchLibraryService().managed.resolve(selected.mediaSource.contentId)
            await original(selected.mediaSource.contentId, resolved.filePath, { sha256: resolved.content.sha256, sizeBytes: resolved.content.sizeBytes })
            return true
          }
        }
      } else if (ref.kind === 'director_scene') {
        const scene = await d.projects.store.workbench({ type: 'getDirectorScene', input: { sceneId: ref.id } })
        if (!scene) return false
        if (!scene.deletedAt && substantiveDirectorContent(scene.content)) {
          for (const asset of scene.content.assetReferences) {
            const resolved = await d.core.getWorkbenchLibraryService().managed.resolve(asset.contentId)
            await original(asset.contentId, resolved.filePath, { sha256: asset.sha256, sizeBytes: asset.sizeBytes })
          }
          return true
        }
      } else if (ref.kind === 'animation') {
        const document = await d.animation.get(ref.id), content = parseAnimationContent(document.content)
        if (!document.deletedAt && (content.layers.some(layer => layer.visible && layer.transform.opacity > 0 && (layer.kind !== 'text' || !!layer.text.trim())) || content.audio.length > 0) && (await d.animation.compile({ animationId: document.id, expectedRevision: document.revision })).ok) return true
      } else if (ref.kind === 'template') {
        const template = await d.core.getWorkbenchTemplateService().getWorkbenchTemplate(ref.id)
        if (template.template.kind === 'prompt' && template.prompt?.trim()) return true
      } else if (ref.kind === 'library_entry') {
        const library = d.core.getWorkbenchLibraryService(), entry = await library.sources.requireEntry(ref.id), resolved = await library.sources.resolveLocal(entry.entry)
        if ('text' in resolved ? !!resolved.text.trim() : proofs.some(proof => proof.ref.kind === ref.kind && proof.ref.id === ref.id && !!proof.originals?.length)) return true
      } else if (ref.kind !== 'task' && ref.kind !== 'library_folder' && proofs.some(proof => proof.ref.kind === ref.kind && proof.ref.id === ref.id && !!proof.originals?.length)) return true
    }
    return false
  } })
}
