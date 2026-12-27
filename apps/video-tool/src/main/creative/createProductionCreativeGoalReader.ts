import { createHash } from 'node:crypto'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { publicPhoto, type NativePhotoEditor } from './tools/NativePhotoEditor'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeRecord } from '../../shared/creative/contracts'
import type { CreativeToolReceipt, CreativeToolScope } from '../../shared/creative/tools'
import { libraryRecord } from '../../shared/workbench/libraryValidation'
import { parseTemplateMetadata, parseTemplateSlots } from '../../shared/workbench/templateValidation'
import type { CanvasTemplateSaveRequest } from '../../shared/workbench/templates'
import { workbenchFingerprint } from '../workbench/SqliteWorkbenchRecords'
import { templateChildOperationId } from '../workbench/templates/TemplateOperationQueue'
import type { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'
import { readGoalChatCanvasTransfer } from './CreativeGoalChatCanvasTransfer'
import { readGoalNativeRenderAdoptions, readGoalNativeRenderCreation, readGoalNativeRenderSource } from './CreativeGoalNativeRenderProof'
import { readGoalLibraryCanvasBindings, readGoalLibrarySource } from './CreativeGoalLibraryCanvasAdoption'
import { goalObservationRequestedFrameTimes } from './CreativeGoalObservationSampling'
import { createCreativeGoalReader, type CreativeGoalReaderPorts } from './createCreativeGoalReader'
import type { CreativeBusinessPorts } from './tools/CreativeBusinessTools'
import { projectNativeChatCanvasResult } from './tools/NativeChatCanvasResultSchemas'
import type { CreativeDeliveryProof, CreativeDeliveryVerifierPort } from './tools/CreativeDeliveryVerifier'
import type { GoalAdoptionSnapshot, GoalDeliverySnapshot, GoalNativeRef, GoalObservationSnapshot, GoalReadContext } from './CreativeGoalTypes'

export type ProductionCreativeGoalReaderDependencies = Readonly<{
  projects: CreativeProjectService; ports: CreativeBusinessPorts; animation: AnimationApi
  photoEditor?: NativePhotoEditor
  verifier: CreativeDeliveryVerifierPort
  /** Main-only actual original-byte reader. A metadata registry cannot replace
   * this callback; template reads fail closed when it is unavailable. */
  verifyTemplateOriginals?(id: string, version: number): Promise<void>
  authorizeRead(context: GoalReadContext, ref: GoalNativeRef): Promise<void>
  /** Checks the existing saved focus/lease context. It cannot flush a Renderer
   * IME draft or manufacture evidence of a UI save barrier. */
  saveBarrier(context: GoalReadContext, ref: GoalNativeRef, verifyPhotoEdits: (id: string, from: number, to: number) => Promise<boolean>): Promise<void>
}>
const refIdentity = (ref: GoalNativeRef) => JSON.stringify([ref.kind, ref.parentId ?? null, ref.id])
const sameRef = (a: GoalNativeRef, b: GoalNativeRef) => refIdentity(a) === refIdentity(b)
const record = (value: unknown): Record<string, unknown> => libraryRecord(value) ? value : {}
const required = <K extends keyof CreativeBusinessPorts>(ports: CreativeBusinessPorts, key: K): NonNullable<CreativeBusinessPorts[K]> => {
  const port = ports[key]; if (!port) throw new Error(`native_goal_port_unavailable:${key}`)
  return port as NonNullable<CreativeBusinessPorts[K]>
}
const producers = new Set(['canvas_generate', 'chat_text_generate', 'chat_audio_generate', 'chat_image_generate', 'chat_video_generate', 'storyboard_generate', 'director_render', 'animation_render'])
type Source = Readonly<{ operation: CreativeRecord; receipt: CreativeToolReceipt; scope: CreativeToolScope }>

/** Reads existing production Main services and existing durable records. No
 * supplier submit, cloud download, shell, model completion Boolean or separate
 * business persistence is used by this adapter. */
export function createProductionCreativeGoalReader(d: ProductionCreativeGoalReaderDependencies) {
  const source = async (context: GoalReadContext, id: string): Promise<Source> => {
    const operation = await d.projects.get('operation', id), saved = record(operation?.value.receipt), scope = record(operation?.value.scope)
    if (!operation || operation.projectId !== context.projectId || operation.value.phase !== 'completed' || typeof operation.value.tool !== 'string' || saved.operationId !== id || saved.tool !== operation.value.tool || saved.projectId !== context.projectId || scope.projectId !== context.projectId || scope.operationId !== id || saved.sessionId !== scope.sessionId || saved.workItemId !== scope.workItemId || typeof scope.sessionId !== 'string' || !Array.isArray(saved.artifacts)) throw new Error('native_goal_original_operation_unavailable')
    await d.projects.requireProject(context.projectId)
    if ((await d.projects.session(scope.sessionId)).projectId !== context.projectId) throw new Error('native_goal_original_session_changed')
    return { operation, receipt: saved as unknown as CreativeToolReceipt, scope: scope as unknown as CreativeToolScope }
  }
  const renderRef = async (context: GoalReadContext, saved: Source): Promise<GoalNativeRef> => {
    const result = record(saved.receipt.result), animation = saved.receipt.tool === 'animation_render'
    if (!animation && saved.receipt.tool !== 'director_render' || typeof result.id !== 'string') throw new Error('native_goal_render_source_missing')
    const kind = animation ? 'animation_render' as const : 'director_export' as const
    const proof = await required(d.ports, 'getNativeRenderIdentity')({ source: { kind, id: result.id }, scope: { projectId: context.projectId, sessionId: context.sessionId, operationId: `goal-render-identity:${context.rootTurnId}` } })
    // A render's mutable lifecycle revision is not its frozen source version.
    // Old durable receipts may still contain that lifecycle revision; derive
    // the canonical identity from the native record without rewriting them.
    if (proof.sourceRef.kind !== kind || proof.sourceRef.id !== result.id
      || (animation ? result.animationId !== proof.ownerId || result.sourceRevision !== proof.sourceRevision : result.sceneId !== proof.ownerId || result.sceneRevision !== proof.sourceRevision)) throw new Error('native_goal_render_source_identity_changed')
    return { kind, id: result.id, parentId: proof.ownerId, revision: proof.sourceRevision }
  }
  const belongsToRoot = async (context: GoalReadContext, saved: Source, knownOperations?: readonly CreativeRecord[]) => {
    const root = await d.projects.get('operation', context.rootTurnId), goal = record(root?.value.nativeGoal)
    if (!root || root.projectId !== context.projectId || root.value.sessionId !== context.sessionId || goal.rootTurnId !== context.rootTurnId || goal.projectId !== context.projectId || goal.sessionId !== context.sessionId || goal.hash !== context.hash || goal.status !== 'confirmed' || !Number.isSafeInteger(goal.generation) || Number(goal.generation) < 1) return false
    const sameGoal = (value: unknown) => {
      const scope = record(value)
      return scope.rootTurnId === context.rootTurnId && scope.hash === context.hash && scope.generation === goal.generation
    }
    const operations = knownOperations ?? await d.projects.list('operation', context.projectId)
    for (const input of operations) {
      if (!input.value.inputId || !Array.isArray(input.value.toolOperationIds) || !input.value.toolOperationIds.includes(saved.operation.id) || input.value.sessionId !== saved.scope.sessionId || input.value.workItemId !== saved.scope.workItemId) continue
      const frozen = record(input.value.frozenInput)
      if (frozen.nativeGoalTurnId !== context.rootTurnId || frozen.nativeGoalText !== root.value.text) continue
      if (input.value.goalScope !== undefined) {
        // A known old hash/generation must never fall back to a root-only
        // worker mapping or be rebound to the latest human confirmation.
        if (!sameGoal(input.value.goalScope)) continue
        if (typeof input.value.workItemId === 'string') {
          const work = await d.projects.get('work', input.value.workItemId)
          if (work?.projectId !== context.projectId || work.value.sessionId !== saved.scope.sessionId || work.value.reviewRequired === true || !sameGoal(work.value.goalScope)) continue
        }
        return true
      }
      // The first original user input exists before proposing/confirming its
      // goal, so it has no admitted goalScope. This one compatibility lane is
      // confined to generation one and the actual Main-frozen original root.
      // A later generation must come through a newly scoped admission.
      if (input.id === context.rootTurnId && !input.value.workItemId && !input.value.continuationId && goal.generation === 1) return true
    }
    return false
  }
  const originalForRef = async (context: GoalReadContext, ref: GoalNativeRef) => {
    if (ref.kind === 'library_entry') return (await readGoalLibrarySource(d, context, ref)).savedPrepare
    const matches: Source[] = []
    for (const operation of await d.projects.list('operation', context.projectId)) {
      if (!producers.has(String(operation.value.tool))) continue
      try {
        const saved = await source(context, operation.id), result = record(saved.receipt.result)
        if (saved.receipt.artifacts.some(candidate => sameRef(candidate, ref)) || ref.kind === 'animation_render' && saved.receipt.tool === 'animation_render' && result.id === ref.id || ref.kind === 'director_export' && saved.receipt.tool === 'director_render' && result.id === ref.id || ref.kind === 'generation_run' && result.runId === ref.id) matches.push(saved)
      } catch { /* An incomplete or foreign receipt cannot bind a source. */ }
    }
    if (matches.length !== 1) throw new Error('native_goal_original_source_ambiguous_or_missing')
    return matches[0]!
  }
  const terminal = async (saved: Source, ref: GoalNativeRef): Promise<GoalDeliverySnapshot['nativeStates'][number]> => {
    let value: Record<string, unknown>
    if (ref.kind === 'generation_run') value = record(await required(d.ports, 'getGenerationRun')({ runId: ref.id, scope: saved.scope }))
    else if (ref.kind === 'image_task' || ref.kind === 'video_task') {
      if (!ref.parentId) throw new Error('native_goal_chat_owner_missing')
      const view = record(await required(d.ports, ref.kind === 'image_task' ? 'getChatImageTask' : 'getChatVideoTask')({ workspaceItemId: ref.parentId, taskId: ref.id, scope: saved.scope }))
      if (view.taskId !== ref.id || view.workspaceItemId !== ref.parentId) throw new Error('native_goal_task_identity_changed')
      value = { ...record(view.task), status: view.state }
    } else if (ref.kind === 'director_export') value = record(await required(d.ports, 'getDirectorExport')(ref.id))
    else if (ref.kind === 'animation_render') {
      const animationId = record(saved.receipt.result).animationId ?? saved.receipt.artifacts.find(candidate => candidate.kind === 'animation')?.id
      if (typeof animationId !== 'string') throw new Error('native_goal_animation_owner_missing')
      const render = (await d.animation.renders(animationId)).find(candidate => candidate.id === ref.id)
      if (!render) throw new Error('native_goal_animation_render_missing')
      value = { ...render }
    } else throw new Error(`native_goal_terminal_reader_unsupported:${ref.kind}`)
    if (value.id !== ref.id) throw new Error('native_goal_terminal_identity_changed')
    if (ref.kind === 'generation_run' && value.commandId !== saved.operation.id) throw new Error('native_goal_run_original_command_changed')
    const code = String(record(value.error).code ?? ''), status = String(value.status ?? value.state)
    const state = /unknown/u.test(code) || ['unknown', 'submission_unknown', 'cancel_unknown', 'interrupted'].includes(status) ? 'outcome_unknown'
      : ['succeeded', 'completed'].includes(status) ? 'succeeded' : ['failed', 'expired'].includes(status) ? 'failed'
        : status === 'cancelled' ? 'cancelled' : status === 'queued' ? 'queued'
          // A Canvas run may advance while Main binds its accepted receipt.
          : ref.kind === 'generation_run' && ['prepared', 'submitting', 'finalizing'].includes(status) ? 'running'
          : ['running', 'accepted', 'preparing', 'compiling', 'rendering', 'encoding', 'verifying', 'publishing'].includes(status) ? 'running' : undefined
    if (!state) throw new Error('native_goal_terminal_state_unsupported')
    return { ref, state }
  }
  const delivery = async (context: GoalReadContext, binding: Parameters<CreativeGoalReaderPorts['readDelivery']>[1]): Promise<GoalDeliverySnapshot> => {
    if (!binding.sourceOperationId) throw new Error('native_goal_source_operation_missing')
    if (binding.ref.kind === 'library_entry') {
      const native = await readGoalLibrarySource(d, context, binding.ref)
      if (native.savedPrepare.operation.id !== binding.sourceOperationId) throw new Error('native_goal_library_prepare_identity_changed')
      return { sourceOperationId: binding.sourceOperationId, sourceRef: native.sourceRef, nativeStates: [{ ref: native.sourceRef, state: 'succeeded' }], proofs: [{ ref: { ...native.sourceRef, kind: 'library_entry' }, state: 'completed', originals: [native.sourceOriginal] }], token: native.token }
    }
    const saved = await source(context, binding.sourceOperationId)
    if (!producers.has(saved.receipt.tool)) throw new Error('native_goal_source_not_a_producer')
    const nativeState = await terminal(saved, binding.ref)
    const collected = await d.verifier.collect({ sourceOperationId: saved.operation.id, scope: { ...saved.scope, operationId: `goal-read:${context.rootTurnId}:${saved.operation.id}` } })
    const proofs = record(collected.result).proofs
    if (!Array.isArray(proofs)) throw new Error('native_goal_original_proofs_unavailable')
    return { sourceOperationId: saved.operation.id, sourceRef: binding.ref, nativeStates: [nativeState], proofs: proofs as CreativeDeliveryProof[], token: creativeFingerprint({ operation: saved.operation.revision, nativeState, proofs }) }
  }
  const transferred = async (context: GoalReadContext, saved: Source) => {
    const proof = await readGoalChatCanvasTransfer(d, context, saved), originalSource = await originalForRef(context, proof.sourceRef)
    const kind = proof.request.source.kind
    if (kind === 'image_artifact' && originalSource.receipt.tool !== 'chat_image_generate' || kind === 'video_task' && originalSource.receipt.tool !== 'chat_video_generate'
      || kind === 'generation_artifact' && !['chat_image_generate', 'chat_video_generate', 'chat_audio_generate'].includes(originalSource.receipt.tool)) throw new Error('native_goal_chat_canvas_original_producer_changed')
    if (proof.request.source.kind === 'generation_artifact') {
      const request = proof.request.source, run = record(await required(d.ports, 'getGenerationRun')({ runId: request.runId, scope: originalSource.scope })), owner = record(run.owner)
      if (run.id !== request.runId || owner.kind !== 'chat' || owner.workspaceItemId !== request.workspaceItemId || run.nodeId !== owner.messageId
        || request.messageId !== undefined && owner.messageId !== request.messageId || !Array.isArray(run.artifactIds) || !run.artifactIds.includes(request.artifactId) || run.mediaKind !== proof.run.mediaKind) throw new Error('native_goal_chat_canvas_original_owner_changed')
    }
    const originalDelivery = await delivery(context, { ref: proof.sourceRef, sourceOperationId: originalSource.operation.id })
    const originals = originalDelivery.proofs.filter(item => item.state === 'completed').flatMap(item => item.originals ?? [])
    if (!originalDelivery.nativeStates.length || originalDelivery.nativeStates.some(item => item.state !== 'succeeded')
      || originals.filter(original => creativeFingerprint(original) === creativeFingerprint(proof.sourceOriginal)).length !== 1) throw new Error('native_goal_chat_canvas_original_bytes_unavailable')
    return { ...proof, originalSource, originalDelivery }
  }
  // A focused input freezes the pre-edit revision. A later revision is proof
  // only if every intervening step is the same goal's completed native write.
  const verifyPhotoEdits = async (context: GoalReadContext, id: string, from: number, to: number) => {
    if (from >= to) return false
    const proven = new Set<number>()
    const operations = await d.projects.list('operation', context.projectId)
    for (const operation of operations) {
      if (operation.value.phase !== 'completed' || !['photocraft_edit', 'photocraft_import'].includes(String(operation.value.tool))) continue
      const { id: artifactId, revision } = record(record(operation.value.receipt).result)
      if (artifactId !== id || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision <= from || revision > to) continue
      const saved = await source(context, operation.id)
      const matches = (ref: GoalNativeRef, expected: number) => ref.kind === 'photocraft' && ref.id === id && ref.revision === expected
      if (saved.receipt.targets.some(target => matches(target, revision - 1)) &&
        saved.receipt.artifacts.some(target => matches(target, revision)) && await belongsToRoot(context, saved, operations)) proven.add(revision)
    }
    return proven.size === to - from
  }
  const ports: CreativeGoalReaderPorts = {
    authorizeRead: d.authorizeRead, saveBarrier: (context, ref) => d.saveBarrier(context, ref, (id, from, to) => verifyPhotoEdits(context, id, from, to)),
    workflow: id => required(d.ports, 'getWorkflow')(id),
    storyboard: id => required(d.ports, 'getStoryboardBook')(id),
    director: id => required(d.ports, 'getDirectorScene')(id),
    animation: id => d.animation.get(id),
    photocraft: async (context, id) => {
      if (!d.photoEditor) throw new Error('native_photocraft_unavailable')
      d.photoEditor.assertProject(context.projectId)
      const value = publicPhoto(await d.photoEditor.get(id))
      const latest = (await d.photoEditor.versions(id))[0]
      if (!latest || latest.revision !== value.revision || await d.photoEditor.checkout(id)) throw new Error('native_photocraft_changed')
      return { value, action: latest.action }
    },
    text: async (context, ref) => {
      if (!ref.parentId) throw new Error('native_goal_text_parent_required')
      if (ref.kind === 'chat_message') {
        const message = await required(d.ports, 'getChatTextMessage')({ workspaceItemId: ref.parentId, messageId: ref.id })
        if (!message || message.deletedAt || message.workspaceItemId !== ref.parentId || message.id !== ref.id) throw new Error('native_goal_chat_text_missing')
        return { ref, revision: message.revision, text: message.text }
      }
      if (ref.kind === 'library_entry') {
        const stored = await d.projects.store.workbench({ type: 'getEntry', input: { entryId: ref.id } })
        if (!stored?.placements.some(placement => placement.id === ref.parentId && !placement.deletedAt && placement.scope.kind === 'local')) throw new Error('native_goal_local_library_text_required')
        const preview = await required(d.ports, 'getNativeLibraryTextContent')({ entryId: ref.id, placementId: ref.parentId, expectedRevision: stored.entry.revision, scope: { projectId: context.projectId, sessionId: context.sessionId, operationId: `goal-library-text:${context.rootTurnId}` } })
        if (preview.entry.id !== ref.id || preview.entry.revision !== stored.entry.revision) throw new Error('native_goal_library_text_unreadable')
        return { ref, revision: preview.entry.revision, text: preview.text }
      }
      throw new Error('native_goal_text_kind_unsupported')
    },
    template: async (_context, ref) => {
      const stored = await d.projects.store.workbench({ type: 'templateGet', input: { id: ref.id } })
      if (!stored || stored.template.deletedAt || stored.template.kind !== 'canvas') throw new Error('native_goal_template_missing')
      const version = await d.projects.store.workbench({ type: 'templateVersion', input: { id: ref.id, version: stored.template.version } })
      if (!version) throw new Error('native_goal_template_version_missing')
      if (!d.verifyTemplateOriginals) throw new Error('native_goal_template_original_verifier_unavailable')
      await d.verifyTemplateOriginals(ref.id, version.summary.version)
      const canvas = version.bundle.canvas
      return { ref, revision: stored.template.revision, workflow: { ...createPrimaryWorkflow(`template:${ref.id}:${version.summary.version}`, version.summary.createdAt), name: canvas.name, viewport: structuredClone(canvas.viewport), nodes: structuredClone([...canvas.nodes]), edges: structuredClone([...canvas.edges]), groups: structuredClone([...canvas.groups]), revision: version.summary.version } }
    },
    resolveMediaIdentity: async (context, ref) => {
      if (ref.kind === 'library_entry') {
        const entry = await d.projects.store.workbench({ type: 'getEntry', input: { entryId: ref.id } })
        if (entry?.entry.contentKind === 'text') return undefined
        return (await readGoalLibrarySource(d, context, ref)).sourceRef
      }
      if (ref.kind !== 'chat_message' || !ref.parentId) return undefined
      const text = await required(d.ports, 'getChatTextMessage')({ workspaceItemId: ref.parentId, messageId: ref.id })
      if (text) return undefined
      const { message } = await required(d.ports, 'getChatAudioSelectionProof')({ workspaceItemId: ref.parentId, messageId: ref.id, scope: { projectId: context.projectId, sessionId: context.sessionId, operationId: `goal-chat-audio-identity:${context.rootTurnId}` } })
      return { ...ref, revision: message.revision }
    },
    resolveSourceOperation: async (context, ref) => {
      if (ref.kind === 'library_entry') {
        const entry = await d.projects.store.workbench({ type: 'getEntry', input: { entryId: ref.id } })
        return entry?.entry.contentKind === 'text' ? undefined : (await readGoalLibrarySource(d, context, ref)).savedPrepare.operation.id
      }
      return ['generation_run', 'image_task', 'video_task', 'director_export', 'animation_render'].includes(ref.kind) ? (await originalForRef(context, ref)).operation.id : undefined
    },
    created: async (context, sourceOperationId) => {
      const saved = await source(context, sourceOperationId)
      if (!await belongsToRoot(context, saved)) throw new Error('native_goal_same_root_create_required')
      const refs: GoalNativeRef[] = [], result = record(saved.receipt.result)
      if (['canvas_create_nodes', 'canvas_sequence_create', 'canvas_apply', 'canvas_prepare_mask_edit'].includes(saved.receipt.tool)) {
        const workflowId = saved.receipt.artifacts.find(candidate => candidate.kind === 'workflow')?.id ?? saved.receipt.targets.find(candidate => candidate.kind === 'workflow')?.id
        if (!workflowId) throw new Error('native_goal_create_workflow_missing')
        const workflow = await required(d.ports, 'getWorkflow')(workflowId), command = workflow.appliedCanvasCommands?.find(command => command.commandId === sourceOperationId)
        if (!command?.nodeIdentityAssignments?.length) throw new Error('native_goal_native_node_assignment_missing')
        if (new Set(command.nodeIdentityAssignments.map(assignment => assignment.permanentNodeId)).size !== command.nodeIdentityAssignments.length || command.nodeIdentityAssignments.some(assignment => !workflow.nodes.some(node => node.id === assignment.permanentNodeId))) throw new Error('native_goal_native_node_assignment_changed')
        for (const assignment of command.nodeIdentityAssignments) refs.push({ kind: 'canvas_node', id: assignment.permanentNodeId, parentId: workflow.id, revision: command.graphRevision })
      } else if (saved.receipt.tool === 'chat_result_to_canvas') {
        // A transfer adds one native node, but is not itself a generation.
        // Both CREATE and the source-to-target byte mapping come from the
        // actual protected native outbox, permanent assignment and V1 claim.
        refs.push((await transferred(context, saved)).createdRef)
      } else if (['animation_adopt', 'director_attach'].includes(saved.receipt.tool)) {
        refs.push(...await readGoalNativeRenderCreation(d, context, saved))
      } else if (saved.receipt.tool === 'chat_text_write') {
        const ref = saved.receipt.artifacts.find(candidate => candidate.kind === 'chat_message')
        if (!ref?.parentId) throw new Error('native_goal_created_message_missing')
        const message = await required(d.ports, 'getChatTextMessage')({ workspaceItemId: ref.parentId, messageId: ref.id })
        if (!message || message.deletedAt || message.provenance?.operationId !== sourceOperationId) throw new Error('native_goal_created_message_provenance_missing')
        const versions = await required(d.ports, 'listChatTextVersions')({ workspaceItemId: ref.parentId, messageId: ref.id })
        if (!versions.some(version => version.revision === 1 && version.text === result.text) || result.revision !== 1) throw new Error('native_goal_modify_cannot_bind_created_slot')
        refs.push(ref)
      } else if (saved.receipt.tool === 'project_create_task') {
        const tasks = await d.projects.list('task', context.projectId)
        for (const task of tasks) if (task.value.phase === 'committed' && task.value.operationId === sourceOperationId && typeof task.value.workspaceItemId === 'string') {
          refs.push({ kind: 'task', id: task.value.workspaceItemId })
          if (task.value.taskKind === 'canvas' && typeof result.workflowId === 'string') {
            const workflow = await required(d.ports, 'getWorkflow')(result.workflowId)
            if (workflow.id !== result.workflowId || workflow.projectId !== await d.projects.canvasWorkflowOwnerId(task.value.workspaceItemId)) throw new Error('native_goal_created_workflow_owner_changed')
            refs.push({ kind: 'workflow', id: workflow.id, revision: workflow.revision })
          }
        }
      } else if (saved.receipt.tool === 'library_text') {
        const nativeId = `library-text:${createHash('sha256').update(sourceOperationId).digest('hex')}`, native = await d.projects.store.workbench({ type: 'getOperation', input: { id: nativeId } }), entryId = record(native?.publicResult).entryId
        if (native?.kind !== 'library_text' || native.state !== 'completed' || entryId !== result.id || typeof entryId !== 'string') throw new Error('native_goal_created_library_original_receipt_missing')
        const stored = await d.projects.store.workbench({ type: 'getEntry', input: { entryId } }), placement = stored?.placements.find(placement => !placement.deletedAt && placement.scope.kind === 'local')
        if (!stored || stored.entry.contentKind !== 'text' || !placement) throw new Error('native_goal_created_local_library_text_missing')
        refs.push({ kind: 'library_entry', id: stored.entry.id, parentId: placement.id, revision: stored.entry.revision })
      } else if (saved.receipt.tool === 'template_save_commit') {
        if (saved.receipt.phase !== 'completed') throw new Error('native_goal_template_commit_not_completed')
        // The tool journal deliberately stores no caller arguments. Recover
        // only its exact Main-protected preparation by the canonical commit
        // fingerprint, never by labels or arbitrary returned artifacts.
        const preparations = (await d.projects.list('operation', context.projectId)).filter(row => {
          const value = row.value
          return value.kind === 'template_save_preparation' && typeof value.operationId === 'string'
            && saved.operation.value.fingerprint === workbenchFingerprint({ tool: 'template_save_commit', input: { preparedOperationId: value.operationId }, projectId: saved.scope.projectId, sessionId: saved.scope.sessionId, workItemId: saved.scope.workItemId })
        })
        if (preparations.length !== 1) throw new Error('native_goal_template_preparation_ambiguous_or_missing')
        const preparation = preparations[0]!, value = preparation.value, authority = record(value.authority), request = record(value.request), operationId = String(value.operationId)
        const expectedAuthority = { projectId: saved.scope.projectId, sessionId: saved.scope.sessionId, ...(saved.scope.workItemId ? { workItemId: saved.scope.workItemId } : {}), actor: { kind: saved.scope.workItemId ? 'work' : 'session', id: saved.scope.workItemId ?? saved.scope.sessionId } }
        if (preparation.id !== `template-save-preparation-${workbenchFingerprint(operationId)}` || preparation.projectId !== context.projectId || value.phase !== 'captured' || request.operationId !== operationId || workbenchFingerprint(authority) !== workbenchFingerprint(expectedAuthority) || value.fingerprint !== workbenchFingerprint(request)) throw new Error('native_goal_template_preparation_scope_invalid')
        if (request.templateId !== undefined || request.expectedTemplateRevision !== undefined) throw new Error('native_goal_modify_cannot_bind_created_slot')
        if (typeof request.workspaceItemId !== 'string' || !Number.isSafeInteger(request.expectedGraphRevision) || !Array.isArray(value.targets)) throw new Error('native_goal_template_preparation_invalid')
        await d.projects.assertTask(context.projectId, request.workspaceItemId)
        const workflowRef = (value.targets as GoalNativeRef[]).find(ref => ref.kind === 'workflow'), workflow = workflowRef && await required(d.ports, 'getWorkflow')(workflowRef.id)
        if (!workflow || workflow.projectId !== await d.projects.canvasWorkflowOwnerId(request.workspaceItemId) || workbenchFingerprint(value.targets) !== workbenchFingerprint([{ kind: 'task', id: request.workspaceItemId, revision: request.expectedGraphRevision }, { kind: 'workflow', id: workflow.id, revision: request.expectedGraphRevision }])) throw new Error('native_goal_template_source_owner_changed')
        const normalizedRequest: CanvasTemplateSaveRequest = { operationId, workspaceItemId: request.workspaceItemId, expectedGraphRevision: Number(request.expectedGraphRevision), metadata: parseTemplateMetadata(request.metadata), includeExamples: request.includeExamples !== false }
        const native = await d.projects.store.workbench({ type: 'getOperation', input: { id: operationId } }), intent = record(native?.privateData)
        if (!native || native.kind !== 'template_save' || native.state !== 'completed' || native.fingerprint !== workbenchFingerprint({ action: 'canvas_save', request: normalizedRequest }) || intent.version !== 1 || intent.action !== 'canvas_save' || intent.archiveContext !== true || intent.templateId !== undefined || intent.expectedTemplateRevision !== undefined || intent.graphRevision !== request.expectedGraphRevision || intent.includesExamples !== normalizedRequest.includeExamples || workbenchFingerprint(intent.request) !== workbenchFingerprint(normalizedRequest) || workbenchFingerprint(intent.metadata) !== workbenchFingerprint(normalizedRequest.metadata) || !libraryRecord(intent.bundle)) throw new Error('native_goal_template_original_capture_unavailable')
        const input = { operationId: templateChildOperationId(operationId, 'version'), metadata: parseTemplateMetadata(intent.metadata), workspaceItemId: request.workspaceItemId, savedGraphRevision: intent.graphRevision, bundle: intent.bundle, requiredSlots: parseTemplateSlots(intent.requiredSlots), includesExamples: intent.includesExamples }
        const receipt = await d.projects.store.workbench({ type: 'templateReceipt', input: { operationId: input.operationId } }), original = record(receipt?.result)
        if (!receipt || receipt.fingerprint !== workbenchFingerprint({ action: 'save_canvas_template_version', input }) || original.kind !== 'canvas' || typeof original.id !== 'string' || original.revision !== 1 || original.version !== 1 || workbenchFingerprint(projectNativeChatCanvasResult('template_save_commit', original)) !== workbenchFingerprint(result) || workbenchFingerprint(native.publicResult) !== workbenchFingerprint(original)) throw new Error('native_goal_template_original_receipt_unavailable')
        const stored = await d.projects.store.workbench({ type: 'templateGet', input: { id: original.id } }), version = await d.projects.store.workbench({ type: 'templateVersion', input: { id: original.id, version: 1 } })
        if (!stored || stored.template.deletedAt || stored.template.kind !== 'canvas' || !version || version.summary.templateId !== original.id || version.summary.version !== 1 || workbenchFingerprint(version.bundle) !== workbenchFingerprint(intent.bundle)) throw new Error('native_goal_template_original_version_unavailable')
        if (!d.verifyTemplateOriginals) throw new Error('native_goal_template_original_verifier_unavailable')
        await d.verifyTemplateOriginals(original.id, 1)
        refs.push({ kind: 'template', id: original.id, revision: 1 })
      } else if (saved.receipt.tool === 'photocraft_create') {
        const candidate = saved.receipt.artifacts.find(ref => ref.kind === 'photocraft')
        if (!candidate || candidate.revision !== 1 || candidate.id !== record(saved.receipt.result).id) throw new Error('native_goal_native_create_receipt_missing')
        await d.authorizeRead(context, candidate)
        const document = await ports.photocraft!(context, candidate.id)
        if (document.value.id !== candidate.id) throw new Error('native_goal_created_native_object_missing')
        refs.push(candidate)
      } else if (['storyboard_create', 'director_create', 'animation_create'].includes(saved.receipt.tool)) {
        const kind = saved.receipt.tool === 'storyboard_create' ? 'storyboard' : saved.receipt.tool === 'director_create' ? 'director_scene' : 'animation'
        const candidate = saved.receipt.artifacts.find(candidate => candidate.kind === kind)
        if (!candidate || candidate.revision !== 1) throw new Error('native_goal_native_create_receipt_missing')
        const value = kind === 'storyboard' ? await required(d.ports, 'getStoryboardBook')(candidate.id) : kind === 'director_scene' ? await required(d.ports, 'getDirectorScene')(candidate.id) : await d.animation.get(candidate.id)
        if (!value || ('book' in value ? value.book.deletedAt : value.deletedAt)) throw new Error('native_goal_created_native_object_missing')
        refs.push(candidate)
      } else if (producers.has(saved.receipt.tool)) {
        if (['director_render', 'animation_render'].includes(saved.receipt.tool)) { const candidate = await renderRef(context, saved); await terminal(saved, candidate); refs.push(candidate) }
        else for (const candidate of saved.receipt.artifacts) if (['generation_run', 'image_task', 'video_task'].includes(candidate.kind)) { await terminal(saved, candidate); refs.push(candidate) }
      } else throw new Error('native_goal_operation_not_a_create')
      if (!refs.length) throw new Error('native_goal_native_create_assignment_missing')
      return { sourceOperationId, rootTurnId: context.rootTurnId, refs }
    },
    readDelivery: delivery,
    readAdoption: async (context, ref): Promise<GoalAdoptionSnapshot> => {
      const selections: GoalAdoptionSnapshot['selections'][number][] = [], native: unknown[] = []
      if (['canvas_node', 'storyboard_cell', 'task'].includes(ref.kind)) {
        const rendered = await readGoalNativeRenderAdoptions(d, context, ref)
        selections.push(...rendered.selections); native.push(rendered.token)
      }
      if (ref.kind === 'canvas_node' && d.ports.getLibraryPreparedAssetProof && d.ports.getNativeRenderTargetState) {
        const bound = await readGoalLibraryCanvasBindings(d, context, ref)
        selections.push(...bound.selections); native.push(bound.token)
      }
      if (ref.kind === 'chat_message' && ref.parentId) {
        const message = await required(d.ports, 'getChatTextMessage')({ workspaceItemId: ref.parentId, messageId: ref.id }); native.push(message)
        if (!message) {
          const state = await required(d.ports, 'getChatAudioSelectionProof')({ workspaceItemId: ref.parentId, messageId: ref.id, scope: { projectId: context.projectId, sessionId: context.sessionId, operationId: `goal-chat-audio-selection:${context.rootTurnId}` } })
          const selection = state.proof?.selection, adoption = state.proof?.adoption; native.push(state)
          if (state.message.id !== ref.id || state.message.workspaceItemId !== ref.parentId || state.message.deletedAt
            || selection && (selection.workflowId !== state.message.executionScopeId || selection.nodeId !== state.message.id)) throw new Error('native_goal_chat_audio_identity_changed')
          if (selection?.availability === 'available' && selection.runId && selection.artifactId) {
            if (!adoption?.operationId || !adoption.eventId || adoption.runId !== selection.runId || adoption.artifactId !== selection.artifactId) throw new Error('native_goal_adoption_receipt_missing')
            const sourceRef: GoalNativeRef = { kind: 'generation_run', id: selection.runId }, saved = await originalForRef(context, sourceRef)
            const run = record(await required(d.ports, 'getGenerationRun')({ runId: selection.runId, scope: saved.scope })), owner = record(run.owner)
            if (saved.receipt.tool !== 'chat_audio_generate' || run.id !== selection.runId || run.commandId !== saved.operation.id || run.mediaKind !== 'audio'
              || run.workflowId !== state.message.executionScopeId || run.nodeId !== state.message.id || owner.kind !== 'chat' || owner.workspaceItemId !== ref.parentId || owner.messageId !== ref.id
              || adoption.kind === 'generation' && adoption.operationId !== run.commandId) throw new Error('native_goal_chat_audio_owner_changed')
            const proof = (await delivery(context, { ref: sourceRef, sourceOperationId: saved.operation.id })).proofs
            const original = proof.filter(item => item.state === 'completed').flatMap(item => item.originals ?? []).find(item => item.id === selection.artifactId)
            if (original) selections.push({ sourceOperationId: saved.operation.id, original, nativeAdoptionOperationId: adoption.operationId })
          }
          return { targetRef: ref, selections, token: creativeFingerprint({ native, selections }) }
        }
        if (message.deletedAt) throw new Error('native_goal_adoption_target_missing')
        for (const view of await required(d.ports, 'listChatTextGenerations')({ workspaceItemId: ref.parentId, scope: { projectId: context.projectId, sessionId: context.sessionId, operationId: context.rootTurnId } })) {
          if (view.messageId !== ref.id) continue
          const saved = await originalForRef(context, { kind: 'generation_run', id: view.run.id }), proofs = (await delivery(context, { ref: { kind: 'generation_run', id: view.run.id }, sourceOperationId: saved.operation.id })).proofs
          native.push(view)
          for (const output of view.outputs) if (output.outcome === 'applied' && output.adoptedRevision === message.revision && output.text === message.text) {
            const original = proofs.flatMap(proof => proof.originals ?? []).find(original => original.id === output.artifactId)
            if (original) selections.push({ sourceOperationId: saved.operation.id, original, nativeAdoptionOperationId: view.run.commandId })
          }
        }
      } else if (ref.kind === 'storyboard_cell' && ref.parentId) {
        const book = await required(d.ports, 'getStoryboardBook')(ref.parentId), cell = book.cells.find(cell => cell.cellId === ref.id); native.push(book)
        if (!cell || book.book.deletedAt) throw new Error('native_goal_adoption_target_missing')
        const versions = await required(d.ports, 'listStoryboardCellVersions')({ bookId: book.book.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }); native.push(versions)
        const selected = new Set([cell.currentValueVersionId, ...('slots' in cell.value ? cell.value.slots.map(slot => slot.selectedVersionId) : [])].filter(Boolean))
        for (const version of versions) if (selected.has(version.versionId) && version.sourceRunId && version.sourceArtifactId) {
          const sourceRef: GoalNativeRef = { kind: 'generation_run', id: version.sourceRunId }, saved = await originalForRef(context, sourceRef), proofs = (await delivery(context, { ref: sourceRef, sourceOperationId: saved.operation.id })).proofs
          const original = proofs.flatMap(proof => proof.originals ?? []).find(original => original.id === version.sourceArtifactId)
          if (original) selections.push({ sourceOperationId: saved.operation.id, original, nativeAdoptionOperationId: saved.operation.id })
        }
      } else if (ref.kind === 'canvas_node' && ref.parentId) {
        const workflow = await required(d.ports, 'getWorkflow')(ref.parentId), node = workflow.nodes.find(node => node.id === ref.id); native.push(workflow)
        if (workflow.id !== ref.parentId || !node) throw new Error('native_goal_adoption_target_missing')
        if (!['text_generation', 'image_generation', 'video_generation', 'audio_generation'].includes(node.type)) return { targetRef: ref, selections, token: creativeFingerprint({ native, selections }) }
        // The graph contains display fields for some media kinds, while text
        // and audio selection lives only in the existing generation SQLite.
        // Read that authoritative selection with Main's current session scope;
        // only after its identity is known may the original producer scope be
        // used to read the owned run and verify every original byte.
        const selectionProof = await required(d.ports, 'getCanvasGenerationSelectionProof')({ workflowId: workflow.id, nodeId: node.id, scope: { projectId: context.projectId, sessionId: context.sessionId, operationId: `goal-selection:${context.rootTurnId}:${workflow.id}:${node.id}` } }), selection = selectionProof?.selection; native.push(selectionProof)
        if (selection && (selection.workflowId !== workflow.id || selection.nodeId !== node.id)) throw new Error('native_goal_adoption_selection_identity_changed')
        if (selection?.availability === 'available' && selection.runId && selection.artifactId) {
          const adoption = selectionProof?.adoption
          if (!adoption?.operationId || !adoption.eventId || adoption.runId !== selection.runId || adoption.artifactId !== selection.artifactId) throw new Error('native_goal_adoption_receipt_missing')
          const sourceRef: GoalNativeRef = { kind: 'generation_run', id: selection.runId }
          const selectedRun = record(await required(d.ports, 'getGenerationRun')({ runId: selection.runId, scope: { projectId: context.projectId, sessionId: context.sessionId, operationId: `goal-adoption:${context.rootTurnId}:${selection.runId}` } })); native.push(selectedRun)
          if (selectedRun.purpose === 'result_transfer') {
            const candidates: Source[] = []
            for (const operation of await d.projects.list('operation', context.projectId)) if (operation.value.tool === 'chat_result_to_canvas') {
              try {
                const saved = await source(context, operation.id), result = record(saved.receipt.result)
                if (result.workflowId === workflow.id && result.nodeId === node.id && result.runId === selection.runId && result.artifactId === selection.artifactId) candidates.push(saved)
              } catch { /* An incomplete or foreign transfer is not evidence. */ }
            }
            if (candidates.length !== 1) throw new Error('native_goal_chat_canvas_transfer_ambiguous_or_missing')
            const proof = await transferred(context, candidates[0]!)
            if (creativeFingerprint(proof.workflow) !== creativeFingerprint(workflow) || proof.run.id !== selectedRun.id || creativeFingerprint(proof.run) !== creativeFingerprint(selectedRun)
              || adoption.kind === 'generation' && adoption.operationId !== proof.run.commandId) throw new Error('native_goal_chat_canvas_selection_changed')
            native.push(proof)
            selections.push({ sourceOperationId: proof.originalSource.operation.id, original: proof.sourceOriginal, nativeAdoptionOperationId: adoption.operationId })
            return { targetRef: ref, selections, token: creativeFingerprint({ native, selections }) }
          }
          const saved = await originalForRef(context, sourceRef), run = record(selectedRun)
          if (run.id !== selection.runId || run.workflowId !== workflow.id || run.nodeId !== node.id || run.commandId !== saved.operation.id || node.type !== `${run.mediaKind}_generation`) throw new Error('native_goal_adoption_run_identity_changed')
          if (adoption.kind === 'generation' && adoption.operationId !== run.commandId) throw new Error('native_goal_adoption_command_identity_changed')
          const proofs = (await delivery(context, { ref: sourceRef, sourceOperationId: saved.operation.id })).proofs
          const original = proofs.flatMap(proof => proof.originals ?? []).find(original => original.id === selection.artifactId)
          // A selected text artifact alone does not prove the editable body
          // still adopts it. A manual edit clears appliedGeneration; also
          // compare the current actual UTF-8 body to the verified original.
          const applied = node.type === 'text_generation' ? node.data.documentGuard?.appliedGeneration : undefined
          const textStillApplied = node.type !== 'text_generation' || Boolean(original && applied?.runId === run.id && applied.artifactId === selection.artifactId && original.sha256 === createHash('sha256').update(node.data.documentText ?? '').digest('hex') && original.sizeBytes === Buffer.byteLength(node.data.documentText ?? ''))
          if (original && textStillApplied) selections.push({ sourceOperationId: saved.operation.id, original, nativeAdoptionOperationId: adoption.operationId })
        }
      } else if (ref.kind !== 'task') throw new Error(`native_goal_adoption_reader_unsupported:${ref.kind}`)
      return { targetRef: ref, selections, token: creativeFingerprint({ native, selections }) }
    },
    readObservations: async (context, sourceOperationId): Promise<readonly GoalObservationSnapshot[]> => {
      const saved = await source(context, sourceOperationId), isRender = ['animation_render', 'director_render'].includes(saved.receipt.tool)
      const sourceRefs: GoalNativeRef[] = saved.receipt.artifacts.filter(ref => !isRender || !['director_export', 'animation_render'].includes(ref.kind)), observations: GoalObservationSnapshot[] = []
      if (isRender) sourceRefs.push(await renderRef(context, saved))
      // Recheck current native authority on every read, including assessment
      // version rereads. An immutable old media receipt cannot retain access
      // after its current native owner has been removed from the project.
      for (const ref of sourceRefs) await d.authorizeRead(context, ref)
      if (isRender) {
        const id = record(saved.receipt.result).id
        if (typeof id !== 'string') throw new Error('native_goal_render_source_missing')
        const renderRef = { kind: saved.receipt.tool === 'animation_render' ? 'animation_render' as const : 'director_export' as const, id }
        await d.authorizeRead(context, renderRef)
        const native = await readGoalNativeRenderSource(d, context, renderRef)
        // Bare receipt refs do not freeze owner/version. Only Main's exact
        // render provenance can relate an observation to this producer.
        for (let index = sourceRefs.length - 1; index >= 0; index--) if (['director_export', 'animation_render'].includes(sourceRefs[index]!.kind)) sourceRefs.splice(index, 1)
        sourceRefs.push(native.renderObservationRef, ...native.observationRefs)
      } else if (saved.receipt.tool === 'library_prepare_asset') {
        const ref = saved.receipt.targets.find(candidate => candidate.kind === 'library_entry')
        if (!ref) throw new Error('native_goal_library_source_missing')
        await d.authorizeRead(context, ref)
        const native = await readGoalLibrarySource(d, context, ref)
        if (native.savedPrepare.operation.id !== saved.operation.id) throw new Error('native_goal_library_prepare_identity_changed')
        sourceRefs.push(...native.observationRefs)
      }
      const inputs = (await d.projects.list('operation', context.projectId)).filter(input => input.value.inputId)
      for (const row of await d.projects.list('observation', context.projectId)) {
        const v = row.value, ref = record(v.sourceRef ?? v.reference), input = inputs.find(input => input.value.inputId === v.inputId && input.value.sessionId === v.sessionId && input.value.workItemId === v.workItemId)
        if (!input || !sourceRefs.some(candidate => candidate.kind === ref.kind && candidate.id === ref.id && candidate.parentId === ref.parentId && (!['library_entry', 'director_export', 'animation_render'].includes(candidate.kind) || candidate.revision === ref.revision)) || typeof v.sourceHash !== 'string') continue
        await d.authorizeRead(context, ref as GoalNativeRef)
        const fixed = record(input.value.goalScope)
        if (input.id !== context.rootTurnId && !(fixed.rootTurnId === context.rootTurnId && fixed.hash === context.hash)) continue
        const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value)
        const parts: string[] = Array.isArray(v.partHashes) && v.partHashes.length > 0 && v.partHashes.every(hash) ? v.partHashes : []
        const rawWire = Array.isArray(v.wireMedia) ? v.wireMedia.map(record) : []
        const validWire = rawWire.length > 0 && rawWire.every(item => hash(item.sha256) && typeof item.mimeType === 'string' && /^(?:image\/(?:png|jpeg|webp)|audio\/(?:wav|x-wav|mpeg|mp4|ogg|flac))$/u.test(item.mimeType) && Number.isSafeInteger(item.sizeBytes) && Number(item.sizeBytes) > 0)
        const wire = validWire ? rawWire : [], wireHashes = wire.map(item => String(item.sha256))
        const video = ['video_frames', 'frame-analysis', 'sampled_video_frame'].includes(String(v.method))
        const modality = video ? 'video_frames' : wire.length > 0 && wire.every(item => String(item.mimeType).startsWith('audio/')) ? 'audio' : 'image'
        const seconds = Array.isArray(v.frameTimesSeconds) && v.frameTimesSeconds.length > 0 && v.frameTimesSeconds.every(time => typeof time === 'number' && Number.isFinite(time) && time >= 0 && time <= 86400) ? v.frameTimesSeconds as number[] : []
        // These are native extractor times, never the model-requested sample
        // times or an invented complete-video observation marker.
        const times = seconds.map(time => time * 1000)
        let samplingJournal: CreativeRecord | undefined, requestedFrameTimesMs: readonly number[] | undefined
        if (video && typeof v.sourceOperationId === 'string') {
          try {
            const original = await source(context, v.sourceOperationId)
            requestedFrameTimesMs = goalObservationRequestedFrameTimes({ observation: row, admitted: input, rootTurnId: context.rootTurnId, saved: original, actualSeconds: seconds, partHashes: parts })
            // Include even a malformed original in the version token. A read
            // cannot silently keep an earlier request mapping after it changes.
            samplingJournal = original.operation
          } catch { /* Legacy/missing/foreign receipts cannot invent a mapping. */ }
        }
        const frameRequestProofUnavailable = video && Object.hasOwn(v, 'sourceOperationId') && !requestedFrameTimesMs
        const wireMatches = parts.length > 0 && parts.every(part => wireHashes.includes(part)) && wireHashes.every(part => parts.includes(part)) && wire.every(item => String(item.mimeType).startsWith(modality === 'audio' ? 'audio/' : 'image/'))
        // The model's tool call is the actual generated conclusion. Its Main
        // journal must bind the exact root/input/runtime/message; a generic
        // final reply or a hand-written observation Boolean cannot qualify.
        const review = record(v.conclusion)
        let journal: CreativeRecord | undefined, conclusion: GoalObservationSnapshot['conclusion']
        if (typeof review.observationOperationId === 'string') {
          try {
            const original = await source(context, review.observationOperationId), identity = record(original.operation.value.identity), args = record(original.operation.value.args), result = record(original.receipt.result)
            journal = original.operation
            if (journal.value.kind === 'native_observation_review' && original.receipt.tool === 'native_observation_review' && original.receipt.phase === 'completed'
              && original.scope.sessionId === v.sessionId && original.scope.workItemId === v.workItemId
              && identity.rootTurnId === context.rootTurnId && identity.inputOperationId === input.id && identity.inputId === v.inputId
              && identity.runtimeSessionId === input.value.runtimeSessionId && typeof identity.runtimeSessionId === 'string' && !!identity.runtimeSessionId
              && typeof identity.runtimeMessageId === 'string' && !!identity.runtimeMessageId
              && review.actor === 'model' && review.rootTurnId === context.rootTurnId && review.inputOperationId === input.id
              && review.inputId === v.inputId && review.messageId === identity.runtimeMessageId && typeof review.text === 'string' && !!review.text.trim()
              && args.observationId === row.id && args.conclusion === review.text && result.observationId === row.id && result.revision === row.revision
              && creativeFingerprint(result.conclusion) === creativeFingerprint(review) && wireMatches && (!video || times.length === parts.length)
            ) conclusion = { actor: 'model', inputId: String(v.inputId), observationOperationId: row.id, text: review.text }
          } catch { /* A missing or unrelated review journal is not evidence. */ }
        }
        observations.push({ token: creativeFingerprint({ row, input: input.revision, journal, conclusion, samplingJournal, requestedFrameTimesMs, frameRequestProofUnavailable }), rootTurnId: context.rootTurnId, sourceOperationId, sourceSha256: v.sourceHash, modality, observationOperationId: row.id, state: v.state === 'submitted_to_transport' ? 'submitted_to_transport' : 'prepared', actualFrameTimesMs: times, ...(requestedFrameTimesMs ? { requestedFrameTimesMs } : {}), ...(frameRequestProofUnavailable ? { frameRequestProofUnavailable: true as const } : {}), contentHashes: parts, wireContentHashes: wireHashes, ...(v.state === 'submitted_to_transport' && typeof v.inputId === 'string' && conclusion ? { acknowledgedInputId: v.inputId } : {}), ...(conclusion ? { conclusion } : {}) })
      }
      return observations
    },
  }
  return createCreativeGoalReader(ports)
}
