import type { CreativeInputReference, CreativeRecord } from '../../shared/creative/contracts'
import type { CreativeObjectRef, CreativeToolDescriptor } from '../../shared/creative/tools'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import type { AgentModelBinding } from './runtime/contracts'
import type { CreativeProjectService } from './CreativeProjectService'
import type { CreativeNativeFocus } from './CreativeNativeFocus'
import type { CreativeEffectGateService } from './CreativeEffectGate'
import type { CreativeDecision } from './CreativeDecisionService'
import { creativeFingerprint } from './CreativeStore'
import type { GoalContract } from './CreativeGoalTypes'
import { KnownToolRejectionError } from './CreativeToolRejection'
import { nativeToolModule } from './tools/NativeModuleCatalog'
import { NATIVE_TOOL_MODULES } from './tools/NativeModuleCatalog'
import { nativeModuleGuide } from '../mcp/NativeMcpGuides'
import { buildCreativeNativeContextEnvelope, type CreativeNativeContextEnvelopeInput } from './CreativeNativeContextEnvelope'

type Permission = CreativeNativeContextEnvelopeInput['admission']['permission']
type Source = CreativeNativeContextEnvelopeInput['admission']['source']
type Model = Readonly<{ binding: AgentModelBinding; configurationFingerprint?: string }>
type Capture = Readonly<{
  projectId: string; sessionId: string; turnId: string; inputId: string; workItemId?: string
  source: Source; operationRevision: number; goalText: string
  references: readonly CreativeInputReference[]; frozenInput: Record<string, unknown>; model: Model
  permission: Permission
  executionObjective: CreativeNativeContextEnvelopeInput['admission']['executionObjective']
}>

/** Projects/Main supply all identities. This service only projects their safe
 * facts; it never reads renderer selections, model arguments or transport keys. */
export class CreativeNativeContextService {
  constructor(private readonly d: {
    projects: CreativeProjectService; focus: CreativeNativeFocus; gates: CreativeEffectGateService
    catalog: () => readonly CreativeToolDescriptor[]
    resolveWriteTarget: (projectId: string, id: string) => Promise<CreativeObjectRef>
  }) {}

  async permission(projectId: string, sessionId: string, work?: CreativeRecord): Promise<Permission> {
    const project = await this.d.projects.requireProject(projectId), session = await this.d.projects.session(sessionId)
    if (session.projectId !== projectId || work && (work.projectId !== projectId || work.value.sessionId !== sessionId)) throw new Error('native_context_scope_changed')
    const targets: CreativeObjectRef[] = []
    const records = [{ id: project.id, revision: project.revision }, { id: session.id, revision: session.revision }]
    if (work) {
      records.push({ id: work.id, revision: work.revision })
      const owner = await this.d.projects.get('operation', `delegate-turn:${work.id}`)
      if (!owner || owner.projectId !== projectId || owner.value.sessionId !== sessionId) throw new Error('worker_context_missing')
      records.push({ id: owner.id, revision: owner.revision })
      // IDs are Main's durable scheduler grant, never copied from a reference.
      for (const id of work.value.targetRefs as readonly string[] ?? []) {
        targets.push(await this.d.resolveWriteTarget(projectId, id))
      }
    }
    return { projectId, sessionId, ...(work ? { workItemId: work.id } : {}), accessPolicy: work ? 'worker_explicit_targets' : 'project_native_permissions', writeTargetRefs: targets, sourceRecords: records }
  }

