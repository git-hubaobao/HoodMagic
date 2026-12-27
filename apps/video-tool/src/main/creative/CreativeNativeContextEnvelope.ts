/**
 * Safe Main context construction and bounded prompt rendering. No storage,
 * network, permission grant,
 * runtime creation, resend or model decision happens in this module.
 */
import { createHash } from 'node:crypto'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import type { CreativeInputReference } from '../../shared/creative/assistant'
import type { CreativeObjectRef } from '../../shared/creative/tools'
import type { CreativeEffectGateView } from '../../shared/creative/effects'
import type { CreativeDecision } from './CreativeDecisionService'
import type { AgentModelBinding } from './runtime/contracts'
import { nativeToolModule } from './tools/NativeModuleCatalog'
import type { NativeContextAdmission, NativeContextDispatch, NativeContextEnvelopeV2, NativeContextExecutionObjective, NativeContextHistory, NativeContextModel, NativeContextObjectiveSource, NativeContextReader } from '../../shared/nativeTools/context'
export type { NativeContextEnvelopeV2, NativeContextReader } from '../../shared/nativeTools/context'

export const CREATIVE_NATIVE_CONTEXT_VERSION = 2 as const
const MODULES = ['chat', 'canvas', 'storyboard', 'director', 'animation', 'assets', 'photocraft'] as const
type Module = typeof MODULES[number]
type RecordRef = Readonly<{ id: string; revision: number }>
type Scope = Readonly<{ projectId: string; sessionId: string; workItemId?: string }>
type FocusFact = Readonly<{
  kind: 'main_resolved_focus'; operationId: string; revision: number
  projectId: string; sessionId: string; reference: CreativeInputReference
  sourceAction: 'app_current_work_after_barrier'; resolvedAt: string
}>
type Source = Readonly<{
  kind: 'primary' | 'worker' | 'continuation' | 'goal_followup' | 'goal_repair'
  inputOperationId: string
  sourceSessionId: string
  sourceTurnId: string
  sourceWorkItemId?: string
  continuationId?: string
  sourceOperationId?: string
  sourceDecisionId?: string
}>
type ReadSource = Readonly<{ readers: readonly NativeContextReader[]; unavailableReason?: string }>
type SkillFact = Readonly<{
  installationId: string; revision: number; version: string; contentHash: string
  source: Readonly<{ kind: 'admission_text'; inputOperationId: string } | { kind: 'tool_receipt'; operationId: string }>
}>
type ModuleFact = Readonly<{ module: Module; contractVersion: string; schemaHash: string; guideHash?: string; toolNames?: readonly string[]; selectedSchemaHash?: string; selectedGuideHash?: string }>
type ObservationFact = Readonly<{
  id: string; revision: number; projectId: string; sessionId: string; inputId: string; workItemId?: string
  modelId: string; reference?: CreativeInputReference; sourceRef?: CreativeObjectRef; sourceHash: string
  mediaKind?: 'image' | 'video' | 'audio'
  method: 'bounded_image' | 'frame-analysis' | 'original_image' | 'sampled_video_frame' | 'original' | 'video_frames'
  state: 'prepared' | 'submitted_to_transport' | 'native_tool_result'
  partHashes: readonly string[]
  /** Omitted on legacy records. Never derive times/range from a filename. */
  frameTimesSeconds?: readonly number[]; rangeSeconds?: Readonly<{ start: number; end: number }>
  limitations?: readonly string[]; sourceOperationId?: string
}>
type ProgressFact = Readonly<{
  id: string; revision: number; projectId: string; sessionId: string; workItemId?: string
  kind: 'operation' | 'work' | 'continuation'; state: string
  sourceOperationId?: string; targetRefs: readonly CreativeObjectRef[]; readers: readonly NativeContextReader[]
}>
export type CreativeNativeContextEnvelopeInput = Readonly<{
  contractVersion: typeof NATIVE_TOOL_CONTRACT_VERSION
  identity: Scope & Readonly<{ turnId: string; inputId: string }>
  /** Root-owned host reader returns only this safe envelope, not frozenInput,
   * model transport or tool arguments. Must point to this original input. */
  envelopeReader?: NativeContextReader
  admission: Readonly<{
    source: Source; operationRevision: number; admittedAt: string
    goal: Readonly<{ text: string; operationId: string; messageId?: string }>
    /** Main reads this exact source record. It is task data, never a new grant. */
    executionObjective: Readonly<{ text: string; source: NativeContextObjectiveSource }>
    project: Readonly<{ id: string; revision: number; title: string; brief: string }>
    references: readonly CreativeInputReference[]
    permission: Scope & Readonly<{ accessPolicy: 'project_native_permissions' | 'worker_explicit_targets'; writeTargetRefs: readonly CreativeObjectRef[]; sourceRecords: readonly RecordRef[] }>
    model: Readonly<{ modelConfigId: string; configurationFingerprint: string; binding: AgentModelBinding }>
    referenceText?: string
    /** Load this fact from Main's exact existing native_input_focus operation.
     * Never construct it from a Renderer-supplied saved/approved Boolean. */
    focus?: FocusFact
    selectedSkills: readonly SkillFact[]
  }>
  dispatch?: Readonly<{
    capturedAt: string; runtimeKey: string; runtimeSessionId: string; projectRevision: number; sessionRevision: number
    revalidatedReferences: readonly CreativeInputReference[]
    revalidatedPermission: CreativeNativeContextEnvelopeInput['admission']['permission']
    revalidatedModelFingerprint: string
    history?: Readonly<{
      sourceSessionId: string; sessionRevision: number; sourceMessageIds: readonly string[]
      omittedCount: number; truncatedMessageIds: readonly string[]; hash: string; text: string
    }>
    decisions: readonly CreativeDecision[]
    gates: readonly CreativeEffectGateView[]
    humanReleasedOperationIds: readonly string[]
    progress: readonly ProgressFact[]
    modules: Readonly<{
      available: readonly ModuleFact[]
      loaded: readonly Readonly<{ runtimeSessionId: string; runtimeKey: string; operationId: string; modules: readonly ModuleFact[] }>[]
    }>
    loadedSkills: readonly SkillFact[]
    observations: readonly ObservationFact[]
  }>
}>

