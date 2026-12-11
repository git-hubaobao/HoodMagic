import { sanitizeEditSequenceCommandPatches } from '@hoodmagic/video-core'
import type { EditProjectService } from '../../editProjects/EditProjectService'
import { resolveCreativeCanvasResult } from '../CreativeCanvasResultScope'
import type { NativeLinkedSequenceTarget } from './NativeCanvasSequence'
import { createNativeCanvasNodes, verifyNativeCanvasCreationReceipt } from './NativeCanvasCreation'
import { NativeCanvasMaskEdit } from './NativeCanvasMaskEdit'
import { NativeChatMediaPreparation, rejectKnownChatImagePreparation } from './NativeChatMediaPreparation'
import { NativeChatVideoRecovery } from './NativeChatVideoRecovery'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import { createProductionNativeMediaObservation } from './createProductionNativeMediaObservation'
import { createCanvasPrimaryWorkflow, sanitizeEditSequenceOutputIntent } from '@hoodmagic/video-core'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import type { CanvasGenerationApplicationService } from '../../features/generation/canvas/CanvasGenerationApplicationService'
import type { CanvasAssetAdoptionService } from '../../features/generation/canvas/CanvasAssetAdoptionService'
import type { CreativeProjectService } from '../CreativeProjectService'
import type { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { projectTask } from '../../images/registerImageIpcProjection'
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
import { canvasTextData } from '../../../shared/nativeTools/canvasDefaults'
import type { ChatResultCanvasTransferService } from '../../workbench/canvasTransfer/ChatResultCanvasTransferService'
import { CreativeChatMediaDraftService } from './CreativeChatMediaDraftService'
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

/** Lazy production bindings. Each call enters an existing Main application use case. */
export function createProductionBusinessPorts(d: {
  core: MainCoreRuntime; workflows: MainWorkflowRuntime; projects: CreativeProjectService; chatText: ChatTextService
  canvas?: { application: CanvasGenerationApplicationService; assetAdoption: CanvasAssetAdoptionService }
  importGrantedFiles?: CreativeBusinessPorts['importGrantedFiles']
  deliveryVerifier?: CreativeDeliveryVerifierPort
  getChatResultCanvasTransfer?: () => ChatResultCanvasTransferService
  editProjects?: EditProjectService
  canvasLocalMedia?: Pick<CanvasLocalMediaGateway, 'start' | 'get'> & Partial<Pick<CanvasLocalMediaGateway, 'resume'>>
}): CreativeBusinessPorts {
  const linkedSequencePorts = (() => {
    const editProjects = d.editProjects
    if (!editProjects) return {}
    const target = async (input: NativeLinkedSequenceTarget, authorize: () => Promise<void>, checkGraphRevision = true) => {
      await authorize()
      const { workflow } = await resolveCreativeCanvasResult({ projects: d.projects, repository: d.workflows.getWorkflowRepository() },
        { projectId: input.scope.projectId, kind: 'canvas_node', id: input.nodeId, parentId: input.workflowId })
      if (checkGraphRevision && workflow.revision !== input.expectedGraphRevision)
        throw new KnownToolRejectionError('canvas_history_revision_conflict', 'Read the current Canvas before operating on its timeline.')
      const node = workflow.nodes.find(node => node.id === input.nodeId)
      if (node?.type !== 'edit_sequence' || !node.data.editProjectId)
        throw new KnownToolRejectionError('edit_project_canvas_link_missing', 'Open the timeline in Video Editing to adopt it first, or use the legacy timeline tools.')
      const project = await editProjects.get(node.data.editProjectId)
      if (project.canvas?.workflowId !== workflow.id || project.canvas.workflowOwnerId !== workflow.projectId || project.canvas.nodeId !== node.id)
        throw new KnownToolRejectionError('edit_project_canvas_link_conflict', 'The authoritative edit project does not belong to this Canvas timeline.')
      return project
    }
    const ports: Pick<CreativeBusinessPorts, 'readLinkedEditProject' | 'patchLinkedEditProject' | 'readLinkedEditProjectOperation'> = {
      readLinkedEditProject: (input, authorize) => target(input, authorize),
      patchLinkedEditProject: async (input, authorize) => {
        const project = await target(input, authorize)
        const command = prepareNativeCanvasSequencePatch(input).operations[0]
        if (command?.type !== 'sequence_patch' || command.edits.some(edit => 'outputInsert' in edit || 'outputAdopt' in edit))
          throw new KnownToolRejectionError('edit_project_patch_invalid', 'Linked edit projects do not accept legacy output binding commands.')
        const edits = sanitizeEditSequenceCommandPatches(command.edits)
        if (!edits) throw new KnownToolRejectionError('edit_project_patch_invalid', 'The clip changes are not valid.')
        await authorize()
        try {
          return await editProjects.apply({ editProjectId: project.id, expectedRevision: input.expectedSequenceRevision,
            operationId: input.commandId, type: 'patch', edits })
        } catch (error) {
          const code = error instanceof Error ? error.message.split(':', 1)[0] : undefined
          if (code && /^(?:edit_project_(?:revision_conflict|no_change|operation_identity_conflict)|sequence_(?:patch_invalid|clip_missing|clip_range_invalid|split_invalid|subtitle_track_invalid))$/u.test(code))
            throw new KnownToolRejectionError(code, 'The edit project did not change. Reread the live revision and check the requested edit.')
          throw error
        }
      },
      readLinkedEditProjectOperation: async (input, authorize) => {
        const project = await target(input, authorize, false)
        const original = await d.projects.get('operation', input.originalOperationId)
        const originalScope = original?.value.scope as CreativeToolScope | undefined
        if (original?.projectId !== input.scope.projectId || originalScope?.sessionId !== input.scope.sessionId || original.value.tool !== 'canvas_edit_project_patch') return null
        return await editProjects.getOperation({ editProjectId: project.id, operationId: input.originalOperationId }) ?? null
      },
    }
    return ports
  })()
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
  const mediaDraft = new CreativeChatMediaDraftService(d)
  const chatVideoRecovery = new NativeChatVideoRecovery(d)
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
  const frozenText = async (input: { workspaceItemId: string; messageId: string; expectedMessageRevision: number; operationId: string; scope: CreativeToolScope }) => {
    await requireScope(input.scope); await d.projects.assertTask(input.scope.projectId, input.workspaceItemId)
    const preparation = `${input.operationId}:native-text-adoption`, prior = await d.projects.replay(preparation, input)
    if (prior) return prior.result as { id: string; revision: number; text: string }
    const message = await d.chatText.get({ workspaceItemId: input.workspaceItemId, messageId: input.messageId })
    if (!message || message.deletedAt || message.revision !== input.expectedMessageRevision) throw new WorkbenchInputError('chat_text_source_changed', 'The native Chat text message changed. Read its current revision before adopting it.')
    await d.projects.commit(preparation, input, [], { id: message.id, revision: message.revision, text: message.text })
    return message
  }
  const chat = async (id: unknown) => {
    const workspaceItemId = libraryIdentity(id)
    if (!(await d.core.readVideoToolData()).workspaceItems.some(item => item.id === workspaceItemId && item.kind === 'chat')) throw new WorkbenchInputError('chat_owner_missing', 'The target is not an existing Chat task.')
    return workspaceItemId
  }
  const refuseChatVideoOwner = (): never => {
    throw new KnownToolRejectionError('chat_video_owner_invalid', '该视频不属于指定的真实 Chat。 The video task belongs to a different Chat.', 'not_executed', [{ code: 'chat_video_owner_invalid', category: 'permission', path: '$.taskId', messageZh: '该视频不属于指定的真实 Chat，尚未执行。', messageEn: 'The exact video task is unavailable in this Chat; nothing executed.', effect: 'none', recovery: 'after_reread' }])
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
      if (tool === 'chat_video_recover') return chatVideoRecovery.targets({ ...input, scope } as import('./NativeChatVideoRecovery').NativeChatVideoRecoveryRequest)
      // Reject foreign or fabricated batch identities before opening a write journal.
      if (tool === 'library_import_cancel') { await requireImport(scope, libraryIdentity(input.batchId)); return [] }
      if (tool === 'template_apply' || tool === 'project_canvas_import_inspect') return mergeTargets(input.destination as ProjectImportDestination | undefined, scope)
      if (tool === 'template_save_prepare') return templateTargets(input as unknown as CanvasTemplateSaveRequest, scope)
      if (tool === 'template_save_commit') return (await requireTemplatePreparation(libraryIdentity(input.preparedOperationId), scope)).value.targets
      if (tool === 'generation_cancel' || tool === 'generation_read') return generationOwnerTargets(scope, libraryIdentity(input.runId), tool === 'generation_cancel' ? 'write' : 'read')
      if (tool.startsWith('chat_audio_') && typeof input.runId === 'string') {
        await requireScope(scope)
        const workspaceItemId = await chat(input.workspaceItemId)
        await d.projects.assertTask(scope.projectId, workspaceItemId)
        // The native read verifies the message, run, media kind and execution
        // partition together. Human-created history need not have an Agent link.
        await d.core.getChatAudioService().message({ workspaceItemId, messageId: libraryIdentity(input.messageId), runId: libraryIdentity(input.runId) })
        return [{ kind: 'task', id: workspaceItemId }]
      }
      if (tool === 'director_render_cancel') {
        const exported = (await readDirectorExportSnapshot(d.projects.store, libraryIdentity(input.exportId))).export
        return [{ kind: 'director_scene', id: exported.sceneId }]
      }
      if (['library_folder_impact', 'library_mutate', 'library_text', 'library_upload', 'chat_text_to_library', 'chat_audio_to_library'].includes(tool)) {
        await requireScope(scope)
        return resolveCreativeLibraryTargets(d.core.getWorkbenchLibraryService(), tool, input, scope.operationId)
      }
      if (!['project_publish_canvas', 'project_canvas_import_read'].includes(tool)) return []
      const inspected = await requirePreparation(libraryIdentity(input.preparedOperationId), scope), target = inspected.destination
      return target?.kind === 'current_canvas' ? [{ kind: 'task', id: target.workspaceItemId }, { kind: 'workflow', id: target.workflowId, revision: target.expectedRevision }] : []
    },
    createTask: async input => {
      const result = await d.projects.createTask({ operationId: input.operationId, projectId: input.scope.projectId, sessionId: input.scope.sessionId, kind: input.kind, title: input.title })
      if (input.kind !== 'canvas' || !libraryRecord(result)) return result
      const workspaceItemId = libraryIdentity(result.workspaceItemId)
      const workflow = await d.workflows.getWorkflowRepository().getPrimaryWorkflow(await d.projects.canvasWorkflowOwnerId(workspaceItemId), createCanvasPrimaryWorkflow)
      return { ...result, workflowId: workflow.id, workflowRevision: workflow.revision }
    },
    listTasks: input => d.projects.list('task', input.scope.projectId),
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
      const nodes = createNativeCanvasNodes(catalog, input.nodes)
      const command: CreativeCanvasCommand = { workflowId: input.workflowId, expectedGraphRevision: input.expectedGraphRevision,
        commandId: input.commandId, scope: input.scope, operations: [{ type: 'add_nodes', nodes }] }
      return verifyNativeCanvasCreationReceipt(await history.apply(command), command, nodes)
    },
    ...canvasLocalMediaPorts,
    ...linkedSequencePorts,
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
    applyCanvasCommand: input => history.apply(input),
    proveOriginalCanvasPrepared: input => history.canRetryPrepared(input),
    retryOriginalCanvasPrepared: input => history.retryPrepared(input),
    undoCanvasCommand: (input, authorize) => history.reverse(input, 'undo', authorize),
    redoCanvasCommand: (input, authorize) => history.reverse(input, 'redo', authorize),
    getChatTextDraft: d.chatText.draft, saveChatTextDraft: d.chatText.saveDraft, listChatTextMessages: d.chatText.messages,
    getChatTextMessage: d.chatText.get, writeChatText: d.chatText.write, listChatTextVersions: d.chatText.versions, restoreChatTextVersion: d.chatText.restore,
    getChatTextConfiguration: d.chatText.configuration, submitChatText: d.chatText.submit, listChatTextGenerations: d.chatText.generations,
    getChatTextGeneration: d.chatText.generationView, cancelChatText: d.chatText.cancel, recoverChatText: d.chatText.recover,
    transferChatTextToCanvas: async input => {
      await requireScope(input.scope)
      await d.projects.assertTask(input.scope.projectId, input.workspaceItemId)
      await d.projects.assertTask(input.scope.projectId, input.targetWorkspaceItemId)
      const preparation = `${input.operationId}:native-text-adoption`
      const prior = await d.projects.replay(preparation, input)
      type Prepared = { id: string; revision: number; text: string; command: CreativeCanvasCommand }
      let prepared: Prepared
      const draftId = `chat-text-${workbenchFingerprint(input.operationId).slice(0, 24)}`
      if (prior) {
        prepared = prior.result as Prepared
        if (!prepared.command) throw new Error('Legacy Chat adoption has no frozen Canvas command. Check the original operation; do not create a replacement.')
      } else {
        const target = await d.workflows.getWorkflowRepository().getPrimaryWorkflow(await d.projects.canvasWorkflowOwnerId(input.targetWorkspaceItemId))
        if (target.revision !== input.expectedGraphRevision) throw new KnownToolRejectionError('canvas_history_revision_conflict', '画板已发生变化，尚未执行。 Canvas changed; reread before adopting.')
        const version = await d.chatText.getVersion(input).catch((error: unknown) => {
          if (error instanceof WorkbenchInputError && ['chat_text_source_changed', 'chat_text_message_missing', 'chat_text_version_missing'].includes(error.code)) {
            throw new KnownToolRejectionError(error.code, `Chat 正文或指定版本已变化或不可用，尚未采用。 ${error.message}`, 'not_executed', [{ code: error.code, category: 'conflict', path: '$.expectedMessageRevision', messageZh: '重新读取当前正文并比较指定版本；不要覆盖人工修改。', messageEn: error.message, effect: 'none', recovery: 'after_reread' }])
          }
          throw error
        })
        const position = { x: 80 + (target.nodes.length % 4) * 340, y: 80 + Math.floor(target.nodes.length / 4) * 260 }
        const data = canvasTextData({ modelConfigId: '', providerId: '', model: '' })
        const command: CreativeCanvasCommand = { scope: input.scope, commandId: input.operationId, workflowId: target.id, expectedGraphRevision: input.expectedGraphRevision,
          operations: [{ type: 'add_nodes', nodes: [{ id: draftId, type: 'text_generation', position, data: { ...data, documentText: version.text } }] }] }
        prepared = { id: version.messageId, revision: version.revision, text: version.text, command }
        await d.projects.commit(preparation, input, [], prepared)
      }
      const result = await history.apply(prepared.command)
      const nodeId = result.nodeIdentityAssignments.find(assignment => assignment.draftNodeId === draftId)?.permanentNodeId
      if (result.commandId !== prepared.command.commandId || result.workflow.id !== prepared.command.workflowId
        || result.graphRevision !== prepared.command.expectedGraphRevision + 1 || !nodeId
        || !result.changedNodeIds.includes(nodeId)) {
        throw new Error('Could not verify the adopted Canvas node in the native command receipt. Reconcile the same operation identity.')
      }
      // Native replay can pair the original write receipt with a later graph.
      if (result.workflow.revision === result.graphRevision) {
        const committed = result.workflow.nodes.find(item => item.id === nodeId)
        if (committed?.type !== 'text_generation' || committed.data.documentText !== prepared.text) throw new Error('The committed Canvas text does not match the selected Chat version.')
      }
      const workflow = await d.workflows.getWorkflowRepository().getWorkflow(prepared.command.workflowId)
      const node = workflow.nodes.find(item => item.id === nodeId)
      return { ...result, workflow, targetNodeId: nodeId, targetNodeState: node?.type === 'text_generation' ? 'present' : 'unavailable',
        sourceWorkspaceItemId: input.workspaceItemId, sourceMessageId: prepared.id, sourceMessageRevision: prepared.revision, targetWorkspaceItemId: input.targetWorkspaceItemId }
    },
    saveChatTextToLibrary: async (input, authorize) => {
      const message = await frozenText(input)
      const entry = await d.core.getWorkbenchLibraryService().createText({ operationId: input.operationId, title: input.title, content: message.text, format: 'plain', folderId: input.folderId }, authorize)
      return { entryId: entry.id, entry, sourceWorkspaceItemId: input.workspaceItemId, sourceMessageId: message.id, sourceMessageRevision: message.revision }
    },
    getChatAudioDraft: id => d.core.getChatAudioService().draft(id),
    saveChatAudioDraft: input => d.core.getChatAudioService().saveDraft(input),
    submitChatAudio: input => d.core.getChatAudioService().submit(input),
    listChatAudioMessages: input => d.core.getChatAudioService().messages(input),
    getChatAudioMessage: input => d.core.getChatAudioService().message(input),
    cancelChatAudio: input => d.core.getChatAudioService().cancel(input),
    recoverChatAudio: input => d.core.getChatAudioService().recover(input),
    pinChatAudioArtifact: input => d.core.getChatAudioService().pin(input),
    saveChatAudioArtifactToLibrary: (input, authorize) => authorize
      ? d.core.getWorkbenchLibraryService().withCatalogAuthorization(authorize, () => d.core.getChatAudioOutputService().saveToLibrary(input))
      : d.core.getChatAudioOutputService().saveToLibrary(input),
    readChatMediaDraft: input => mediaDraft.read(input), saveChatMediaDraft: input => mediaDraft.save(input),
    submitChatImage: async (input, authorizePrepared) => {
      const workspaceItemId = await chat(input.workspaceItemId)
      if (!libraryRecord(input.request)) throw new WorkbenchInputError('chat_image_request_invalid', 'An image request is required.')
      const commandId = libraryIdentity(input.commandId), taskId = `creative-image-${workbenchFingerprint(commandId).slice(0, 32)}`
      const coordinator = d.core.getImageTaskCoordinator()
      const prior = (await coordinator.list()).find(task => task.id === taskId)
      if (prior) return { workspaceItemId, task: projectTask(prior), taskId: prior.id, state: prior.status }
      const request = await new NativeChatMediaPreparation(d.core).image(workspaceItemId,input.request)
      await authorizePrepared?.(request)
      const task = await coordinator.create(request, { taskId }).catch(rejectKnownChatImagePreparation)
      return { workspaceItemId, taskId: task.id, task: projectTask(task), state: task.status }
    },
    submitChatVideo: async (input, authorizePrepared) => {
      const workspaceItemId = await chat(input.workspaceItemId)
      if (!libraryRecord(input.request)) throw new WorkbenchInputError('chat_video_request_invalid', 'A video request is required.')
      const commandId = libraryIdentity(input.commandId), taskId = `creative-video-${workbenchFingerprint(commandId).slice(0, 32)}`
      const coordinator = d.core.getVideoTaskCoordinator()
      const prior = (await d.core.readVideoToolData()).tasks.find(task => task.id === taskId)
      if (prior) {
        if(prior.hidden||prior.origin?.kind!=='quick_generate'||prior.conversationId!==workspaceItemId||prior.origin.conversationId!==workspaceItemId)refuseChatVideoOwner()
        return { workspaceItemId, taskId: prior.id, task: prior, state: prior.status }
      }
      const request = await new NativeChatMediaPreparation(d.core).video(workspaceItemId,input.request)
      await authorizePrepared?.(request)
      const task = await coordinator.createTask(request, { kind: 'quick_generate', conversationId: workspaceItemId }, { taskId })
      return { workspaceItemId, taskId: task.id, task, state: task.status }
    },
    getChatImageTask: async input => {
      const workspaceItemId = await chat(input.workspaceItemId), task = (await d.core.getImageTaskCoordinator().list()).find(item => item.id === libraryIdentity(input.taskId))
      if (!task || task.request.origin.kind !== 'chat' || task.request.origin.workspaceItemId !== workspaceItemId) throw new WorkbenchInputError('chat_image_owner_invalid', 'The image task belongs to a different Chat.')
      return { workspaceItemId, taskId: task.id, state: task.status, task: projectTask(task) }
    },
    cancelChatImageTask: async input => {
      const workspaceItemId = await chat(input.workspaceItemId), coordinator = d.core.getImageTaskCoordinator(), task = (await coordinator.list()).find(item => item.id === libraryIdentity(input.taskId))
      if (!task || task.request.origin.kind !== 'chat' || task.request.origin.workspaceItemId !== workspaceItemId) throw new WorkbenchInputError('chat_image_owner_invalid', 'The image task belongs to a different Chat.')
      const next = await coordinator.cancel(task.id)
      return { workspaceItemId, taskId: task.id, state: next?.status ?? task.status, ...(next ? { task: projectTask(next) } : {}) }
    },
    recoverChatVideoTask: (input, authorize) => chatVideoRecovery.recover(input, authorize),
    getChatVideoTask: async input => {
      const workspaceItemId = await chat(input.workspaceItemId), task = (await d.core.readVideoToolData()).tasks.find(item => item.id === libraryIdentity(input.taskId))
      if (!task || task.hidden || task.origin?.kind !== 'quick_generate' || task.conversationId !== workspaceItemId || task.origin.conversationId !== workspaceItemId) return refuseChatVideoOwner()
      return { workspaceItemId, taskId: task.id, state: task.status, task }
    },
    cancelChatVideoTask: async input => {
      const workspaceItemId = await chat(input.workspaceItemId), coordinator = d.core.getVideoTaskCoordinator(), task = (await d.core.readVideoToolData()).tasks.find(item => item.id === libraryIdentity(input.taskId))
      if (!task || task.hidden || task.origin?.kind !== 'quick_generate' || task.conversationId !== workspaceItemId || task.origin.conversationId !== workspaceItemId) return refuseChatVideoOwner()
      const next = await coordinator.cancelTask(task.id)
      return { workspaceItemId, taskId: task.id, state: next?.status ?? task.status, ...(next ? { task: next } : {}) }
    },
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
    ...(d.getChatResultCanvasTransfer ? { transferChatResultToCanvas: async (input: Parameters<NonNullable<CreativeBusinessPorts['transferChatResultToCanvas']>>[0]) => {
      const { scope, ...request } = input
      await requireScope(scope); await d.projects.assertTask(scope.projectId, request.source.workspaceItemId)
      if (request.target.kind === 'existing') await d.projects.assertTask(scope.projectId, request.target.workspaceItemId)
      return d.getChatResultCanvasTransfer!().add(request, { requireExactTargetRevision: true })
    } } : {}),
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