  async admission(input: Capture): Promise<CreativeNativeContextEnvelopeInput['admission']> {
    const f = input.frozenInput
    for (const key of ['admittedAt', 'modelConfigId', 'configurationFingerprint', 'projectTitle']) if (typeof f[key] !== 'string' || !(f[key] as string).trim()) throw new Error(`native_context_frozen_source_missing:${key}`)
    if (!Number.isSafeInteger(f.projectRevision) || Number(f.projectRevision) < 1) throw new Error('native_context_frozen_source_missing:projectRevision')
    const messageId = f.nativeGoalMessageId
    const formalMessage = (await this.d.projects.session(input.sessionId)).value.messages.find(message => message.id === messageId && message.role === 'user' && message.turnId === input.source.sourceTurnId)
    if (messageId !== undefined && (!formalMessage && (messageId !== `user-${input.source.sourceTurnId}` || await this.d.projects.get('operation', input.source.sourceTurnId)))) throw new Error('native_context_goal_source_missing')
    if(input.source.kind==='goal_repair'){
      const root=await this.d.projects.get('operation',input.source.sourceTurnId),step=await this.d.projects.get('operation',input.turnId),goal=root?.value.nativeGoal as GoalContract|undefined,scope=step?.value.goalScope as {hash?:string;generation?:number;rootTurnId?:string}|undefined
      if(!root||root.projectId!==input.projectId||root.value.sessionId!==input.sessionId||root.value.text!==input.goalText||formalMessage?.text!==input.goalText||!goal||goal.version!==2||goal.status!=='confirmed'||goal.admission?.kind!=='policy_admitted'||step?.value.repairOf!==root.id||step.value.sessionId!==input.sessionId||scope?.rootTurnId!==root.id||scope.hash!==goal.hash||scope.generation!==goal.generation)throw new KnownToolRejectionError('creative_goal_repair_invalid','The persisted repair must retain the exact original policy-admitted goal and scope.')
    }
    if(input.source.kind==='goal_followup'){

      const root=await this.d.projects.get('operation',input.source.sourceTurnId),goal=root?.value.nativeGoal as GoalContract|undefined,decision=input.source.sourceDecisionId?await this.d.projects.get('document',input.source.sourceDecisionId):undefined
      if(!root||root.projectId!==input.projectId||root.value.sessionId!==input.sessionId||root.value.workItemId||root.value.continuationId||root.value.text!==input.goalText||formalMessage?.text!==input.goalText||!goal||!['confirmed','needs_revision'].includes(goal.status)||goal.decisionId!==decision?.id||goal.status==='confirmed'&&goal.confirmation?.decisionRevision!==decision?.revision||decision?.value.purpose!=='native_goal_confirmation_v1'||decision.value.rootTurnId!==root.id||decision.value.goalHash!==goal.hash||decision.value.sessionId!==input.sessionId||decision.value.status!=='answered'||decision.value.answeredBy!=='human'||decision.value.answer!==(goal.status==='confirmed'?'confirm_complete_checklist':'revise_complete_checklist'))throw new KnownToolRejectionError('creative_goal_confirmation_invalid','The original complete goal and exact human confirmation must still match this follow-up input.')
    }
    let focus: CreativeNativeContextEnvelopeInput['admission']['focus']
    if (input.source.kind === 'primary' && !input.workItemId) {
      const selected = input.references.find(ref => ref.focusId !== undefined)
      if (selected) {
        const fact = await this.d.focus.validate(input.projectId, input.sessionId, selected, selected)
        if (fact) focus = { kind: 'main_resolved_focus', operationId: fact.id, revision: fact.revision, projectId: input.projectId, sessionId: input.sessionId, reference: fact.value.reference, sourceAction: fact.value.sourceAction, resolvedAt: fact.value.resolvedAt }
      }
    }
    const selectedSkills: CreativeNativeContextEnvelopeInput['admission']['selectedSkills'][number][] = []
    for (const reference of input.references.filter(ref => ref.kind === 'extension')) {
      const installation = await this.d.projects.get('extension', reference.id)
      if (installation?.value.kind === 'skill' && installation.revision === reference.revision && installation.value.version === reference.version && installation.value.hash === reference.contentHash)
        selectedSkills.push({ installationId: installation.id, revision: installation.revision, version: String(reference.version), contentHash: String(reference.contentHash), source: { kind: 'admission_text', inputOperationId: input.source.inputOperationId } })
    }
    return {
      source: input.source, operationRevision: input.operationRevision, admittedAt: String(f.admittedAt),
      goal: { text: input.goalText, operationId: input.source.sourceTurnId, ...(typeof messageId === 'string' ? { messageId } : {}) },
      executionObjective: input.executionObjective,
      project: { id: input.projectId, revision: Number(f.projectRevision), title: String(f.projectTitle), brief: String(f.brief ?? '') },
      references: input.references, permission: input.permission,
      model: { modelConfigId: String(f.modelConfigId), configurationFingerprint: String(f.configurationFingerprint), binding: input.model.binding },
      referenceText: String(f.inputContext ?? ''), ...(focus ? { focus } : {}), selectedSkills,
    }
  }