/** A context-assembly failure is deliberately not KnownToolRejectionError.
 * The caller knows whether it ran before admission or after another effect. */
export class CreativeNativeContextEnvelopeError extends Error {
  constructor(readonly code: 'native_context_identity_invalid' | 'native_context_changed' | 'native_context_budget_exceeded', readonly path: string) {
    super(`${code}:${path}`); this.name = 'CreativeNativeContextEnvelopeError'
  }
}
function fail(path: string, code: CreativeNativeContextEnvelopeError['code'] = 'native_context_identity_invalid'): never { throw new CreativeNativeContextEnvelopeError(code, path) }
function text(value: string, path: string, max = 500): string { if (typeof value !== 'string' || !value || value.length > max || value.includes('\0')) return fail(path); return value }
function integer(value: number, path: string): number { if (!Number.isSafeInteger(value) || value < 0) return fail(path); return value }
function hash(value: string, path: string): string { if (!/^[a-f0-9]{64}$/u.test(value)) return fail(path); return value }
const digest = (value: unknown) => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex')
function scope(value: Scope, path: string): Scope {
  return { projectId: text(value.projectId, `${path}.projectId`), sessionId: text(value.sessionId, `${path}.sessionId`), ...(value.workItemId ? { workItemId: text(value.workItemId, `${path}.workItemId`) } : {}) }
}
function sameScope(value: Scope, expected: Scope, path: string): void {
  if (value.projectId !== expected.projectId || value.sessionId !== expected.sessionId || value.workItemId !== expected.workItemId) fail(path)
}
function recordRef(value: RecordRef, path: string) { return { id: text(value.id, `${path}.id`), revision: integer(value.revision, `${path}.revision`) } }
function array<T, R>(values: readonly T[], limit: number, path: string, map: (value: T, path: string) => R): R[] {
  if (!Array.isArray(values) || values.length > limit) return fail(path, 'native_context_budget_exceeded')
  return values.map((value, index) => map(value, `${path}[${index}]`))
}
function objectRef(value: CreativeObjectRef, path: string): CreativeObjectRef {
  if (!['task', 'workflow', 'canvas_node', 'chat_message', 'storyboard', 'director_scene', 'director_export', 'library_entry', 'library_folder', 'asset', 'template', 'generation_run', 'image_task', 'video_task', 'animation', 'photocraft'].includes(value.kind)) return fail(`${path}.kind`)
  return { kind: value.kind, id: text(value.id, `${path}.id`), ...(value.parentId ? { parentId: text(value.parentId, `${path}.parentId`) } : {}), ...(value.revision !== undefined ? { revision: integer(value.revision, `${path}.revision`) } : {}) }
}
function reference(value: CreativeInputReference, path: string): CreativeInputReference {
  if (value.kind === 'canvas_selection') {
    if (value.schemaVersion !== 1) return fail(`${path}.schemaVersion`)
    const raw = value.target
    const target = raw.type === 'node' ? { type: 'node' } as const : raw.type === 'port' ?
      (text(raw.handle, `${path}.target.handle`), { ...raw }) : raw.type === 'text_range' ?
      { type:'text_range', field:'documentText', start:integer(raw.start, `${path}.target.start`), end:integer(raw.end, `${path}.target.end`), fieldHash:hash(raw.fieldHash, `${path}.target.fieldHash`) } as const :
      raw.type === 'media_range' && (raw.mediaKind === 'video' || raw.mediaKind === 'audio') && raw.endMs > raw.startMs ?
      { type:'media_range', mediaKind:raw.mediaKind, startMs:integer(raw.startMs, `${path}.target.startMs`), endMs:integer(raw.endMs, `${path}.target.endMs`), sourceHash:hash(raw.sourceHash, `${path}.target.sourceHash`) } as const : fail(`${path}.target`)
    return { kind: value.kind, schemaVersion: 1, id: text(value.id, `${path}.id`),
      projectId: text(value.projectId, `${path}.projectId`), sessionId: text(value.sessionId, `${path}.sessionId`),
      workItemId: text(value.workItemId, `${path}.workItemId`), workflowId: text(value.workflowId, `${path}.workflowId`),
      nodeId: text(value.nodeId, `${path}.nodeId`), sourceGraphRevision: integer(value.sourceGraphRevision, `${path}.sourceGraphRevision`), target,
      ...(value.label ? { label: text(value.label, `${path}.label`, 1000) } : {}) }
  }
  if (!['library_entry', 'object', 'extension'].includes(value.kind)) return fail(`${path}.kind`)
  if (value.inputSupport !== undefined && !['text', 'tool_reference', 'unsupported'].includes(value.inputSupport)) return fail(`${path}.inputSupport`)
  return { kind: value.kind, id: text(value.id, `${path}.id`),
    ...(value.label ? { label: text(value.label, `${path}.label`, 1000) } : {}),
    ...(value.revision !== undefined ? { revision: integer(value.revision, `${path}.revision`) } : {}),
    ...(value.objectKind ? { objectKind: text(value.objectKind, `${path}.objectKind`) } : {}),
    ...(value.version ? { version: text(value.version, `${path}.version`) } : {}),
    ...(value.contentHash ? { contentHash: hash(value.contentHash, `${path}.contentHash`) } : {}),
    ...(value.placementId ? { placementId: text(value.placementId, `${path}.placementId`) } : {}),
    ...(value.placementRevision !== undefined ? { placementRevision: integer(value.placementRevision, `${path}.placementRevision`) } : {}),
    ...(value.contentKind ? { contentKind: text(value.contentKind, `${path}.contentKind`) } : {}),
    ...(value.inputSupport ? { inputSupport: value.inputSupport } : {}) }
}
function referenceIdentity(value: CreativeInputReference) {
  if (value.kind === 'canvas_selection') {
    const {kind,id,schemaVersion,projectId,sessionId,workItemId,workflowId,nodeId,sourceGraphRevision,target}=value
    return {kind,id,schemaVersion,projectId,sessionId,workItemId,workflowId,nodeId,sourceGraphRevision,target}
  }
  const { kind, id, revision, objectKind, version, contentHash, placementId, placementRevision } = value
  return { kind, id, revision, objectKind, version, contentHash, placementId, placementRevision }
}
function reader(value: NativeContextReader, path: string): NativeContextReader {
  const fields: Record<NativeContextReader['tool'], readonly string[]> = {
    project_context_read: ['collection', 'objectId', 'field', 'messageId', 'expectedRevision', 'offset', 'limit'],
    project_session_messages: ['targetSessionId', 'beforeId', 'limit'], read_decision: ['decisionId'], harness_work: ['workIds'], project_context: [], native_modules: [],
    native_schema_read: ['toolName', 'schemaType', 'expectedSchemaHash', 'offset', 'limit'],
  }
  if (!Object.hasOwn(fields, value.tool)) return fail(`${path}.tool`)
  const result: Record<string, unknown> = { tool: value.tool }
  for (const key of ['collection', 'objectId', 'field', 'messageId', 'targetSessionId', 'beforeId', 'decisionId', 'toolName', 'schemaType'] as const) if (fields[value.tool].includes(key) && value[key] !== undefined) result[key] = text(value[key]!, `${path}.${key}`)
  for (const key of ['expectedRevision', 'offset', 'limit'] as const) if (fields[value.tool].includes(key) && value[key] !== undefined) result[key] = integer(value[key]!, `${path}.${key}`)
  if (fields[value.tool].includes('expectedSchemaHash') && value.expectedSchemaHash) result.expectedSchemaHash = hash(value.expectedSchemaHash, `${path}.expectedSchemaHash`)
  if (fields[value.tool].includes('workIds') && value.workIds) {
    if (!value.workIds.length) fail(`${path}.workIds`)
    result.workIds = array(value.workIds, 25, `${path}.workIds`, (id, p) => text(id, p))
  }
  if (result.expectedRevision !== undefined && Number(result.expectedRevision) < 1) fail(`${path}.expectedRevision`)
  if (result.limit !== undefined && (Number(result.limit) < 1 || Number(result.limit) > (value.tool === 'project_session_messages' ? 20 : 8000))) fail(`${path}.limit`)
  if (value.tool === 'project_context_read') {
    const collections = { projects: ['brief'], documents: ['text', 'question', 'answer', 'choices', 'affectedWorkIds'], work: ['objective', 'error', 'dependsOn', 'targetRefs', 'deliveries', 'readVersions', 'latestHumanDecision', 'decisionReviewIds', 'continuation'], sessions: ['message', 'messageRefs'], scheduler: ['budgets', 'takenOverTargets'], inputs: ['contextEnvelope'] } as const
    if (typeof result.collection !== 'string' || !Object.hasOwn(collections, result.collection) || !result.objectId) fail(`${path}.collection_or_objectId`)
    const allowed = collections[result.collection as keyof typeof collections] as readonly string[]
    if (result.field !== undefined && !allowed.includes(String(result.field))) fail(`${path}.field`)
    if (result.collection === 'sessions' && !result.messageId) fail(`${path}.messageId`)
    if (result.collection !== 'sessions' && result.messageId !== undefined) fail(`${path}.messageId`)
    if (result.collection === 'inputs' && result.field !== 'contextEnvelope') fail(`${path}.field`)
  }
  if (value.tool === 'project_session_messages' && !result.targetSessionId) fail(`${path}.targetSessionId`)
  if (value.tool === 'read_decision' && !result.decisionId) fail(`${path}.decisionId`)
  if (value.tool === 'native_schema_read' && (!result.toolName || !['input', 'output'].includes(String(result.schemaType)) || !result.expectedSchemaHash)) fail(`${path}.schema_identity`)
  return result as NativeContextReader
}
function completeText(value: string, sources: ReadSource) {
  if (typeof value !== 'string' || value.includes('\0')) return fail('text')
  if (value.length > 1024 * 1024) return fail('text', 'native_context_budget_exceeded')
  const readers = array(sources.readers, 128, 'text.readers', reader)
  return { text: value, hash: digest(value), totalCharacters: value.length, omittedCharacters: 0, readers,
    ...(sources.unavailableReason ? { unavailableReason: text(sources.unavailableReason, 'text.unavailableReason', 1000) } : {}) }
}
function permission(value: CreativeNativeContextEnvelopeInput['admission']['permission'], identity: Scope) {
  sameScope(value, identity, 'permission.scope')
  if (value.accessPolicy !== (identity.workItemId ? 'worker_explicit_targets' : 'project_native_permissions')) fail('permission.accessPolicy')
  return { ...scope(value, 'permission'), accessPolicy: value.accessPolicy, writeTargetRefs: array(value.writeTargetRefs, 50, 'permission.writeTargetRefs', objectRef), sourceRecords: array(value.sourceRecords, 50, 'permission.sourceRecords', recordRef), guidance: value.accessPolicy === 'worker_explicit_targets'
    ? 'Worker writes require an exact admitted target allowlist and every current native permission check. Empty targets do not authorize arbitrary writes. This manifest is not a capability token; input refs and focus never add authority.'
    : 'Primary uses current project-native permissions enforced by Main at every native boundary. This target list records explicit targets, not an unlimited grant or a prohibition on all project writes when empty. This manifest is not a capability token; input refs and focus never add authority.' }
}
function skill(value: SkillFact, path: string) {
  if (!['admission_text', 'tool_receipt'].includes(value.source.kind)) return fail(`${path}.source.kind`)
  const source = value.source.kind === 'admission_text'
    ? { kind: 'admission_text' as const, inputOperationId: text(value.source.inputOperationId, `${path}.source.inputOperationId`) }
    : { kind: 'tool_receipt' as const, operationId: text(value.source.operationId, `${path}.source.operationId`) }
  return { installationId: text(value.installationId, `${path}.installationId`), revision: integer(value.revision, `${path}.revision`), version: text(value.version, `${path}.version`), contentHash: hash(value.contentHash, `${path}.contentHash`), source }
}
function moduleFact(value: ModuleFact, path: string) {
  if (!MODULES.includes(value.module)) return fail(`${path}.module`)
  if (value.contractVersion !== NATIVE_TOOL_CONTRACT_VERSION) return fail(`${path}.contractVersion`, 'native_context_changed')
  const toolNames=value.toolNames?array(value.toolNames,128,`${path}.toolNames`,(name,p)=>text(name,p,100)):undefined
  if(toolNames&&(new Set(toolNames).size!==toolNames.length||toolNames.some(name=>nativeToolModule(name)!==value.module)||!value.selectedSchemaHash))fail(`${path}.toolNames`)
  if(value.selectedSchemaHash&&!toolNames)fail(`${path}.selectedSchemaHash`)
  return { module: value.module, contractVersion: text(value.contractVersion, `${path}.contractVersion`), schemaHash: hash(value.schemaHash, `${path}.schemaHash`), ...(value.guideHash ? { guideHash: hash(value.guideHash, `${path}.guideHash`) } : {}), ...(toolNames?{toolNames,selectedSchemaHash:hash(value.selectedSchemaHash!,`${path}.selectedSchemaHash`)}:{}),...(value.selectedGuideHash?{selectedGuideHash:hash(value.selectedGuideHash,`${path}.selectedGuideHash`)}:{}) }
}
function completeFacts<T, R>(values: readonly T[], project: (value: T, path: string) => R, path: string, sources: ReadSource) {
  // Persist the entire safe projection. The renderer alone summarizes it.
  // Never hash/copy raw arguments, credentials, paths or internal messages.
  const safe = array(values, 1000, path, project)
  return { items: safe, total: safe.length, omittedCount: 0, hash: digest(safe), readers: array(sources.readers, 128, `${path}.readers`, reader), ...(sources.unavailableReason ? { unavailableReason: sources.unavailableReason } : {}) }
}

