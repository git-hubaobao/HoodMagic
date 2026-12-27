import type { EditProjectService } from '../../editProjects/EditProjectService'
import { createLinkedEditPorts, linkedCanvasSelection } from './NativeCanvasSequenceLinked'
import { createNativeCanvasNodes, verifyNativeCanvasCreationReceipt } from './NativeCanvasCreation'
import { NativeCanvasMaskEdit } from './NativeCanvasMaskEdit'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import { createProductionNativeMediaObservation } from './createProductionNativeMediaObservation'
import { createCanvasPrimaryWorkflow, sanitizeEditSequenceOutputIntent } from '@hoodmagic/video-core'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import type { CanvasGenerationApplicationService } from '../../features/generation/canvas/CanvasGenerationApplicationService'
import type { CanvasAssetAdoptionService } from '../../features/generation/canvas/CanvasAssetAdoptionService'
import type { CreativeProjectService } from '../CreativeProjectService'
import type { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { libraryIdentity, libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { parseTemplateMetadata } from '../../../shared/workbench/templateValidation'
import { workbenchFingerprint } from '../../workbench/SqliteWorkbenchRecords'
import { DirectorSceneEditingService } from './DirectorSceneEditingService'
import type { CreativeBusinessPorts } from './CreativeBusinessTools'
import type { CreativeObjectRef, CreativeToolScope } from '../../../shared/creative/tools'
import type { CanvasTemplateSaveRequest } from '../../../shared/workbench/templates'
import type { ProjectImportDestination } from '../../../shared/workbench/portableProject'
import type { CreativeDeliveryVerifierPort } from './CreativeDeliveryVerifier'
import { CreativeGenerationCloudPolicy } from './CreativeGenerationCloudPolicy'
import { CreativeCanvasHistoryService, type CreativeCanvasCommand } from './CreativeCanvasHistoryService'
import { resolveCreativeLibraryTargets } from './CreativeLibraryAuthority'
import { readNativeCanvasSelectionProof } from './NativeCanvasSelectionProof'
import { createControlledGenerationArtifactPathResolver } from '../../features/generation/sqlite/ControlledGenerationArtifactPathResolver'
import { inspectCreativeLocalOriginal } from './createProductionCreativeDeliveryVerifier'
import { createProductionNativeGoalProofPorts } from './createProductionNativeGoalProofPorts'
import { readDirectorExportSnapshot } from '../../workbench/director/readDirectorExportSnapshot'
import type { CanvasLocalMediaGateway } from '../../workflows/CanvasLocalMediaGateway'
import { parseCanvasLocalMediaCommand } from '../../workflows/registerCanvasLocalMediaIpc'
import { canvasLocalMediaActor, type NativeCanvasRenderRead } from './NativeCanvasRender'
import { canvasSequenceAdoptTargets, prepareNativeCanvasSequence, prepareNativeCanvasSequencePatch, type NativeCanvasSequencePatchRequest } from './NativeCanvasSequence'

// Resolve primary graph identities from one workspace read. Listing must not
// open or initialize graphs, nor advertise an ambiguous owner as a write target.
export async function listProductionCanvasTasks(projects: CreativeProjectService, projectId: string,
  items: Awaited<ReturnType<MainCoreRuntime['readVideoToolData']>>['workspaceItems']) {
  const owners = new Map<string, string>()
  const seen = new Set<string>(), ambiguous = new Set<string>()
  for (const item of items) {
    if (item.kind !== 'canvas') continue
    if (seen.has(item.workflowOwnerId)) ambiguous.add(item.workflowOwnerId)
    seen.add(item.workflowOwnerId)
    owners.set(item.id, item.workflowOwnerId)
  }
  const tasks = (await projects.list('task', projectId)).filter(task => task.value.taskKind === 'canvas')
  return tasks.map(task => {
    const owner = owners.get(String(task.value.workspaceItemId))
    return task.value.phase === 'committed' && owner && !ambiguous.has(owner)
      ? { ...task, workflowId: createCanvasPrimaryWorkflow(owner).id } : task
  })
}

/** Lazy production bindings. Each call enters an existing Main application use case. */
export function createProductionBusinessPorts(d: {
  core: MainCoreRuntime; workflows: MainWorkflowRuntime; projects: CreativeProjectService; chatText: ChatTextService
  canvas?: { application: CanvasGenerationApplicationService; assetAdoption: CanvasAssetAdoptionService }
  importGrantedFiles?: CreativeBusinessPorts['importGrantedFiles']
  deliveryVerifier?: CreativeDeliveryVerifierPort
  editProjects?: EditProjectService
  canvasLocalMedia?: Pick<CanvasLocalMediaGateway, 'start' | 'get'> & Partial<Pick<CanvasLocalMediaGateway, 'resume'>>
}): CreativeBusinessPorts {
  const { canvasLocalMedia } = d
  const canvasLocalMediaPorts = (() => {
    if (!canvasLocalMedia) return {}
    const start = async (raw: unknown, scope: CreativeToolScope, kind: 'render' | 'recipe', authorize: () => Promise<void>) => {
      try {
        const request = parseCanvasLocalMediaCommand(raw)
        return await canvasLocalMedia.start(request, canvasLocalMediaActor(scope, kind), authorize)
      } catch (error) {
        if (error instanceof Error && (['graph_revision_conflict', 'sequence_revision_conflict', 'local_media_busy', 'local_media_identity_conflict', 'workflow_av_receipt_pending', 'workflow_av_name_invalid', 'workflow_av_named_output_required', 'workflow_av_track_routes_invalid', 'workflow_av_timeline_not_empty', 'sequence_owned_by_edit_project'].includes(error.message) ||
          kind === 'recipe' && error.message === 'local_media_source_invalid')) {
          throw new KnownToolRejectionError(error.message, 'The local media job was not dispatched. Read the current Canvas and any original job receipt before proceeding.')
        }
        throw error
      }
    }
    const read = async ({ workflowId, operationId, scope }: NativeCanvasRenderRead, kind: 'render' | 'recipe', authorize: () => Promise<void>) => {
      const receipt = await canvasLocalMedia.get({ workflowId: libraryIdentity(workflowId), operationId: libraryIdentity(operationId) }, canvasLocalMediaActor(scope, kind), authorize)
      await authorize()
      return receipt ?? null
    }
    return {
      renderCanvasSequence: ({ workflowId, nodeId, expectedGraphRevision, operationId, scope, ...render }, authorize) =>
        start({ workflowId, nodeId, expectedGraphRevision, operationId, action: { kind: 'render_sequence', ...render } }, scope, 'render', authorize),
      runCanvasLocalMediaRecipe: async ({ workflowId, nodeId, expectedGraphRevision, operationId, scope, name, resumeOperationId }, authorize) => {
        if (resumeOperationId !== undefined) {
          if (name !== undefined || !canvasLocalMedia.resume) throw new KnownToolRejectionError('workflow_av_resume_invalid', 'Resume the original named operation without a new name.')
          try {
            return await canvasLocalMedia.resume({ workflowId: libraryIdentity(workflowId), operationId: libraryIdentity(resumeOperationId) },
              canvasLocalMediaActor(scope, 'recipe'), authorize, { nodeId: libraryIdentity(nodeId), expectedGraphRevision })
          } catch (error) {
            if (error instanceof Error && ['local_media_identity_conflict', 'workflow_av_original_operation_unavailable'].includes(error.message))
              throw new KnownToolRejectionError(error.message, 'Use the same actor, output node, and original graph revision; no replacement was dispatched.')
            throw error
          }
        }
        return start({ workflowId, nodeId, expectedGraphRevision, operationId, action: { kind: 'run_recipe', ...(name === undefined ? {} : { name }) } }, scope, 'recipe', authorize)
      },
      readCanvasSequenceRender: (input, authorize) => read(input, 'render', authorize),
      readCanvasLocalMediaRecipe: (input, authorize) => read(input, 'recipe', authorize),
    } satisfies Partial<CreativeBusinessPorts>
  })()
  const cloudPolicy = new CreativeGenerationCloudPolicy(d)
  const history = new CreativeCanvasHistoryService({ projects: d.projects, repository: d.workflows.getWorkflowRepository() })
  const requireScope = async (scope: CreativeToolScope) => {
    if (!scope || (await d.projects.session(scope.sessionId)).projectId !== scope.projectId) throw new WorkbenchInputError('creative_scope_invalid', 'Main must supply the granted project session.')
    await d.projects.requireProject(scope.projectId)
  }
  const canvasSelectionTarget = async ({ workflowId, nodeId, scope }: { workflowId: string; nodeId: string; scope: CreativeToolScope }) => {
    await requireScope(scope)
    const workflow = await d.workflows.getWorkflowRepository().getWorkflow(libraryIdentity(workflowId))
    const workspaceItemId = await d.projects.canvasWorkspaceItemId(workflow.projectId)
    if (!workspaceItemId || !workflow.nodes.some(node => node.id === libraryIdentity(nodeId))) throw new WorkbenchInputError('generation_owner_invalid', 'The selected native Canvas node is unavailable.')
    await d.projects.assertTask(scope.projectId, workspaceItemId)
    return workflow
  }
  const mergeTargets = async (destination: ProjectImportDestination | undefined, scope: CreativeToolScope): Promise<readonly CreativeObjectRef[]> => {
    await requireScope(scope)
    if (destination?.kind !== 'current_canvas') return []
    await d.projects.assertTask(scope.projectId, destination.workspaceItemId)
    const workflow = await d.workflows.getWorkflowRepository().getWorkflow(destination.workflowId)
    if (workflow.projectId !== await d.projects.canvasWorkflowOwnerId(destination.workspaceItemId)) throw new WorkbenchInputError('canvas_preparation_target_invalid', 'The merge target workflow belongs to another Canvas task.')
    return [{ kind: 'task', id: destination.workspaceItemId }, { kind: 'workflow', id: workflow.id, revision: destination.expectedRevision }]
  }
  // Actor identity is derived exclusively from Main's runtime scope, never from
  // model arguments. Operation IDs differ between prepare and commit.
  const authority = (scope: Pick<CreativeToolScope, 'projectId' | 'sessionId' | 'workItemId'>) => ({
    projectId: scope.projectId, sessionId: scope.sessionId, ...(scope.workItemId ? { workItemId: scope.workItemId } : {}),
    actor: { kind: scope.workItemId ? 'work' : 'session', id: scope.workItemId ?? scope.sessionId },
  })
  const sameActor = (original: Record<string, unknown>, scope: CreativeToolScope) => original.projectId === scope.projectId && original.sessionId === scope.sessionId && original.workItemId === scope.workItemId
  type TemplatePreparation = { kind: 'template_save_preparation'; phase: 'admitted' | 'captured'; operationId: string; authority: ReturnType<typeof authority>; request: CanvasTemplateSaveRequest; fingerprint: string; targets: readonly CreativeObjectRef[] }
  const templatePreparationId = (operationId: string) => `template-save-preparation-${workbenchFingerprint(operationId)}`
  const templateTargets = async (request: CanvasTemplateSaveRequest, scope: CreativeToolScope): Promise<readonly CreativeObjectRef[]> => {
    await requireScope(scope); await d.projects.assertTask(scope.projectId, request.workspaceItemId)
    const ownerId = await d.projects.canvasWorkflowOwnerId(request.workspaceItemId)
    const workflow = await d.workflows.getWorkflowRepository().getPrimaryWorkflow(ownerId)
    if (workflow.projectId !== ownerId) throw new WorkbenchInputError('template_preparation_target_invalid', 'The template source no longer matches its Canvas task.')
    return [{ kind: 'task', id: request.workspaceItemId, revision: request.expectedGraphRevision }, { kind: 'workflow', id: workflow.id, revision: request.expectedGraphRevision }, ...(request.templateId ? [{ kind: 'template' as const, id: request.templateId, revision: request.expectedTemplateRevision! }] : [])]
  }
  const requireTemplatePreparation = async (operationId: string, scope: CreativeToolScope) => {
    await requireScope(scope)
    const prior = await d.projects.get<TemplatePreparation>('operation', templatePreparationId(libraryIdentity(operationId))), value = prior?.value
    if (!prior || prior.projectId !== scope.projectId || value?.kind !== 'template_save_preparation' || !['admitted', 'captured'].includes(value.phase)
      || value.operationId !== operationId || !sameActor(value.authority, scope) || workbenchFingerprint(value.authority) !== workbenchFingerprint(authority(scope))
      || value.fingerprint !== workbenchFingerprint(value.request)) throw new WorkbenchInputError('template_preparation_scope_invalid', 'Prepare this template in the current project, session and work actor first.')
    await d.projects.assertTask(scope.projectId, value.request.workspaceItemId)
    const workflow = await d.workflows.getWorkflowRepository().getWorkflow(value.targets.find(ref => ref.kind === 'workflow')!.id)
    if (workflow.projectId !== await d.projects.canvasWorkflowOwnerId(value.request.workspaceItemId)) throw new WorkbenchInputError('template_preparation_target_invalid', 'The frozen template source belongs to another Canvas task.')
    const inspection = await d.core.getWorkbenchTemplateService().getCanvasTemplateSave(operationId)
    if (!inspection || inspection.operationId !== operationId || inspection.state === 'cancelled' || inspection.sourceKind !== 'canvas' || inspection.graphRevision !== value.request.expectedGraphRevision
      || inspection.templateId !== value.request.templateId || inspection.expectedTemplateRevision !== value.request.expectedTemplateRevision) throw new WorkbenchInputError('template_preparation_missing', 'The scoped native template snapshot is unavailable or inconsistent.')
    // A process can stop after native capture persisted but before our captured
    // marker was acknowledged. Reconcile only that existing snapshot, comparing
    // the full normalized native request; never call prepare to recreate it.
    const normalizedRequest: CanvasTemplateSaveRequest = {
      operationId, workspaceItemId: value.request.workspaceItemId, expectedGraphRevision: value.request.expectedGraphRevision,
      metadata: parseTemplateMetadata(value.request.metadata), includeExamples: value.request.includeExamples !== false,
      ...(value.request.templateId === undefined ? {} : { templateId: value.request.templateId, expectedTemplateRevision: value.request.expectedTemplateRevision }),
    }
    const native = await d.projects.store.workbench({ type: 'getOperation', input: { id: operationId } }), data = native?.privateData
    if (!native || native.kind !== 'template_save' || !libraryRecord(data) || data.action !== 'canvas_save'
      || workbenchFingerprint(data.request) !== workbenchFingerprint(normalizedRequest)
      || native.fingerprint !== workbenchFingerprint({ action: 'canvas_save', request: normalizedRequest })
      || workbenchFingerprint(inspection.metadata) !== workbenchFingerprint(normalizedRequest.metadata)
      || inspection.includesExamples !== normalizedRequest.includeExamples) throw new WorkbenchInputError('template_preparation_missing', 'The native template snapshot does not match its admitted frozen request.')
    return prior
  }
  const preparationId = (operationId: string) => `canvas-preparation-${workbenchFingerprint(operationId)}`
  const rememberPreparation = async (operationId: string, scope: CreativeToolScope) => {
    await requireScope(scope)
    const id = preparationId(operationId), prior = await d.projects.get('operation', id)
    if (prior && (prior.projectId !== scope.projectId || prior.value.sessionId !== scope.sessionId || prior.value.workItemId !== scope.workItemId)) throw new WorkbenchInputError('canvas_preparation_scope_invalid', 'This prepared Canvas operation belongs to another project or work context.')
    if (!prior) await d.projects.commit(`${id}:admit`, { operationId, scope }, [{ kind: 'operation', id, projectId: scope.projectId, expectedRevision: 0, value: { kind: 'canvas_preparation_scope', sessionId: scope.sessionId, ...(scope.workItemId ? { workItemId: scope.workItemId } : {}), operationId } }], null)
  }
  const requirePreparation = async (operationId: string, scope: CreativeToolScope) => {
    await requireScope(scope)
    const prior = await d.projects.get('operation', preparationId(operationId))
    if (!prior || prior.projectId !== scope.projectId || prior.value.sessionId !== scope.sessionId || prior.value.workItemId !== scope.workItemId) throw new WorkbenchInputError('canvas_preparation_scope_invalid', 'Inspect or prepare this Canvas operation in the current project work context first.')
    const inspection = await d.core.getWorkbenchProjectRuntime().transfers.get(operationId)
    if (!inspection) throw new WorkbenchInputError('canvas_preparation_missing', 'The inspected Canvas operation is unavailable.')
    if (inspection.destination?.kind === 'current_canvas') {
      const destination = inspection.destination
      await d.projects.assertTask(scope.projectId, destination.workspaceItemId)
      const workflow = await d.workflows.getWorkflowRepository().getWorkflow(destination.workflowId)
      if (workflow.projectId !== await d.projects.canvasWorkflowOwnerId(destination.workspaceItemId)) throw new WorkbenchInputError('canvas_preparation_target_invalid', 'The saved merge target no longer matches its Canvas task.')
    }
    return inspection
  }
  const chat = async (id: unknown) => {
    const workspaceItemId = libraryIdentity(id)
    if (!(await d.core.readVideoToolData()).workspaceItems.some(item => item.id === workspaceItemId && item.kind === 'chat')) throw new WorkbenchInputError('chat_owner_missing', 'The target is not an existing Chat task.')
    return workspaceItemId
  }
  const historicalTask = async (kind: 'image' | 'video', input: { scope: CreativeToolScope; workspaceItemId: string; taskId: string }) => {
    const { scope } = input, workspaceItemId = libraryIdentity(input.workspaceItemId), taskId = libraryIdentity(input.taskId)
    if ((await d.projects.session(scope.sessionId)).projectId !== scope.projectId) throw new WorkbenchInputError('chat_owner_missing', 'The historical session belongs to a different project.')
    await d.projects.assertTask(scope.projectId, workspaceItemId)
    const data = await d.core.readVideoToolData()
    const owners = data.workspaceItems.filter(item => item.id === workspaceItemId)
    const missing = () => new WorkbenchInputError('chat_owner_missing', 'The historical task has no unambiguous original owner.')
    if (owners.length !== 1 || owners[0]?.kind !== 'chat') throw missing()
    // Goal verification needs identity and state only. Never call listTasks(),
    // schedule provider requests or return local files or request snapshots.
    const result = (row: { status: string; error?: { code?: string | undefined } | undefined }) => ({ workspaceItemId, taskId, state: row.status,
      task: { id: taskId, ...(row.error?.code ? { error: { code: row.error.code } } : {}) } })
    if (kind === 'image') {
      const rows = data.imageTasks.filter(task => task.id === taskId), row = rows[0]
      if (rows.length !== 1 || !row || row.request.origin.kind !== 'chat' || row.request.origin.workspaceItemId !== workspaceItemId) throw missing()
      return result(row)
    }
    const rows = data.tasks.filter(task => task.id === taskId), row = rows[0]
    if (rows.length !== 1 || !row || row.conversationId !== workspaceItemId || row.origin?.kind === 'workflow' ||
      (row.origin?.conversationId !== undefined && row.origin.conversationId !== workspaceItemId)) throw missing()
    return result(row)
  }
  const ownedRun = async (scope: CreativeToolScope, runId: string, access: 'read' | 'write') => {
    if (!scope) throw new WorkbenchInputError('generation_scope_missing', 'Main must supply the granted project scope.')
    await d.projects.requireProject(scope.projectId)
    const session = await d.projects.session(scope.sessionId)
    if (session.projectId !== scope.projectId) throw new WorkbenchInputError('generation_scope_invalid', 'The assistant session belongs to another project.')
    const run = await d.workflows.getGenerationRuntimeHost().queries.requireRun(libraryIdentity(runId)), owner = run.owner
    if (owner?.kind === 'chat' || owner?.kind === 'canvas') await d.projects.assertTask(scope.projectId, owner.workspaceItemId)
    else if (owner?.kind === 'storyboard') {
      const links = await d.projects.list('link', scope.projectId)
      if (!links.some(link => link.value.objectId === owner.bookId && ['storyboard', 'storyboard_book'].includes(String(link.value.objectKind)) && (access === 'read' || link.value.access === 'write'))) throw new WorkbenchInputError('generation_owner_invalid', 'The generation belongs to another Storyboard owner.')
    } else {
      const workflow = await d.workflows.getWorkflowRepository().getWorkflow(run.workflowId)
      const workspaceItemId = await d.projects.canvasWorkspaceItemId(workflow.projectId)
      if (!workspaceItemId) throw new WorkbenchInputError('generation_owner_invalid', 'The generation Canvas task is unavailable.')
      await d.projects.assertTask(scope.projectId, workspaceItemId)
    }
    return run
  }
  const generationOwnerTargets = async (scope: CreativeToolScope, runId: string, access: 'read' | 'write'): Promise<readonly CreativeObjectRef[]> => {
    const run = await ownedRun(scope, runId, access), owner = run.owner
    if (owner?.kind === 'chat') return [{ kind: 'task', id: owner.workspaceItemId }]
    if (owner?.kind === 'storyboard') return [{ kind: 'storyboard', id: owner.bookId }]
    const workflow = await d.workflows.getWorkflowRepository().getWorkflow(owner?.kind === 'canvas' ? owner.workflowId : run.workflowId)
    const workspaceItemId = await d.projects.canvasWorkspaceItemId(workflow.projectId)
    if (!workspaceItemId || (owner?.kind === 'canvas' && workspaceItemId !== owner.workspaceItemId)) throw new WorkbenchInputError('generation_owner_invalid', 'The generation Canvas no longer matches its owner.')
    return [{ kind: 'task', id: workspaceItemId }, { kind: 'workflow', id: workflow.id }]
  }
  const admittedImport = async (scope: CreativeToolScope, operationId: string) => {
    const operation = await d.projects.get('operation', operationId)
    if (!operation || operation.projectId !== scope.projectId) return undefined
    const value = operation.value, admittedScope = value.scope, receipt = value.receipt
    if (value.tool !== 'library_import' || value.phase !== 'completed' || !libraryRecord(admittedScope) || !libraryRecord(receipt)) return undefined
    if (admittedScope.projectId !== scope.projectId || receipt.projectId !== scope.projectId || receipt.operationId !== operation.id || receipt.tool !== 'library_import'
      || receipt.sessionId !== admittedScope.sessionId || receipt.workItemId !== admittedScope.workItemId) return undefined
    const accepted = receipt.result
    if (!libraryRecord(accepted) || accepted.id !== operation.id || !libraryRecord(accepted.scope) || accepted.scope.kind !== 'local') return undefined
    return operation
  }
  const requireImport = async (scope: CreativeToolScope, batchId: string) => {
    await requireScope(scope)
    const operation = await admittedImport(scope, batchId), original = operation?.value.scope
    if (!operation || !libraryRecord(original) || !sameActor(original, scope)) throw new WorkbenchInputError('creative_import_scope_invalid', 'The import batch was not admitted by this project, session and work actor.')
  }
  const ports: CreativeBusinessPorts = {
    ...createProductionNativeGoalProofPorts(d),
    authorizeGenerationCloudTransfer: (tool, input, scope) => cloudPolicy.authorize(tool, input, scope),
    authorizeCanvasGenerationTransfer: (input, scope) => cloudPolicy.authorizePrepared(input, scope),
    resolveImportedLibraryEntry: async (scope, entryId, placementId) => {
      await requireScope(scope)
      const library = d.core.getWorkbenchLibraryService()
      for (const operation of await d.projects.list('operation', scope.projectId)) {
        if (!await admittedImport(scope, operation.id) || !libraryRecord(operation.value.scope) || !sameActor(operation.value.scope, scope)) continue
        // The business receipt may predate asynchronous import completion. Only
        // its actual native batch can establish which originals were accepted.
        const batch = await library.batches.get(operation.id)
        if (batch.scope.kind !== 'local') continue
        const imported = batch.items.find(item => item.state === 'succeeded' && item.entryId === entryId && item.placementId && (placementId === undefined || item.placementId === placementId) && Number.isSafeInteger(item.entryRevision))
        if (!imported) continue
        const stored = await library.sources.requireEntry(entryId)
        if (!stored.placements.some(placement => placement.id === imported.placementId && placement.scope.kind === 'local' && !placement.deletedAt)) continue
        return { kind: 'library_entry', id: entryId, revision: stored.entry.revision, ...(placementId === undefined ? {} : { parentId: imported.placementId }) }
      }
      return undefined
    },
    listGrantedImports: async ({ scope }) => {
      await requireScope(scope)
      const library = d.core.getWorkbenchLibraryService(), batches = []
      await library.initialize()
      for (const operation of await d.projects.list('operation', scope.projectId)) if (await admittedImport(scope, operation.id)) batches.push(await library.batches.get(operation.id))
      return batches
    },
    cancelGrantedImport: async ({ scope, batchId }) => { await requireImport(scope, batchId); return d.core.getWorkbenchLibraryService().cancelImport(batchId) },
    resolveBusinessToolTargets: async (tool, input, scope) => {
      if (tool === 'canvas_edit_project_read' || tool === 'canvas_edit_project_patch' || tool === 'canvas_edit_project_operation') {
        await linkedCanvasSelection(d.projects, d.workflows.getWorkflowRepository(), scope, libraryIdentity(input.workflowId), libraryIdentity(input.nodeId))
        return [] // CreativeBusinessTools adds the exact workflow + canvas_node refs.
      }
      if (tool === 'canvas_sequence_patch') {
        const request = { ...input, scope } as NativeCanvasSequencePatchRequest
        const intent = sanitizeEditSequenceOutputIntent(request.edits)?.[0]
        if (intent && 'outputAdopt' in intent) {
          await requireScope(scope)
          const workflow = await d.workflows.getWorkflowRepository().getWorkflow(libraryIdentity(request.workflowId))
          const owner = await d.projects.canvasWorkspaceItemId(workflow.projectId)
          if (!owner || !(await d.projects.list('task', scope.projectId)).some(task =>
            task.value.workspaceItemId === owner && task.value.phase === 'committed' && task.value.taskKind === 'canvas')) {
            throw new KnownToolRejectionError('creative_object_not_granted', 'The timeline is outside the granted project.')
          }
          return canvasSequenceAdoptTargets(request, workflow)
        }
      }
      // Reject foreign or fabricated batch identities before opening a write journal.
      if (tool === 'library_import_cancel') { await requireImport(scope, libraryIdentity(input.batchId)); return [] }
      if (tool === 'template_apply' || tool === 'project_canvas_import_inspect') return mergeTargets(input.destination as ProjectImportDestination | undefined, scope)
      if (tool === 'template_save_prepare') return templateTargets(input as unknown as CanvasTemplateSaveRequest, scope)
      if (tool === 'template_save_commit') return (await requireTemplatePreparation(libraryIdentity(input.preparedOperationId), scope)).value.targets
      if (tool === 'generation_cancel' || tool === 'generation_read') return generationOwnerTargets(scope, libraryIdentity(input.runId), tool === 'generation_cancel' ? 'write' : 'read')
      if (tool === 'director_render_cancel') {
        const exported = (await readDirectorExportSnapshot(d.projects.store, libraryIdentity(input.exportId))).export
        return [{ kind: 'director_scene', id: exported.sceneId }]
      }
      if (['library_folder_impact', 'library_mutate', 'library_text', 'library_upload'].includes(tool)) {
        await requireScope(scope)
        return resolveCreativeLibraryTargets(d.core.getWorkbenchLibraryService(), tool, input, scope.operationId)
      }
      if (!['project_publish_canvas', 'project_canvas_import_read'].includes(tool)) return []
      const inspected = await requirePreparation(libraryIdentity(input.preparedOperationId), scope), target = inspected.destination
      return target?.kind === 'current_canvas' ? [{ kind: 'task', id: target.workspaceItemId }, { kind: 'workflow', id: target.workflowId, revision: target.expectedRevision }] : []
    },
    getChatTextMessage: d.chatText.get,
    listChatTextVersions: d.chatText.versions,
    listChatTextGenerations: async ({ workspaceItemId, scope }) => {
      await chat(workspaceItemId)
      if ((await d.projects.session(scope.sessionId)).projectId !== scope.projectId) throw new WorkbenchInputError('chat_owner_missing', 'The historical session belongs to a different project.')
      await d.projects.assertTask(scope.projectId, workspaceItemId)
      const records = await d.projects.store.workbench({ type: 'chatTextGenerationRecords', input: { workspaceItemId } })
      return Promise.all(records.map(async record => {
        const run = await d.workflows.getGenerationRuntimeHost().queries.requireRun(record.runId)
        if (run.mediaKind !== 'text' || run.owner?.kind !== 'chat' || run.owner.workspaceItemId !== workspaceItemId || run.owner.messageId !== record.messageId)
          throw new WorkbenchInputError('generation_owner_invalid', 'Historical text does not belong to the original message.')
        return { messageId: record.messageId, outputs: record.outputs, run: { id: run.id, commandId: run.commandId } }
      }))
    },
    getChatImageTask: input => historicalTask('image', input),
    getChatVideoTask: input => historicalTask('video', input),
    createTask: async input => {
      if (input.kind !== 'canvas') throw new KnownToolRejectionError('creative_task_kind_invalid', 'Only a Canvas can be created.')
      const result = await d.projects.createTask({ operationId: input.operationId, projectId: input.scope.projectId, sessionId: input.scope.sessionId, kind: input.kind, title: input.title })
      if (!libraryRecord(result)) return result
      const workspaceItemId = libraryIdentity(result.workspaceItemId)
      const workflow = await d.workflows.getWorkflowRepository().getPrimaryWorkflow(await d.projects.canvasWorkflowOwnerId(workspaceItemId), createCanvasPrimaryWorkflow)
      return { ...result, workflowId: workflow.id, workflowRevision: workflow.revision }
    },
    listTasks: async input => listProductionCanvasTasks(d.projects, input.scope.projectId, (await d.core.readVideoToolData()).workspaceItems),
    getWorkflow: id => d.workflows.getWorkflowRepository().getWorkflow(id),
    getCanvasGenerationSelection: async ({ workflowId, nodeId, scope }) => {
      const workflow = await canvasSelectionTarget({ workflowId, nodeId, scope })
      const selection = await d.workflows.getGenerationRuntimeHost().queries.getSelection(workflow.id, nodeId)
      if (selection && (selection.workflowId !== workflow.id || selection.nodeId !== nodeId)) throw new WorkbenchInputError('generation_owner_invalid', 'The native selection belongs to another Canvas node.')
      return selection
    },
    getCanvasGenerationSelectionProof: async request => {
      const workflow = await canvasSelectionTarget(request)
      return readNativeCanvasSelectionProof(d.core.getGenerationStorageRuntime().store, workflow.id, request.nodeId)
    },
    getChatAudioSelectionProof: async request => {
      await requireScope(request.scope)
      const workspaceItemId = libraryIdentity(request.workspaceItemId), messageId = libraryIdentity(request.messageId)
      await d.projects.assertTask(request.scope.projectId, workspaceItemId)
      await chat(workspaceItemId)
      const message = await d.projects.store.workbench({ type: 'chatAudioMessage', input: { workspaceItemId, messageId } })
      if (!message || message.deletedAt || message.workspaceItemId !== workspaceItemId || message.id !== messageId) throw new WorkbenchInputError('generation_owner_invalid', 'The exact native Chat audio message is unavailable.')
      const proof = await readNativeCanvasSelectionProof(d.core.getGenerationStorageRuntime().store, message.executionScopeId, message.id)
      return { message, ...(proof ? { proof } : {}) }
    },
    getCanvasTransferredResultProof: async request => {
      const workflow = await canvasSelectionTarget(request)
      const run = await ownedRun(request.scope, request.runId, 'read'), owner = run.owner
      const invalid = (): never => { throw new WorkbenchInputError('generation_transfer_proof_invalid', 'The exact native transferred result, Canvas owner and managed original are unavailable or changed.') }
      if (run.purpose !== 'result_transfer' || run.status !== 'succeeded' || run.workflowId !== workflow.id || run.nodeId !== request.nodeId
        || owner?.kind !== 'canvas' || owner.workflowId !== workflow.id || owner.nodeId !== request.nodeId
        || owner.workspaceItemId !== await d.projects.canvasWorkspaceItemId(workflow.projectId)
        || !run.artifactIds.includes(request.artifactId) || !run.transferSource) return invalid()
      const claimed = await d.core.getGenerationStorageRuntime().store.transact(workflow.id, async unit => {
        const persisted = await unit.getRun(run.id)
        const claim = persisted ? await unit.getCommandClaim(persisted.commandId) : undefined
        return !!persisted && workbenchFingerprint(persisted) === workbenchFingerprint(run)
          && claim?.commandId === persisted.commandId && claim.runId === persisted.id
          && claim.fingerprint === persisted.commandFingerprint
      })
      if (!claimed) return invalid()
      const matches = (await d.workflows.getGenerationRuntimeHost().queries.getArtifacts(run.id)).filter(artifact => artifact.id === request.artifactId), artifact = matches[0]
      if (matches.length !== 1 || !artifact || artifact.runId !== run.id || artifact.workflowId !== workflow.id || artifact.nodeId !== request.nodeId
        || artifact.mediaKind !== run.mediaKind || artifact.availability !== 'available' || !['image', 'video', 'audio'].includes(artifact.mediaKind)) return invalid()
      const sizeBytes = artifact.metadata.sizeBytes
      if (typeof sizeBytes !== 'number' || !Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) return invalid()
      const path = await createControlledGenerationArtifactPathResolver(d.core.getVideoToolDataDir())(artifact)
      if (!path) return invalid()
      const original = await inspectCreativeLocalOriginal(artifact.id, path, { sha256: artifact.contentIdentity, sizeBytes })
      return { run, artifact, original }
    },
    observeNativeMedia: input=>createProductionNativeMediaObservation(d).observe(input),
    createCanvasNodes: async input => {
      await requireScope(input.scope)
      const catalog = await d.core.getMediaConfigurationV5Service().listRendererGenerationRuntimeCatalog()
      const imagePreferences = input.nodes.some(node => node.kind === 'image')
        ? (await d.core.readVideoToolData()).settings.desktopPreferences : undefined
      const nodes = createNativeCanvasNodes(catalog, input.nodes, imagePreferences)
      const command: CreativeCanvasCommand = { workflowId: input.workflowId, expectedGraphRevision: input.expectedGraphRevision,
        commandId: input.commandId, scope: input.scope, operations: [{ type: 'add_nodes', nodes }] }
      return verifyNativeCanvasCreationReceipt(await history.apply(command), command, nodes)
    },
    ...canvasLocalMediaPorts,
    ...(d.editProjects ? createLinkedEditPorts(d.projects, d.workflows.getWorkflowRepository(), d.editProjects) : {}),
    createCanvasSequence: async (input, authorize) => {
      await requireScope(input.scope)
      const workflow = await canvasSelectionTarget({ ...input, nodeId: input.clips[0]!.nodeId })
      const data = await d.core.readVideoToolData()
      const library = d.core.getWorkbenchLibraryService()
      const command = await prepareNativeCanvasSequence(input, workflow, {
        findAsset: async id => data.assetCache.items.find(asset => asset.id === id),
        managed: library.managed,
      })
      return history.applyPreparedSequence(command, input.scope, authorize)
    },
    patchCanvasSequence: async (input, authorize) => {
      await requireScope(input.scope)
      return history.applyPreparedSequence(prepareNativeCanvasSequencePatch(input), input.scope, authorize)
    },
    prepareCanvasMaskEdit: async input => { await requireScope(input.scope); return new NativeCanvasMaskEdit({core:d.core,workflows:d.workflows,history}).prepare(input) },
    applyCanvasCommand: ({ scope, ...command }, authorizeWorker) => authorizeWorker
      ? history.applyIntent(command, scope, authorizeWorker)
      : history.apply({ ...command, scope }),
    proveOriginalCanvasPrepared: input => history.canRetryPrepared(input),
    retryOriginalCanvasPrepared: input => history.retryPrepared(input),
    undoCanvasCommand: (input, authorize) => history.reverse(input, 'undo', authorize),
    redoCanvasCommand: (input, authorize) => history.reverse(input, 'redo', authorize),
    getGenerationRun: input => ownedRun(input.scope, input.runId, 'read'),
    cancelGenerationRun: async (input, authorize) => { const run = await ownedRun(input.scope, input.runId, 'write'); await authorize(); return d.workflows.getGenerationRuntimeHost().cancel({ type: 'cancel_generation', reason: 'user', commandId: input.commandId, runId: run.id }) },
    listStoryboardBooks: input => d.core.getStoryboardRuntime().api.listStoryboardBooks(input),
    getStoryboardSheetWindow: input => d.core.getStoryboardRuntime().api.getStoryboardSheetWindow(input),
    getStoryboardDraftReferencePreviews: input => d.core.getStoryboardRuntime().api.getStoryboardDraftReferencePreviews(input),
    getStoryboardDocumentReferenceText: input => d.core.getStoryboardRuntime().api.getStoryboardDocumentReferenceText(input),
    previewStoryboardVersionRetry: input => d.core.getStoryboardRuntime().api.previewStoryboardVersionRetry(input),
    retryStoryboardCellVersion: input => d.core.getStoryboardRuntime().api.retryStoryboardCellVersion(input),
    listStoryboardCellGenerations: input => d.core.getStoryboardRuntime().api.listStoryboardCellGenerations(input),
    getStoryboardBook: id => d.core.getStoryboardRuntime().api.getStoryboardBook(id),
    createStoryboardBook: input => d.core.getStoryboardRuntime().api.createStoryboardBook(input),
    applyStoryboardCommand: input => d.core.getStoryboardRuntime().api.applyStoryboardCommand(input),
    undoStoryboardCommand: input => d.core.getStoryboardRuntime().api.undoStoryboardCommand(input),
    redoStoryboardCommand: input => d.core.getStoryboardRuntime().api.redoStoryboardCommand(input),
    previewStoryboardShot: input => d.core.getStoryboardRuntime().api.previewStoryboardShot(input),
    startStoryboardCellGeneration: input => d.core.getStoryboardRuntime().api.startStoryboardCellGeneration(input),
    cancelStoryboardGeneration: input => d.core.getStoryboardRuntime().api.cancelStoryboardGeneration(input),
    createStoryboardOnCanvas: input => d.core.getStoryboardRuntime().api.createStoryboardOnCanvas(input),
    addStoryboardToCanvas: input => d.core.getStoryboardRuntime().api.addStoryboardToCanvas(input),
    attachStoryboardDirectorExport: input => d.core.getStoryboardRuntime().api.attachStoryboardDirectorExport(input),
    exportStoryboardExcel: input => d.core.getStoryboardRuntime().api.exportStoryboardExcel(input),
    previewStoryboardCellGeneration: input => d.core.getStoryboardRuntime().api.previewStoryboardCellGeneration(input),
    attachStoryboardLibrarySelection: input => d.core.getStoryboardRuntime().api.attachStoryboardLibrarySelection(input),
    attachStoryboardDraftLibrarySelection: input => d.core.getStoryboardRuntime().api.attachStoryboardDraftLibrarySelection(input),
    listStoryboardCellVersions: input => d.core.getStoryboardRuntime().api.listStoryboardCellVersions(input),
    getStoryboardGeneration: input => d.core.getStoryboardRuntime().api.getStoryboardGeneration(input),
    recoverStoryboardMaterialization: input => d.core.getStoryboardRuntime().api.recoverStoryboardMaterialization(input),
    detachStoryboardInput: input => d.core.getStoryboardRuntime().api.detachStoryboardInput(input),
    listDirectorScenes: input => d.core.getDirectorRuntime().api.listDirectorScenes(input),
    listDirectorVersions: id => d.core.getDirectorRuntime().api.listDirectorVersions(id),
    restoreDirectorVersion: input => d.core.getDirectorRuntime().api.restoreDirectorVersion(input),
    listDirectorExports: id => d.core.getDirectorRuntime().api.listDirectorExports(id),
    openDirectorExportScene: id => d.core.getDirectorRuntime().api.openDirectorExportScene(id),
    copyDirectorExportScene: input => d.core.getDirectorRuntime().api.copyDirectorExportScene(input),
    addDirectorImagePlane: input => new DirectorSceneEditingService(d.core.getDirectorRuntime().scenes,d.core.getDirectorRuntime().textures).addImagePlane(input),
    getDirectorScene: async id => {
      const scene = await d.projects.store.workbench({ type: 'getDirectorScene', input: { sceneId: libraryIdentity(id) } })
      if (!scene) throw new WorkbenchInputError('director_scene_unavailable', 'The requested scene no longer exists.')
      return scene
    },
    createDirectorScene: input => d.core.getDirectorRuntime().api.createDirectorScene(input),
    saveDirectorScene: input => d.core.getDirectorRuntime().api.saveDirectorScene(input),
    editDirectorScene: input => new DirectorSceneEditingService(d.core.getDirectorRuntime().scenes).apply(input),
    startDirectorExport: input => d.core.getDirectorRuntime().api.startDirectorExport(input),
    getDirectorExport: async id => (await readDirectorExportSnapshot(d.projects.store, id)).export,
    cancelDirectorExport: id => d.core.getDirectorRuntime().api.cancelDirectorExport(id),
    cancelCreativeDirectorExport: async (input, authorize) => { await requireScope(input.scope); await authorize(); return d.core.getDirectorRuntime().api.cancelDirectorExport(input.exportId) },
    attachDirectorExport: input => d.core.getDirectorRuntime().api.attachDirectorExport(input),
    listWorkbenchLibrary: input => d.core.getWorkbenchLibraryService().list(input),
    getWorkbenchFolderImpact: id => d.core.getWorkbenchLibraryService().folderImpact(id),
    mutateWorkbenchLibrary: (input, authorize) => d.core.getWorkbenchLibraryService().mutate(input, authorize),
    prepareWorkbenchLibraryAsset: input => d.core.getWorkbenchLibraryService().prepareAsset(input),
    createWorkbenchText: (input, authorize) => d.core.getWorkbenchLibraryService().createText(input, authorize),
    previewWorkbenchLibrary: (entry, placement) => d.core.getWorkbenchLibraryService().preview(entry, placement),
    exportWorkbenchLibrary: (entry, placement) => d.core.getWorkbenchLibraryService().exportOriginal(entry, placement),
    cancelWorkbenchImport: id => d.core.getWorkbenchLibraryService().cancelImport(id),
    listWorkbenchImports: () => d.core.getWorkbenchLibraryService().imports(),
    uploadWorkbenchLibrary: (input, authorize) => d.core.getWorkbenchLibraryService().upload(input, authorize),
    queryWorkbenchTemplates: input => d.core.getWorkbenchTemplateService().queryWorkbenchTemplates(input),
    getWorkbenchTemplate: (id, version) => d.core.getWorkbenchTemplateService().getWorkbenchTemplate(id, version),
    prepareCanvasTemplate: input => d.core.getWorkbenchTemplateService().prepareCanvasTemplate(input),
    commitCanvasTemplateSave: id => d.core.getWorkbenchTemplateService().commitCanvasTemplateSave(id),
    prepareCreativeTemplateSave: async (input, authorize) => {
      const { scope, ...request } = input
      if (request.operationId !== scope.operationId) throw new WorkbenchInputError('template_preparation_scope_invalid', 'Main must supply the original template operation identity.')
      const targets = await templateTargets(request, scope), id = templatePreparationId(request.operationId), fingerprint = workbenchFingerprint(request)
      let prior = await d.projects.get<TemplatePreparation>('operation', id)
      if (prior && (prior.projectId !== scope.projectId || prior.value.kind !== 'template_save_preparation' || !sameActor(prior.value.authority, scope)
        || workbenchFingerprint(prior.value.authority) !== workbenchFingerprint(authority(scope)))) throw new WorkbenchInputError('template_preparation_scope_invalid', 'This template preparation belongs to another project, session or work actor.')
      if (prior && prior.value.fingerprint !== fingerprint) throw new WorkbenchInputError('operation_conflict', 'This template operation was accepted for different arguments.')
      await authorize()
      if (!prior) {
        const value: TemplatePreparation = { kind: 'template_save_preparation', phase: 'admitted', operationId: request.operationId, authority: authority(scope), request: structuredClone(request), fingerprint, targets }
        await d.projects.commit(`${id}:admit`, value, [{ kind: 'operation', id, projectId: scope.projectId, expectedRevision: 0, value }], null)
      }
      const inspection = await d.core.getWorkbenchTemplateService().prepareCanvasTemplate(request)
      prior = await d.projects.get<TemplatePreparation>('operation', id)
      if (!prior) throw new WorkbenchInputError('template_preparation_missing', 'The durable template preparation disappeared.')
      if (prior.value.phase !== 'captured') await d.projects.commit(`${id}:capture`, { id, fingerprint }, [{ kind: 'operation', id, projectId: scope.projectId, expectedRevision: prior.revision, value: { ...prior.value, phase: 'captured' } }], null)
      return inspection
    },
    commitCreativeTemplateSave: async (input, authorize) => {
      const preparation = await requireTemplatePreparation(input.preparedOperationId, input.scope)
      await authorize()
      if (preparation.value.phase !== 'captured') await d.projects.commit(`${preparation.id}:capture`, { id: preparation.id, fingerprint: preparation.value.fingerprint }, [{ kind: 'operation', id: preparation.id, projectId: input.scope.projectId, expectedRevision: preparation.revision, value: { ...preparation.value, phase: 'captured' } }], null)
      // Native commit reconciles the same prepared operation's immutable version
      // receipt, including lost acknowledgement; no replacement version is made.
      return d.core.getWorkbenchTemplateService().commitCanvasTemplateSave(input.preparedOperationId)
    },
    prepareCanvasTemplateInstance: input => d.core.getWorkbenchTemplateService().prepareCanvasTemplateInstance(input),
    publishCreativeCanvas: async input => {
      const { scope, ...request } = input
      await requirePreparation(request.operationId, scope)
      return d.core.getWorkbenchProjectRuntime().transfers.publish(request)
    },
    readCreativeCanvasImport: input => requirePreparation(input.preparedOperationId, input.scope),
    prepareCreativeCanvasTemplate: async input => {
      const { scope, ...request } = input
      await mergeTargets(request.destination, scope)
      await rememberPreparation(request.operationId, scope)
      return d.core.getWorkbenchTemplateService().prepareCanvasTemplateInstance(request)
    },
    prepareCanvasProjectExport: input => d.core.getWorkbenchProjectRuntime().transfers.prepareExport(input),
    exportCanvasProject: input => d.core.getWorkbenchProjectRuntime().transfers.export(input),
    getCanvasProjectImport: id => d.core.getWorkbenchProjectRuntime().transfers.get(id),
    inspectCreativeCanvas: async input => {
      const { scope, ...request } = input
      await mergeTargets(request.destination, scope)
      await rememberPreparation(request.operationId, scope)
      return d.core.getWorkbenchProjectRuntime().transfers.inspect(request)
    },
    cancelProjectTransfer: id => d.core.getWorkbenchProjectRuntime().transfers.cancel(id),
    listProviderRuntimeCatalog: () => d.core.getMediaConfigurationV5Service().listRendererGenerationRuntimeCatalog(),
    ...(d.importGrantedFiles ? { importGrantedFiles: d.importGrantedFiles } : {}),
    ...(d.deliveryVerifier ? { collectCreativeDelivery: input => d.deliveryVerifier!.collect(input) } : {}),
  }
  if (d.canvas) {
    const canvas = d.canvas
    return { ...ports,
      preflightCanvasNodeGeneration: input => canvas.application.preflight(input),
      startCanvasNodeGeneration: (input, authorize) => canvas.application.start(input, authorize),
      bindAndAdoptCanvasAsset: async (input: Parameters<CanvasAssetAdoptionService['bindAsset']>[0] & { scope: CreativeToolScope }) => {
        const { scope, ...command } = input
        const workflow = await canvasSelectionTarget(input)
        const node = workflow.nodes.find(candidate => candidate.id === command.nodeId)
        const identity = { ok: true as const, nodeId: command.nodeId, assetId: command.assetId }
        if (node?.type === 'image_generation' || node?.type === 'video_generation' || node?.type === 'audio_generation') {
          const result = await canvas.assetAdoption.bindAndAdopt(command)
          return { ...identity, workflowId: result.workflow.id, workflowRevision: result.workflow.revision,
            adoptedCandidate: { runId: result.run.id, artifactId: result.artifact.id, active: result.adoptedCandidateIsActive } }
        }
        const result = await canvas.assetAdoption.bindAsset(command)
        return { ...identity, workflowId: result.workflow.id, workflowRevision: result.workflow.revision }
      },
      detachCanvasAsset: async input => { const result = await canvas.assetAdoption.detach(input); return { ok: true, workflowId: result.workflow.id, workflowRevision: result.workflow.revision, nodeId: input.nodeId, assetId: input.expectedAssetId } },
    }
  }
  return ports
}