  async build(input: Capture & Readonly<{
    dispatch?: Readonly<{ runtimeKey: string; runtimeSessionId: string; selection?: Readonly<{operationId:string;toolNames:readonly string[]}>|undefined; history?: NonNullable<CreativeNativeContextEnvelopeInput['dispatch']>['history'] }>
  }>) {
    const admission = await this.admission(input)
    const base = { contractVersion: NATIVE_TOOL_CONTRACT_VERSION, identity: { projectId: input.projectId, sessionId: input.sessionId, turnId: input.turnId, inputId: input.inputId, ...(input.workItemId ? { workItemId: input.workItemId } : {}) }, envelopeReader: { tool: 'project_context_read' as const, collection: 'inputs' as const, objectId: input.turnId, field: 'contextEnvelope', offset: 0, limit: 4000 }, admission }
    if (!input.dispatch) return buildCreativeNativeContextEnvelope(base)
    const { runtimeKey, runtimeSessionId, history } = input.dispatch
    const p = this.d.projects, [project, session, operations, works, continuations, observations, documents, reconciliation] = await Promise.all([
      p.requireProject(input.projectId), p.session(input.sessionId), p.list('operation', input.projectId), p.list('work', input.projectId), p.list('continuation', input.projectId), p.list('observation', input.projectId), p.list('document', input.projectId), this.d.gates.contextFacts({ projectId: input.projectId, sessionId: input.sessionId, ...(input.workItemId ? { workItemId: input.workItemId } : {}) }),
    ])
    if (session.projectId !== input.projectId) throw new Error('native_context_scope_changed')
    const catalog = this.d.catalog()
    const available = NATIVE_TOOL_MODULES.filter(module => module !== 'photocraft' || catalog.some(tool => nativeToolModule(tool.name) === module)).map(module => {
      const tools = catalog.filter(tool => nativeToolModule(tool.name) === module)
      const guide = module === 'assets' ? `HoodMagic assets guide ${NATIVE_TOOL_CONTRACT_VERSION}: read scoped original identities and exact entry/placement revisions; prepare managed assets through native Library services. Inspect and instantiate templates before editing a real graph. No arbitrary paths, URLs or upload authority.` : nativeModuleGuide(module, tools, 'builtin')
      return { module, contractVersion: NATIVE_TOOL_CONTRACT_VERSION, schemaHash: creativeFingerprint(tools.map(tool => [tool.name, tool.schemaHash])), guideHash: creativeFingerprint(guide) }
    })
    // A selection replaces the previous set. Durable historical loads alone
    // cannot prove that a newly started gateway has loaded any definitions.
    const selection=input.dispatch.selection,record=selection?operations.find(record=>record.id===selection.operationId&&record.value.kind==='native_module_load'&&record.value.phase==='completed'&&record.value.runtimeKey===runtimeKey&&record.value.runtimeSessionId===runtimeSessionId&&(record.value.scope as {sessionId?:unknown;workItemId?:unknown}|undefined)?.sessionId===input.sessionId&&(record.value.scope as {workItemId?:unknown}|undefined)?.workItemId===input.workItemId&&creativeFingerprint(record.value.toolNames)===creativeFingerprint(selection.toolNames)):undefined
    const facts=record?.value.moduleFacts as NonNullable<CreativeNativeContextEnvelopeInput['dispatch']>['modules']['available']|undefined
    const validFacts=facts?.every(fact=>{const selected=catalog.filter(tool=>nativeToolModule(tool.name)===fact.module&&selection?.toolNames.includes(tool.name));return creativeFingerprint(selected.map(tool=>tool.name))===creativeFingerprint(fact.toolNames)&&creativeFingerprint(selected.map(tool=>[tool.name,tool.schemaHash]))===fact.selectedSchemaHash})
    const loaded=record&&facts&&validFacts?[{runtimeKey,runtimeSessionId,operationId:record.id,modules:facts}]:[]
    const loadedSkills = new Map<string, CreativeNativeContextEnvelopeInput['admission']['selectedSkills'][number]>()
    // Only complete admission text or an actual read in this exact runtime is
    // evidence of loaded instructions. Available installations are not reads.
    if (String(input.frozenInput.inputContext ?? '').length <= 24000)
      for (const skill of admission.selectedSkills) loadedSkills.set(`${skill.installationId}:${skill.contentHash}`, skill)
    for (const record of operations.filter(record => {
      const scope = record.value.scope as { sessionId?: unknown; workItemId?: unknown } | undefined
      return record.value.kind === 'native_skill_read' && record.value.phase === 'completed' && record.value.runtimeKey === runtimeKey && record.value.runtimeSessionId === runtimeSessionId && scope?.sessionId === input.sessionId && scope.workItemId === input.workItemId
    }).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))) {
      const skill = record.value.skill as { installationId: string; revision: number; version: string; contentHash: string }
      loadedSkills.set(`${skill.installationId}:${skill.contentHash}`, { ...skill, source: { kind: 'tool_receipt', operationId: record.id } })
    }
    const recordScope = (record: CreativeRecord) => record.value.scope && typeof record.value.scope === 'object' ? record.value.scope as { sessionId?: unknown; workItemId?: unknown } : record.value
    const scoped = (record: CreativeRecord) => recordScope(record).sessionId === input.sessionId && (!input.workItemId || recordScope(record).workItemId === input.workItemId || record.kind === 'work' && record.id === input.workItemId)
    const progress = [...operations.filter(record => typeof record.value.inputId === 'string' || typeof record.value.tool === 'string' && record.value.scope && typeof record.value.phase === 'string'), ...works, ...continuations].filter(scoped).map(record => {
      const receipt = record.value.receipt as { targets?: readonly CreativeObjectRef[]; artifacts?: readonly CreativeObjectRef[] } | undefined
      const workItemId = recordScope(record).workItemId
      return { id: record.id, revision: record.revision, projectId: input.projectId, sessionId: input.sessionId, ...(typeof workItemId === 'string' ? { workItemId } : record.kind === 'work' ? { workItemId: record.id } : {}), kind: record.kind as 'operation' | 'work' | 'continuation', state: String(record.value.phase ?? record.value.state), ...(typeof record.value.sourceOperationId === 'string' ? { sourceOperationId: record.value.sourceOperationId } : {}), targetRefs: [...receipt?.targets ?? [], ...receipt?.artifacts ?? []].filter(ref => ['task', 'workflow', 'canvas_node', 'chat_message', 'storyboard', 'director_scene', 'director_export', 'library_entry', 'library_folder', 'asset', 'template', 'generation_run', 'image_task', 'video_task', 'animation', 'photocraft'].includes(ref.kind)), readers: record.kind === 'work' ? [{ tool: 'harness_work' as const, workIds: [record.id] }] : [] }
    })
    const safeObservations = observations.filter(record => scoped(record) && record.value.inputId === input.inputId).map(record => ({ id: record.id, revision: record.revision, projectId: input.projectId, sessionId: input.sessionId, inputId: input.inputId, ...(input.workItemId ? { workItemId: input.workItemId } : {}), modelId: String(record.value.modelId), ...(record.value.reference ? { reference: record.value.reference as CreativeInputReference } : {}), ...(record.value.sourceRef ? { sourceRef: record.value.sourceRef as CreativeObjectRef } : {}), ...(record.value.mediaKind ? { mediaKind: record.value.mediaKind as 'image' | 'video' | 'audio' } : {}), sourceHash: String(record.value.sourceHash), method: record.value.method as 'bounded_image' | 'frame-analysis' | 'original_image' | 'sampled_video_frame' | 'original' | 'video_frames', state: record.value.state as 'prepared' | 'submitted_to_transport' | 'native_tool_result', partHashes: record.value.partHashes as readonly string[] ?? [], ...(Array.isArray(record.value.frameTimesSeconds) ? { frameTimesSeconds: record.value.frameTimesSeconds as number[] } : {}), ...(record.value.rangeSeconds && typeof record.value.rangeSeconds === 'object' ? { rangeSeconds: record.value.rangeSeconds as { start: number; end: number } } : {}), limitations: record.value.limitations as readonly string[] ?? [] }))
    return buildCreativeNativeContextEnvelope({ ...base, dispatch: { capturedAt: new Date().toISOString(), runtimeKey, runtimeSessionId, projectRevision: project.revision, sessionRevision: session.revision, revalidatedReferences: input.references, revalidatedPermission: input.permission, revalidatedModelFingerprint: input.model.configurationFingerprint ?? creativeFingerprint(input.model.binding), ...(history ? { history } : {}), decisions: documents.filter(record => record.value.kind === 'decision') as CreativeDecision[], gates: reconciliation.gates, humanReleasedOperationIds: reconciliation.humanReleasedOperationIds, progress, modules: { available, loaded }, loadedSkills: [...loadedSkills.values()], observations: safeObservations } })
  }
}