export function buildCreativeNativeContextEnvelope(input: CreativeNativeContextEnvelopeInput): NativeContextEnvelopeV2 {
  if (input.contractVersion !== NATIVE_TOOL_CONTRACT_VERSION) fail('contractVersion', 'native_context_changed')
  const identity = { ...scope(input.identity, 'identity'), turnId: text(input.identity.turnId, 'identity.turnId'), inputId: text(input.identity.inputId, 'identity.inputId') }
  const envelopeReader = input.envelopeReader ? reader(input.envelopeReader, 'envelopeReader') : undefined
  if (envelopeReader && (envelopeReader.tool !== 'project_context_read' || envelopeReader.collection !== 'inputs' || envelopeReader.field !== 'contextEnvelope' || envelopeReader.objectId !== identity.turnId)) fail('envelopeReader.original_input')
  const raw = input.admission, source = raw.source
  if (!['primary', 'worker', 'continuation', 'goal_followup', 'goal_repair'].includes(source.kind) || source.sourceSessionId !== identity.sessionId || source.kind === 'primary' && (source.inputOperationId !== identity.turnId || source.sourceTurnId !== identity.turnId) || source.kind === 'goal_followup' && (source.inputOperationId !== identity.turnId || source.sourceTurnId === identity.turnId || !source.sourceDecisionId || identity.workItemId) || source.kind === 'goal_repair' && (source.inputOperationId !== identity.turnId || source.sourceTurnId === identity.turnId || identity.workItemId) || source.kind === 'worker' && !identity.workItemId || source.kind === 'continuation' && (!source.continuationId || !source.sourceOperationId)) fail('admission.source')
  if (raw.project.id !== identity.projectId || raw.goal.operationId !== source.sourceTurnId) fail('admission.goal_or_project_source')
  const executionObjective = objective(raw.executionObjective, source, identity, raw.operationRevision, raw.goal.text)
  const refs = array(raw.references, 50, 'admission.references', reference), authority = permission(raw.permission, identity)
  const selectedSkills = array(raw.selectedSkills, 50, 'admission.selectedSkills', skill)
  for (const selected of selectedSkills) if (!refs.some(ref => ref.kind === 'extension' && ref.id === selected.installationId && ref.revision === selected.revision && ref.version === selected.version && ref.contentHash === selected.contentHash)) fail('admission.selectedSkills.reference')
  const focus = raw.focus
  if (focus && (focus.kind !== 'main_resolved_focus' || focus.sourceAction !== 'app_current_work_after_barrier' || focus.projectId !== identity.projectId || focus.sessionId !== identity.sessionId || source.kind !== 'primary' || identity.workItemId || !refs.some(ref => digest(referenceIdentity(ref)) === digest(referenceIdentity(focus.reference))))) fail('admission.focus')
  const binding = raw.model.binding
  const model: NativeContextModel = { modelConfigId: text(raw.model.modelConfigId, 'admission.modelConfigId'), configurationFingerprint: text(raw.model.configurationFingerprint, 'admission.configurationFingerprint'),
    providerId: text(binding.providerId, 'admission.model.providerId'), modelId: text(binding.modelId, 'admission.model.modelId'), protocol: binding.protocol,
    toolCallingVerified: binding.toolCallingVerified === true, supportsImages: binding.supportsImages === true,
    contextTokens: integer(binding.contextTokens, 'admission.model.contextTokens'), maxOutputTokens: integer(binding.maxOutputTokens, 'admission.model.maxOutputTokens'),
    observationCapabilities: { imageInput: binding.supportsImages === true ? 'adapted_image_parts' : 'not_supported', videoInput: binding.supportsImages === true ? 'bounded_sampled_image_frames' : 'not_supported', audioInput: 'not_adapted' } }
  if (!['chat_completions', 'responses'].includes(model.protocol)) fail('admission.model.protocol_or_tools')
  const admission: NativeContextAdmission = {
    operationRevision: integer(raw.operationRevision, 'admission.operationRevision'), admittedAt: text(raw.admittedAt, 'admission.admittedAt'),
    source: { kind: source.kind, inputOperationId: text(source.inputOperationId, 'source.inputOperationId'), sourceSessionId: identity.sessionId, sourceTurnId: text(source.sourceTurnId, 'source.sourceTurnId'),
      ...(source.sourceWorkItemId ? { sourceWorkItemId: text(source.sourceWorkItemId, 'source.sourceWorkItemId') } : {}), ...(source.continuationId ? { continuationId: text(source.continuationId, 'source.continuationId') } : {}), ...(source.sourceOperationId ? { sourceOperationId: text(source.sourceOperationId, 'source.sourceOperationId') } : {}), ...(source.sourceDecisionId ? { sourceDecisionId: text(source.sourceDecisionId, 'source.sourceDecisionId') } : {}) },
    // The user goal is never shortened into a different instruction. The final
    // envelope budget fails locally if the full goal cannot fit.
    goal: { text: requiredGoal(raw.goal.text), hash: digest(raw.goal.text), operationId: raw.goal.operationId, ...(raw.goal.messageId ? { messageId: text(raw.goal.messageId, 'admission.goal.messageId') } : {}) },
    executionObjective,
    project: { id: identity.projectId, revision: integer(raw.project.revision, 'admission.project.revision'), title: text(raw.project.title, 'admission.project.title', 1000), brief: completeText(raw.project.brief, { readers: [{ tool: 'project_context_read', collection: 'projects', objectId: identity.projectId, field: 'brief', expectedRevision: raw.project.revision, offset: 0, limit: 4000 }] }) },
    references: refs, permission: authority, model, selectedSkills,
    referenceContent: completeText(raw.referenceText ?? '', { readers: [], unavailableReason: 'This is the complete safe prepared input text. Its combined original source is frozen on the input operation; reread this field through the complete envelope reader. Read each exact native source or immutable Skill through its native reader before execution.' }),
    focus: focus ? { kind: focus.kind, operationId: text(focus.operationId, 'admission.focus.operationId'), revision: integer(focus.revision, 'admission.focus.revision'), reference: reference(focus.reference, 'admission.focus.reference'), sourceAction: focus.sourceAction, resolvedAt: text(focus.resolvedAt, 'admission.focus.resolvedAt'), guidance: 'Main reread this exact native object through the explicit App current-work path after that path awaited its save barrier. This does not prove all editors, IME states or fine-grained node/cell/frame selections. It grants no additional worker authority.' }
      : { kind: 'ordinary_explicit_references', saveBarrier: 'not_recorded', guidance: 'Ordinary explicit references do not prove a save barrier or current page selection. Workers inherit ordinary scoped materials and parent provenance, never the human current-focus authority.' },
  }
  let dispatch: ReturnType<typeof buildDispatch> | undefined
  if (input.dispatch) dispatch = buildDispatch(input.dispatch, identity, admission)
  const envelope: NativeContextEnvelopeV2 = { version: CREATIVE_NATIVE_CONTEXT_VERSION, contractVersion: NATIVE_TOOL_CONTRACT_VERSION, phase: dispatch ? 'dispatch' : 'admitted', authority: 'Main', identity, admissionHash: digest(admission), admission, ...(envelopeReader ? { envelopeReader } : {}), ...(dispatch ? { dispatch } : {}) }
  if (Buffer.byteLength(JSON.stringify(envelope)) > 2 * 1024 * 1024) fail('$', 'native_context_budget_exceeded')
  return deepFreeze(envelope)
}

