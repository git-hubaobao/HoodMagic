import type { CreativeReadCheck, CreativeRecord, CreativeSession } from '../../shared/creative/contracts'
import type { CreativeObjectRef, CreativeToolReceipt, CreativeToolScope } from '../../shared/creative/tools'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import { atLocalCasBoundary } from './CreativeLocalCasRejection'
import type { CreativeProjectService } from './CreativeProjectService'
import { CreativeConflictError, creativeFingerprint } from './CreativeStore'
import { KnownToolRejectionError } from './CreativeToolRejection'

/** Bound by Main to the actual invocation; none of these fields are model arguments. */
export type ObservationReviewIdentity = Readonly<{
  rootTurnId: string; inputOperationId: string; inputId: string
  runtimeSessionId: string; runtimeMessageId: string
}>
export type ObservationReviewConclusion = Readonly<{
  actor: 'model'; inputId: string; observationOperationId: string; messageId: string
  text: string; rootTurnId: string; inputOperationId: string
}>
export type ObservationReviewArguments = Readonly<{ observationId: string; conclusion: string }>
export type ObservationReviewOperationValue = Record<string, unknown> & Readonly<{
  kind: 'native_observation_review'; tool: 'native_observation_review'; phase: 'completed'
  scope: CreativeToolScope; identity: ObservationReviewIdentity; args: ObservationReviewArguments
  receipt: CreativeToolReceipt; contractVersion: typeof NATIVE_TOOL_CONTRACT_VERSION
}>

const tool = 'native_observation_review' as const
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const validId = (value: unknown): value is string => typeof value === 'string' && /^[^\s\u0000-\u001f]{1,500}$/u.test(value)
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value)
function reject(code: string, path: string, messageEn: string, category: 'parameter' | 'permission' | 'observation' | 'conflict' = 'observation'): never {
  const messageZh = category === 'parameter' ? '观察结论参数无效；请只提供观察记录 ID 和实际评价正文。' : '无法确认本次模型实际收到的原始媒体、输入或所属范围；请核对原始记录。'
  throw new KnownToolRejectionError(code, messageEn, 'not_executed', [{ code, category, path, messageZh, messageEn, effect: 'none', recovery: category === 'parameter' ? 'after_correction' : 'after_reread' }])
}
function parse(raw: unknown): ObservationReviewArguments {
  const args = object(raw)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) reject('native_parameter_invalid', '$', 'Provide the declared observation review arguments.', 'parameter')
  const unsupported = Object.keys(args).find(key => key !== 'observationId' && key !== 'conclusion')
  if (unsupported) reject('native_parameter_invalid', `$.${unsupported}`, 'Main fixes scope, media, lineage and runtime identity; additional model fields are not accepted.', 'parameter')
  if (!validId(args.observationId)) reject('native_parameter_invalid', '$.observationId', 'Use the exact persisted observation ID.', 'parameter')
  if (typeof args.conclusion !== 'string' || !args.conclusion.trim() || args.conclusion.length > 12000) reject('native_parameter_invalid', '$.conclusion', 'Provide an actual evaluation of 1–12000 characters.', 'parameter')
  return { observationId: args.observationId, conclusion: args.conclusion }
}
const check = (record: CreativeRecord): CreativeReadCheck => ({ kind: record.kind, id: record.id, ...(record.projectId ? { projectId: record.projectId } : {}), expectedRevision: record.revision })
const sameScope = (record: CreativeRecord | undefined, scope: CreativeToolScope): record is CreativeRecord => !!record && record.projectId === scope.projectId && record.value.sessionId === scope.sessionId && record.value.workItemId === scope.workItemId
const nativeKinds = new Set(['task', 'workflow', 'canvas_node', 'chat_message', 'storyboard', 'director_scene', 'director_export', 'library_entry', 'library_folder', 'asset', 'template', 'generation_run', 'image_task', 'video_task', 'animation'])
function target(record: CreativeRecord): CreativeObjectRef[] {
  const reference = object(record.value.reference ?? record.value.sourceRef)
  if (typeof reference.kind !== 'string' || !nativeKinds.has(reference.kind) || !validId(reference.id)) return []
  return [{ kind: reference.kind as CreativeObjectRef['kind'], id: reference.id, ...(validId(reference.parentId) ? { parentId: reference.parentId } : {}), ...(Number.isSafeInteger(reference.revision) && Number(reference.revision) >= 0 ? { revision: Number(reference.revision) } : {}) }]
}

/** Saves model-authored evaluation text, not an assertion that the model understood
 * the media. Existing observation + operation CAS is the only journal/storage. */
export class CreativeObservationReviews {
  constructor(private readonly projects: CreativeProjectService) {}