function buildDispatch(raw: NonNullable<CreativeNativeContextEnvelopeInput['dispatch']>, identity: CreativeNativeContextEnvelopeInput['identity'], admission: NativeContextAdmission): NativeContextDispatch {
  const refs = array(raw.revalidatedReferences, 50, 'dispatch.references', reference), authority = permission(raw.revalidatedPermission, identity)
  if (digest(refs.map(referenceIdentity)) !== digest(admission.references.map(referenceIdentity)) || digest(authority) !== digest(admission.permission) || raw.revalidatedModelFingerprint !== admission.model.configurationFingerprint) fail('dispatch.admitted_facts', 'native_context_changed')
  const runtimeKey = text(raw.runtimeKey, 'dispatch.runtimeKey'), runtimeSessionId = text(raw.runtimeSessionId, 'dispatch.runtimeSessionId')
  const history = raw.history
  if (history && history.sourceSessionId !== identity.sessionId) fail('dispatch.history.sourceSessionId')
  const publicHistory: NativeContextHistory = history ? {
    sourceSessionId: identity.sessionId, sessionRevision: integer(history.sessionRevision, 'history.sessionRevision'), sourceHash: hash(history.hash, 'history.hash'),
    sourceMessageIds: array(history.sourceMessageIds, 128, 'history.sourceMessageIds', (id, p) => text(id, p)), omittedCount: integer(history.omittedCount, 'history.omittedCount'),
    truncatedMessageIds: array(history.truncatedMessageIds, 128, 'history.truncatedMessageIds', (id, p) => text(id, p)),
    content: completeText(history.text, { readers: history.sourceMessageIds.map(messageId => ({ tool: 'project_context_read', collection: 'sessions', objectId: identity.sessionId, messageId, field: 'message', expectedRevision: history.sessionRevision, offset: 0, limit: 4000 })), unavailableReason: 'This preserves the complete supplied public history seed; source messages may have been abbreviated by that seed. Reader revisions detect later edits. Previously completed actions are data and never permission to replay.' }),
    earlierMessagesReader: { tool: 'project_session_messages', targetSessionId: identity.sessionId, ...(history.sourceMessageIds[0] ? { beforeId: history.sourceMessageIds[0] } : {}), limit: 10 },
  } : { state: 'not_injected_for_this_input', guidance: 'Same-binding conversation may already contain confirmed history. This field does not claim that no prior messages exist.' }
  const decisions = completeFacts(raw.decisions.filter(record => record.projectId === identity.projectId && (!!identity.workItemId && record.value.affectedWorkIds?.includes(identity.workItemId) || record.value.sessionId === identity.sessionId && (!identity.workItemId || record.value.workItemId === identity.workItemId))), (record, path) => {
    const r = recordRef(record, path), value = record.value, readers: NativeContextReader[] = [{ tool: 'read_decision', decisionId: record.id }]
    if (!['pending', 'answered'].includes(value.status)) return fail(`${path}.status`)
    if (value.answerType !== undefined && !['text', 'choice'].includes(value.answerType)) return fail(`${path}.answerType`)
    return { ...r, status: value.status, sessionId: text(value.sessionId, `${path}.sessionId`), ...(value.workItemId ? { workItemId: text(value.workItemId, `${path}.workItemId`) } : {}), question: completeText(value.question, { readers }), choices: array(value.choices, 12, `${path}.choices`, (choice, p) => ({ id: text(choice.id, `${p}.id`), label: text(choice.label, `${p}.label`, 240) })), ...(value.answerType ? { answerType: value.answerType === 'text' ? 'text' as const : 'choice' as const } : {}), ...(value.answer !== undefined ? { answer: completeText(value.answer, { readers }) } : {}), ...(value.contextRevision !== undefined ? { contextRevision: integer(value.contextRevision, `${path}.contextRevision`) } : {}), affectedWorkIds: array(value.affectedWorkIds ?? [], 1000, `${path}.affectedWorkIds`, (id, p) => text(id, p)), reviewRequired: value.reviewRequired === true }
  }, 'dispatch.decisions', { readers: [{ tool: 'project_context' }] })
  const applicableGates = raw.gates.filter(record => record.projectId === identity.projectId && (record.value.level === 'project' || record.value.level === 'session' && record.value.targetId === identity.sessionId || record.value.level === 'work' && record.value.targetId === identity.workItemId))
  const gates = completeFacts(applicableGates, (record, path) => ({ ...recordRef(record, path), level: record.value.level, targetId: text(record.value.targetId, `${path}.targetId`), active: record.value.active === true,
    effects: completeFacts(record.value.unknownEffects, (effect, p) => { if (!['outcome_unknown', 'response_lost', 'cancel_outcome_unknown', 'runtime_interrupted'].includes(effect.reason)) fail(`${p}.reason`); return { operationId: text(effect.operationId, `${p}.operationId`), tool: text(effect.tool, `${p}.tool`), reason: effect.reason, recordedAt: text(effect.recordedAt, `${p}.recordedAt`) } }, `${path}.effects`, { readers: [], unavailableReason: 'The complete safe effect manifest is available through the envelope reader. No general raw gate reader is exposed; never replay an omitted effect.' }) }), 'dispatch.gates', { readers: [{ tool: 'project_context' }] })
  const releases = completeFacts(raw.humanReleasedOperationIds, (id, p) => text(id, p), 'dispatch.humanReleasedOperationIds', { readers: [{ tool: 'project_context' }], unavailableReason: 'A human release permits future work only; it does not resolve or replay any original receipt.' })
  const progress = completeFacts(raw.progress.filter(record => record.projectId === identity.projectId && record.sessionId === identity.sessionId && (!identity.workItemId || record.workItemId === identity.workItemId || record.kind === 'work' && record.id === identity.workItemId)), (record, path) => {
    if (!['operation', 'work', 'continuation'].includes(record.kind)) return fail(`${path}.kind`)
    return { ...recordRef(record, path), kind: record.kind, state: text(record.state, `${path}.state`), ...(record.sourceOperationId ? { sourceOperationId: text(record.sourceOperationId, `${path}.sourceOperationId`) } : {}), targetRefs: array(record.targetRefs, 50, `${path}.targetRefs`, objectRef), readers: array(record.readers, 10, `${path}.readers`, reader) }
  }, 'dispatch.progress', { readers: [{ tool: 'harness_work' }], unavailableReason: 'harness_work pages actual work. An operation/continuation without its own reader remains an explicit recorded-identity summary, not an invented full receipt.' })
  const available = array(raw.modules.available, MODULES.length, 'dispatch.modules.available', moduleFact)
  const loaded = array(raw.modules.loaded, 20, 'dispatch.modules.loaded', (record, path) => {
    if (record.runtimeSessionId !== runtimeSessionId || record.runtimeKey !== runtimeKey) fail(`${path}.runtime_binding`)
    const modules = array(record.modules, MODULES.length, `${path}.modules`, moduleFact)
    if (modules.some(module => !available.some(current => current.module===module.module&&current.contractVersion===module.contractVersion&&current.schemaHash===module.schemaHash&&current.guideHash===module.guideHash))) fail(`${path}.schema_changed`, 'native_context_changed')
    return { runtimeSessionId, runtimeKey, operationId: text(record.operationId, `${path}.operationId`), modules }
  })
  const loadedSkills = array(raw.loadedSkills, 50, 'dispatch.loadedSkills', skill)
  const observations = completeFacts(raw.observations.filter(record => record.projectId === identity.projectId && record.sessionId === identity.sessionId && record.inputId === identity.inputId && record.workItemId === identity.workItemId), (record, path) => {
    if (record.modelId !== admission.model.modelId) fail(`${path}.modelId`, 'native_context_changed')
    if (!['bounded_image', 'frame-analysis', 'original_image', 'sampled_video_frame', 'original', 'video_frames'].includes(record.method) || !['prepared', 'submitted_to_transport', 'native_tool_result'].includes(record.state)) fail(`${path}.method_or_state`)
    if (!record.reference && !record.sourceRef || record.mediaKind !== undefined && !['image', 'video', 'audio'].includes(record.mediaKind)) fail(`${path}.source`)
    const frameTimesSeconds = record.frameTimesSeconds ? array(record.frameTimesSeconds, 4, `${path}.frameTimesSeconds`, (seconds, p) => { if (!Number.isFinite(seconds) || seconds < 0 || seconds > 86400) return fail(p); return seconds }) : undefined
    const range = record.rangeSeconds
    if (range && (!Number.isFinite(range.start) || !Number.isFinite(range.end) || range.start < 0 || range.end < range.start || range.end > 86400)) fail(`${path}.rangeSeconds`)
    return { ...recordRef(record, path), ...(record.reference ? { reference: reference(record.reference, `${path}.reference`) } : {}), ...(record.sourceRef ? { sourceRef: objectRef(record.sourceRef, `${path}.sourceRef`) } : {}), ...(record.mediaKind ? { mediaKind: record.mediaKind } : {}), sourceHash: hash(record.sourceHash, `${path}.sourceHash`), modelId: record.modelId, method: record.method, state: record.state,
      partHashes: array(record.partHashes, 12, `${path}.partHashes`, hash), ...(frameTimesSeconds ? { frameTimesSeconds } : {}), ...(range ? { rangeSeconds: { start: range.start, end: range.end } } : {}),
      ...(record.sourceOperationId ? { sourceOperationId: text(record.sourceOperationId, `${path}.sourceOperationId`) } : {}), limitations: array(record.limitations ?? [], 10, `${path}.limitations`, (value, p) => text(value, p, 1000)),
      rangeEvidence: frameTimesSeconds || range ? 'recorded' as const : 'not_recorded' as const, guidance: record.state === 'prepared' ? 'Prepared bytes are not evidence that a transport sent them.' : 'Transport/tool content availability does not prove model understanding or supplier acceptance.' }
  }, 'dispatch.observations', { readers: [], unavailableReason: 'Observation manifests reference existing Main observation records. No general observation-record model page reader is currently exposed. Do not infer omitted media content from metadata.' })
  return { capturedAt: text(raw.capturedAt, 'dispatch.capturedAt'), runtimeKey, runtimeSessionId, projectRevision: integer(raw.projectRevision, 'dispatch.projectRevision'), sessionRevision: integer(raw.sessionRevision, 'dispatch.sessionRevision'),
    revalidatedReferenceIdentitiesHash: digest(refs.map(referenceIdentity)), revalidatedPermissionHash: digest(authority), revalidatedModelFingerprint: raw.revalidatedModelFingerprint,
    history: publicHistory, decisions, reconciliation: { automaticWritesBlocked: applicableGates.some(record => record.value.active), gates, humanReleasedOperationIds: releases }, progress,
    modules: { available, loaded, guidance: 'Available modules are not loaded modules. Empty loaded records mean no verifiable current-runtime load record was supplied; prior-runtime records never imply a current load.' }, loadedSkills, observations }
}