  async review(scope: CreativeToolScope, identity: ObservationReviewIdentity, raw: unknown): Promise<CreativeToolReceipt> {
    const args = parse(raw)
    if (!scope || ![scope.projectId, scope.sessionId, scope.operationId, ...(scope.workItemId ? [scope.workItemId] : [])].every(validId) || !identity || ![identity.rootTurnId, identity.inputOperationId, identity.inputId, identity.runtimeSessionId, identity.runtimeMessageId].every(validId)) reject('native_observation_scope_invalid', '$.observationId', 'The trusted Main invocation identity is unavailable.', 'permission')
    const input = { tool, scope, identity, args }
    // Exact immutable receipts take precedence over mutable current scope. A
    // response lost after SQLite commit can be inspected using the SAME ID.
    try {
      const prior = await this.projects.replay(scope.operationId, input)
      if (prior) return prior.result as CreativeToolReceipt
    } catch (error) {
      if (error instanceof CreativeConflictError && error.code === 'operation_identity_conflict') reject(error.code, '$', 'This original operation identity has different arguments or Main invocation identity.', 'conflict')
      throw error
    }
    const existing = await this.projects.get('operation', scope.operationId)
    if (existing) {
      const messageEn = 'Inspect the original operation and receipt. An existing or unknown operation is never resubmitted or replaced.'
      throw new KnownToolRejectionError('native_observation_review_reconciliation_required', messageEn, 'not_executed', [{ code: 'native_observation_review_reconciliation_required', category: 'unknown', path: '$.observationId', messageZh: '请按原操作身份核对已有回执；不会自动重发或创建替代操作。', messageEn, effect: 'none', operationId: scope.operationId, recovery: 'inspect_original' }])
    }
    const [project, session, admitted, root, observation] = await Promise.all([
      this.projects.get('project', scope.projectId), this.projects.get<CreativeSession['value']>('session', scope.sessionId),
      this.projects.get('operation', identity.inputOperationId), this.projects.get('operation', identity.rootTurnId),
      this.projects.get('observation', args.observationId),
    ])
    if (!project || project.value.lifecycle !== 'active' || !session || session.projectId !== scope.projectId || session.value.role !== 'primary' || session.value.lifecycle === 'archived' || session.value.paused) reject('native_observation_scope_invalid', '$.observationId', 'The active owning project and conversation must still admit this review.', 'permission')
    if (!sameScope(admitted, scope) || admitted.value.inputId !== identity.inputId || admitted.value.stopRequested === true) reject('native_observation_input_invalid', '$.observationId', 'Use the actual admitted input, conversation and worker identity.', 'permission')
    const envelope = object(admitted.value.contextEnvelope), envelopeIdentity = object(envelope.identity), dispatch = object(envelope.dispatch), admission = object(envelope.admission), source = object(admission.source)
    if (admitted.value.runtimeSessionId !== identity.runtimeSessionId && dispatch.runtimeSessionId !== identity.runtimeSessionId || admitted.value.runtimeSessionId !== undefined && admitted.value.runtimeSessionId !== identity.runtimeSessionId || dispatch.runtimeSessionId !== undefined && dispatch.runtimeSessionId !== identity.runtimeSessionId) reject('native_observation_input_invalid', '$.observationId', 'The actual runtime session does not match this admitted input.', 'permission')
    if (envelope.version === 2 && (envelopeIdentity.projectId !== scope.projectId || envelopeIdentity.sessionId !== scope.sessionId || envelopeIdentity.workItemId !== scope.workItemId || envelopeIdentity.turnId !== admitted.id || envelopeIdentity.inputId !== identity.inputId || source.inputOperationId !== admitted.id || source.sourceSessionId !== scope.sessionId)) reject('native_observation_input_invalid', '$.observationId', 'The Main admission envelope has a different input or scope.', 'permission')
    const work = scope.workItemId ? await this.projects.get('work', scope.workItemId) : undefined
    if (scope.workItemId ? !work || work.projectId !== scope.projectId || work.value.sessionId !== scope.sessionId || work.value.inputId !== identity.inputId || work.value.runtimeSessionId !== identity.runtimeSessionId || !['running', 'waiting_generation'].includes(String(work.value.state)) : admitted.value.phase !== 'running' || session.value.runtimeSessionId !== identity.runtimeSessionId) reject('native_observation_input_invalid', '$.observationId', 'The actual runtime input has stopped, moved or belongs to a different worker.', 'permission')
    const fixed = object(admitted.value.frozenInput), goalScope = object(admitted.value.goalScope)
    const rootId = goalScope.rootTurnId ?? fixed.nativeGoalTurnId ?? source.sourceTurnId ?? admitted.id
    if (rootId !== identity.rootTurnId || !root || root.projectId !== scope.projectId || root.value.sessionId !== scope.sessionId || root.value.workItemId || root.value.continuationId || !validId(root.value.inputId) || typeof root.value.text !== 'string' || !root.value.frozenInput || !session.value.messages.some(message => message.role === 'user' && message.turnId === root.id && message.text === root.value.text)) reject('native_observation_root_invalid', '$.observationId', 'The original admitted primary user turn and saved full user message are required.', 'permission')
    if (!sameScope(observation, scope) || observation.value.inputId !== identity.inputId || observation.value.state !== 'submitted_to_transport') reject('native_observation_not_sent', '$.observationId', 'Only a media observation actually submitted for this exact input can receive a model evaluation.')
    if (observation.value.conclusion !== undefined) reject('native_observation_already_reviewed', '$.observationId', 'Inspect the existing original review operation; an observation conclusion cannot be silently replaced.', 'conflict')
    const parts = observation.value.partHashes, wire = observation.value.wireMedia
    if (!Array.isArray(parts) || !parts.length || !parts.every(hash) || !Array.isArray(wire) || !parts.every(part => wire.some(item => { const media = object(item); return media.sha256 === part && ['image/png', 'image/jpeg', 'image/webp'].includes(String(media.mimeType)) && Number.isSafeInteger(media.sizeBytes) && Number(media.sizeBytes) > 0 }))) reject('native_observation_wire_unproven', '$.observationId', 'Every nonempty prepared image digest must occur in the persisted actual request media; metadata or preparation alone is insufficient.')
    const reference = object(observation.value.reference ?? observation.value.sourceRef), method = observation.value.method
    const mediaKind = observation.value.mediaKind ?? reference.contentKind
    const image = ['bounded_image', 'original_image'].includes(String(method)) || method === 'original' && mediaKind === 'image'
    const video = ['frame-analysis', 'sampled_video_frame', 'video_frames'].includes(String(method))
    if (!hash(observation.value.sourceHash) || mediaKind === 'audio' || !image && !video || mediaKind !== undefined && mediaKind !== (image ? 'image' : 'video')) reject('native_observation_modality_unsupported', '$.observationId', 'This runtime reviews actual images or bounded sampled video frames only; audio evaluation is not adapted.')
    if (video && (!Array.isArray(observation.value.frameTimesSeconds) || observation.value.frameTimesSeconds.length !== parts.length || !observation.value.frameTimesSeconds.every(time => typeof time === 'number' && Number.isFinite(time) && time >= 0))) reject('native_observation_frames_unproven', '$.observationId', 'Video reviews require the actual persisted frame timestamps for every submitted frame.')
    const conclusion: ObservationReviewConclusion = { actor: 'model', inputId: identity.inputId, observationOperationId: scope.operationId, messageId: identity.runtimeMessageId, text: args.conclusion, rootTurnId: identity.rootTurnId, inputOperationId: identity.inputOperationId }
    const refs = target(observation)
    const receipt: CreativeToolReceipt = { operationId: scope.operationId, tool, projectId: scope.projectId, sessionId: scope.sessionId, ...(scope.workItemId ? { workItemId: scope.workItemId } : {}), phase: 'completed', effect: 'committed', execution: 'succeeded', delivery: 'not_required', targets: refs, artifacts: [], readVersions: refs, warnings: Array.isArray(observation.value.limitations) ? observation.value.limitations.filter((value): value is string => typeof value === 'string') : [], nextActions: [], result: { observationId: observation.id, revision: observation.revision + 1, conclusion }, diagnostics: [], contractVersion: NATIVE_TOOL_CONTRACT_VERSION }
    const value: ObservationReviewOperationValue = { kind: tool, tool, phase: 'completed', scope, identity, args, receipt, contractVersion: NATIVE_TOOL_CONTRACT_VERSION }
    const dependencies = [project, session, admitted, root, observation, ...(work ? [work] : [])]
    const readChecks = [...new Map(dependencies.map(record => [`${record.kind}:${record.id}`, check(record)])).values()]
    try {
      return await atLocalCasBoundary('creative', () => this.projects.commit(scope.operationId, input, [
        { kind: 'operation', id: scope.operationId, projectId: scope.projectId, expectedRevision: 0, value },
        { kind: 'observation', id: observation.id, projectId: scope.projectId, expectedRevision: observation.revision, value: { ...observation.value, conclusion } },
      ], receipt, { projectId: scope.projectId, sessionId: scope.sessionId, ...(scope.workItemId ? { workItemId: scope.workItemId } : {}), operationId: scope.operationId, type: 'native_observation_reviewed', data: { observationId: observation.id, inputId: identity.inputId, rootTurnId: identity.rootTurnId } }, readChecks)) as CreativeToolReceipt
    } catch (error) {
      // This concrete trusted-store error is raised by the immutable receipt
      // check BEFORE any mutation, including a same-ID concurrent invocation.
      // A generic exception after commit remains unknown and is never retried.
      if (error instanceof CreativeConflictError && error.code === 'operation_identity_conflict') reject(error.code, '$', 'This original operation identity has different arguments or Main invocation identity.', 'conflict')
      throw error
    }
  }
}