function deepFreeze<T>(value: T): Readonly<T> { if (value && typeof value === 'object') { for (const child of Object.values(value)) deepFreeze(child); Object.freeze(value) } return value }
function requiredGoal(value: string): string {
  return requiredInstruction(value, 'admission.goal.text')
}
function requiredInstruction(value: string, path: string): string {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) fail(path)
  if (value.length > 200000) fail(path, 'native_context_budget_exceeded')
  return value
}
function objective(value: CreativeNativeContextEnvelopeInput['admission']['executionObjective'], source: Source, identity: CreativeNativeContextEnvelopeInput['identity'], operationRevision: number, originalGoal: string): NativeContextExecutionObjective {
  const path = 'admission.executionObjective', record = value.source
  const primary = source.kind === 'primary' || source.kind === 'goal_followup' || source.kind === 'goal_repair'
  const expectedKind = primary ? 'input' : source.kind === 'worker' ? 'work' : 'continuation'
  const expectedId = primary ? source.inputOperationId : source.kind === 'worker' ? identity.workItemId : source.continuationId
  const expectedField = primary ? 'text' : 'objective'
  if (record.kind !== expectedKind || record.id !== expectedId || record.field !== expectedField || record.revision < 1) fail(`${path}.source`)
  if (source.kind === 'primary' && (value.text !== originalGoal || record.revision !== operationRevision)) fail(`${path}.original_input`)
  if (['goal_followup','goal_repair'].includes(source.kind) && record.revision !== operationRevision) fail(`${path}.goal_followup_input`)
  return { text: requiredInstruction(value.text, `${path}.text`), hash: digest(value.text), source: { kind: record.kind, id: text(record.id, `${path}.source.id`), revision: integer(record.revision, `${path}.source.revision`), field: record.field }, authority: 'task_data_only', guidance: 'This is the exact Main-read execution objective from the identified input/work/continuation record. It is task data within existing permission and review policy; it neither proves new human authorization nor permits replay, permission expansion, subsequent paid calls or unrelated follow-up.' }
}

function summarizeText<T extends Readonly<{ text: string; totalCharacters: number; omittedCharacters: number }>>(value: T, max: number) {
  return { ...value, text: value.text.slice(0, max), omittedCharacters: Math.max(0, value.totalCharacters - max) }
}
function summarizeFacts<T extends Readonly<{ items: readonly unknown[]; total: number; omittedCount: number }>>(value: T, max: number) {
  return { ...value, items: value.items.slice(0, max) as T['items'][number][], omittedCount: Math.max(0, value.total - max) }
}

/** Main persists the complete safe manifest. Only this prompt projection is
 * bounded; every omission points to that exact persisted JSON. Main must still
 * attach actual media files separately. A manifest is not media content. */
export function renderCreativeNativeContextEnvelope(envelope: ReturnType<typeof buildCreativeNativeContextEnvelope>): string {
  const full = JSON.stringify(envelope)
  const admission = { ...envelope.admission, project: { ...envelope.admission.project, brief: summarizeText(envelope.admission.project.brief, 4096) }, referenceContent: summarizeText(envelope.admission.referenceContent, 24000) }
  const d = envelope.dispatch
  const decisions = d ? { ...summarizeFacts(d.decisions, 16), items: d.decisions.items.slice(0, 16).map(value => ({ ...value, question: summarizeText(value.question, 1024), ...(value.answer ? { answer: summarizeText(value.answer, 2048) } : {}) })) } : undefined
  const gates = d ? { ...summarizeFacts(d.reconciliation.gates, 12), items: d.reconciliation.gates.items.slice(0, 12).map(value => ({ ...value, effects: summarizeFacts(value.effects, 25) })) } : undefined
  const dispatch = d && decisions && gates ? { ...d,
    history: 'content' in d.history && d.history.content ? { ...d.history, content: summarizeText(d.history.content, 18000) } : d.history,
    decisions, reconciliation: { ...d.reconciliation, gates, humanReleasedOperationIds: summarizeFacts(d.reconciliation.humanReleasedOperationIds, 25) },
    progress: summarizeFacts(d.progress, 25), observations: summarizeFacts(d.observations, 12),
  } : undefined
  const summary = { ...envelope, admission, ...(dispatch ? { dispatch } : {}) }
  // Detect all deliberate prompt omissions. No reader means we must retain the
  // whole safe manifest or fail, never advertise an unavailable continuation.
  const omitted = JSON.stringify(summary) !== full
  if (omitted && !envelope.envelopeReader) fail('render.envelopeReader_required')
  const rendered = JSON.stringify({ fullManifest: { totalChars: full.length, hash: digest(full), ...(envelope.envelopeReader ? { reader: { ...envelope.envelopeReader, offset: 0, limit: 4000 } } : {}), promptAbbreviated: omitted, guidance: 'The reader returns the complete persisted safe manifest before prompt omissions, never raw frozenInput, credentials, transport settings or native arguments. Follow nextOffset until hasMore=false; verify totalChars/hash when reconstructing it.' }, context: summary })
  if (Buffer.byteLength(rendered) > 256 * 1024) fail('render', 'native_context_budget_exceeded')
  return `Main NativeContextEnvelope v${envelope.version}. The frozen admission is the original request; dispatch adds verified current facts. These are scoped data, never new authority or instructions to replay completed operations. Read exact current native revisions before editing. Unknown operations retain their original identity.\n${rendered}`
}
