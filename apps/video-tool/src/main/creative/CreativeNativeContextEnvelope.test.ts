/** Context construction and prompt projection; runtime integration is separate. */
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import {
  buildCreativeNativeContextEnvelope as build,
  renderCreativeNativeContextEnvelope as render,
  type CreativeNativeContextEnvelopeInput as Input,
} from './CreativeNativeContextEnvelope'

const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const h = digest('fixture content')
type Dispatch = NonNullable<Input['dispatch']>
type Decision = Dispatch['decisions'][number]
type Gate = Dispatch['gates'][number]
type Observation = Dispatch['observations'][number]
function fixture(kind: 'primary' | 'worker' | 'continuation' = 'primary'): Input {
  const worker = kind === 'worker' ? { workItemId: 'work-one' } : {}
  const permission = { projectId: 'project-one', sessionId: 'session-one', ...worker, accessPolicy: kind === 'worker' ? 'worker_explicit_targets' as const : 'project_native_permissions' as const, writeTargetRefs: [{ kind: 'task' as const, id: 'task-one', revision: 3 }], sourceRecords: [{ id: 'link-one', revision: 2 }] }
  const references = [{ kind: 'object' as const, id: 'task-one', objectKind: 'canvas', revision: 3, contentHash: h }]
  return {
    contractVersion: NATIVE_TOOL_CONTRACT_VERSION,
    identity: { projectId: 'project-one', sessionId: 'session-one', turnId: kind === 'primary' ? 'turn-one' : `${kind}-turn-one`, inputId: 'input-one', ...worker },
    envelopeReader: { tool: 'project_context_read', collection: 'inputs', objectId: kind === 'primary' ? 'turn-one' : `${kind}-turn-one`, field: 'contextEnvelope', expectedRevision: 3, offset: 0, limit: 4000 },
    admission: {
      source: { kind, inputOperationId: kind === 'primary' ? 'turn-one' : `${kind}-turn-one`, sourceSessionId: 'session-one', sourceTurnId: 'turn-one', ...(kind === 'worker' ? { sourceWorkItemId: 'parent-work' } : {}), ...(kind === 'continuation' ? { continuationId: 'continuation-one', sourceOperationId: 'media-operation-one' } : {}) },
      operationRevision: 2, admittedAt: '2026-11-13T00:00:00.000Z',
      goal: { text: 'Create the requested native object and preserve its original intent.', operationId: 'turn-one', messageId: 'user-message-one' },
      executionObjective: { text: kind === 'primary' ? 'Create the requested native object and preserve its original intent.' : `Execute the exact ${kind} scoped step.`, source: { kind: kind === 'primary' ? 'input' : kind === 'worker' ? 'work' : 'continuation', id: kind === 'primary' ? 'turn-one' : kind === 'worker' ? 'work-one' : 'continuation-one', revision: 2, field: kind === 'primary' ? 'text' : 'objective' } },
      project: { id: 'project-one', revision: 2, title: 'Test project', brief: 'A short native brief.' },
      references, permission,
      model: { modelConfigId: 'model-config-one', configurationFingerprint: h, binding: { providerId: 'provider-one', modelId: 'local-model-one', protocol: 'chat_completions', toolCallingVerified: true, supportsImages: true, contextTokens: 32768, maxOutputTokens: 4096 } },
      referenceText: 'Main-prepared safe text.', selectedSkills: [],
    },
    dispatch: {
      capturedAt: '2026-11-13T00:00:01.000Z', runtimeKey: 'runtime-key-one', runtimeSessionId: 'runtime-session-one', projectRevision: 2, sessionRevision: 4,
      revalidatedReferences: references, revalidatedPermission: permission, revalidatedModelFingerprint: h,
      history: { sourceSessionId: 'session-one', sessionRevision: 4, sourceMessageIds: ['history-message'], omittedCount: 2, truncatedMessageIds: ['history-message'], hash: digest('full original history including omitted middle'), text: 'Bounded source history seed.' },
      decisions: [], gates: [], humanReleasedOperationIds: [], progress: [],
      modules: { available: [{ module: 'canvas', contractVersion: NATIVE_TOOL_CONTRACT_VERSION, schemaHash: h, guideHash: h }], loaded: [] },
      loadedSkills: [], observations: [],
    },
  }
}
function replaceDispatch(input: Input, patch: Partial<Dispatch>): Input { return { ...input, dispatch: { ...input.dispatch!, ...patch } } }
function record<T extends object>(id: string, value: T, projectId = 'project-one') {
  return { id, kind: 'document' as const, projectId, revision: 1, value, createdAt: '2026-11-13T00:00:00.000Z', updatedAt: '2026-11-13T00:00:00.000Z' }
}
function decision(id: string, sessionId = 'session-one', workItemId?: string): Decision {
  return record(id, { kind: 'decision' as const, sessionId, ...(workItemId ? { workItemId } : {}), status: 'pending' as const, question: 'Which native result should be adopted?', choices: [{ id: 'first', label: 'First' }, { id: 'second', label: 'Second' }], requestedByOperationId: `request-${id}` })
}
function gate(id: string, level: 'project' | 'session' | 'work', targetId: string): Gate {
  return record(id, { kind: 'effect_reconciliation_gate' as const, level, targetId, active: true, unknownEffects: [{ operationId: 'original-unknown', tool: 'canvas_image_generate', reason: 'response_lost' as const, recordedAt: '2026-11-13T00:00:00.000Z' }] })
}
function observation(patch: Partial<Observation> = {}): Observation {
  return { id: 'media-one', revision: 1, projectId: 'project-one', sessionId: 'session-one', inputId: 'input-one', modelId: 'local-model-one', reference: fixture().admission.references[0]!, sourceHash: h, method: 'frame-analysis', state: 'prepared', partHashes: [h], ...patch }
}
function rendered(input: Input) {
  const full = build(input), prompt = render(full)
  return { full, prompt, wire: JSON.parse(prompt.slice(prompt.indexOf('\n') + 1)) }
}

describe('review draft Main context envelope', () => {
  it.each(['primary', 'worker', 'continuation'] as const)('uses one version and source carrier for %s', kind => {
    const { full, wire } = rendered(fixture(kind))
    expect(full.version).toBe(2)
    expect(full.phase).toBe('dispatch')
    expect(full.admission.source.kind).toBe(kind)
    expect(full.admission.goal.operationId).toBe('turn-one')
    expect(full.admission.executionObjective.source.kind).toBe(kind === 'primary' ? 'input' : kind === 'worker' ? 'work' : 'continuation')
    expect(full.admission.executionObjective.authority).toBe('task_data_only')
    expect(wire.fullManifest.hash).toBe(digest(JSON.stringify(full)))
    expect(wire.fullManifest.totalChars).toBe(JSON.stringify(full).length)
    expect(wire.fullManifest.reader.objectId).toBe(full.identity.turnId)
  })

  it('preserves complete admission goal, provenance and frozen authority at admission', () => {
    const input = fixture(), { dispatch: _dispatch, ...admissionOnly } = input
    const full = build(admissionOnly)
    expect(full.phase).toBe('admitted')
    expect(full.admission.goal.text).toBe(input.admission.goal.text)
    expect(full.admission.goal.hash).toBe(digest(input.admission.goal.text))
    expect(full.admission.permission.writeTargetRefs).toEqual(input.admission.permission.writeTargetRefs)
    expect(full.admission.focus).toMatchObject({ kind: 'ordinary_explicit_references', saveBarrier: 'not_recorded' })
  })

  it.each(['references', 'model', 'permission'] as const)('rejects changed admitted %s without substitution', changed => {
    const input = fixture(), dispatch = input.dispatch!
    const patch = changed === 'references' ? { revalidatedReferences: [{ ...input.admission.references[0]!, revision: 4 }] }
      : changed === 'model' ? { revalidatedModelFingerprint: digest('changed binding') }
        : { revalidatedPermission: { ...input.admission.permission, writeTargetRefs: [{ kind: 'task' as const, id: 'other-task', revision: 3 }] } }
    expect(() => build(replaceDispatch(input, patch))).toThrow('native_context_changed:dispatch.admitted_facts')
    expect(dispatch.revalidatedReferences[0]!.revision).toBe(3)
  })

  it('permits label-only reference refresh without changing fixed identity', () => {
    const input = fixture()
    const full = build(replaceDispatch(input, { revalidatedReferences: [{ ...input.admission.references[0]!, label: 'Human renamed label' }] }))
    expect(full.admission.references[0]!.id).toBe('task-one')
  })

  it('projects only safe fields from raw settings, model transport and records', () => {
    const input = structuredClone(fixture()) as Input & { credential?: string }
    const contaminated = input as unknown as Record<string, any>
    contaminated.credential = 'credential-value-that-must-not-appear'
    contaminated.admission.transport = { token: contaminated.credential, url: 'private-transport-locator' }
    contaminated.admission.model.binding.apiKey = contaminated.credential
    contaminated.dispatch.gates = [{ ...gate('one', 'project', 'project-one'), nativeArguments: contaminated.credential }]
    contaminated.dispatch.observations = [{ ...observation(), localFilePath: 'private-filesystem-locator', rawWireBody: contaminated.credential }]
    const { prompt } = rendered(input)
    for (const privateText of [contaminated.credential, 'private-transport-locator', 'private-filesystem-locator', 'rawWireBody', 'apiKey', 'nativeArguments']) expect(prompt).not.toContain(privateText)
  })

  it('persists full safe texts and sets source hashes before prompt clipping', () => {
    const input = fixture(), brief = '完整计划'.repeat(2000), referenceText = 'Reference body '.repeat(3000), history = 'Public history '.repeat(2000)
    const altered = replaceDispatch({ ...input, admission: { ...input.admission, project: { ...input.admission.project, brief }, referenceText } }, { history: { ...input.dispatch!.history!, text: history } })
    const { full, wire } = rendered(altered)
    const savedHistory = full.dispatch!.history
    if (!('content' in savedHistory)) throw new Error('Fixture must include a real public history seed.')
    expect(full.admission.project.brief.text).toBe(brief)
    expect(full.admission.project.brief.hash).toBe(digest(brief))
    expect(full.admission.referenceContent.text).toBe(referenceText)
    expect(savedHistory.content.text).toBe(history)
    expect(savedHistory.sourceHash).toBe(input.dispatch!.history!.hash)
    expect(savedHistory.content.hash).toBe(digest(history))
    expect(wire.context.admission.project.brief.text.length).toBe(4096)
    expect(wire.context.admission.referenceContent.omittedCharacters).toBe(referenceText.length - 24000)
    expect(wire.context.dispatch.history.content.omittedCharacters).toBe(history.length - 18000)
    expect(wire.context.dispatch.history.content.readers[0]).toMatchObject({ tool: 'project_context_read', collection: 'sessions', objectId: 'session-one', messageId: 'history-message', expectedRevision: 4, offset: 0 })
    expect(wire.context.dispatch.history.earlierMessagesReader).toMatchObject({ tool: 'project_session_messages', beforeId: 'history-message' })
    expect(wire.fullManifest.promptAbbreviated).toBe(true)
  })

  it('keeps full safe collections recoverable before rendering item omissions', () => {
    const input = fixture(), decisions = Array.from({ length: 20 }, (_, index) => decision(`decision-${index}`)), observations = Array.from({ length: 20 }, (_, index) => observation({ id: `media-${index}` }))
    const { full, wire } = rendered(replaceDispatch(input, { decisions, observations }))
    expect(full.dispatch!.decisions.items).toHaveLength(20)
    expect(full.dispatch!.decisions.omittedCount).toBe(0)
    expect(full.dispatch!.observations.items).toHaveLength(20)
    expect(wire.context.dispatch.decisions.items).toHaveLength(16)
    expect(wire.context.dispatch.decisions.omittedCount).toBe(4)
    expect(wire.context.dispatch.observations.items).toHaveLength(12)
    expect(wire.context.dispatch.observations.omittedCount).toBe(8)
    expect(wire.fullManifest.reader).toMatchObject({ collection: 'inputs', field: 'contextEnvelope', offset: 0, limit: 4000 })
  })

  it('does not invent a continuation reader when none was supplied', () => {
    const input = fixture(), { envelopeReader: _reader, ...withoutReader } = input
    expect(() => render(build({ ...withoutReader, admission: { ...input.admission, referenceText: 'x'.repeat(25000) } }))).toThrow('render.envelopeReader_required')
    expect(render(build(withoutReader))).toContain('"promptAbbreviated":false')
  })

  it('records same-scope Main focus with only its narrow reread meaning', () => {
    const input = fixture(), focus = { kind: 'main_resolved_focus' as const, operationId: 'focus-one', revision: 1, projectId: 'project-one', sessionId: 'session-one', reference: input.admission.references[0]!, sourceAction: 'app_current_work_after_barrier' as const, resolvedAt: '2026-11-13T00:00:00.000Z' }
    const full = build({ ...input, admission: { ...input.admission, focus } })
    expect(full.admission.focus).toMatchObject({ kind: 'main_resolved_focus', operationId: 'focus-one', revision: 1 })
    expect(full.admission.focus.guidance).toContain('does not prove all editors')
    expect(full.admission.permission.writeTargetRefs).toEqual(input.admission.permission.writeTargetRefs)
  })

  it.each(['session', 'project', 'reference', 'worker'] as const)('rejects mismatched %s focus capability', mismatch => {
    const input = fixture(mismatch === 'worker' ? 'worker' : 'primary')
    const focus = { kind: 'main_resolved_focus' as const, operationId: 'focus-one', revision: 1, projectId: mismatch === 'project' ? 'other-project' : 'project-one', sessionId: mismatch === 'session' ? 'other-session' : 'session-one', reference: { ...input.admission.references[0]!, ...(mismatch === 'reference' ? { revision: 999 } : {}) }, sourceAction: 'app_current_work_after_barrier' as const, resolvedAt: '2026-11-13T00:00:00.000Z' }
    expect(() => build({ ...input, admission: { ...input.admission, focus } })).toThrow('admission.focus')
  })

  it('limits worker decisions/gates to native-readable scope plus actual downstream review', () => {
    const input = fixture('worker'), downstream = decision('downstream', 'other-session', 'other-work')
    const withDownstream = { ...downstream, value: { ...downstream.value, affectedWorkIds: ['work-one'], reviewRequired: true } }
    const full = build(replaceDispatch(input, { decisions: [decision('own', 'session-one', 'work-one'), decision('sibling', 'session-one', 'other-work'), decision('session'), withDownstream], gates: [gate('project', 'project', 'project-one'), gate('session', 'session', 'session-one'), gate('own', 'work', 'work-one'), gate('sibling', 'work', 'other-work'), gate('foreign', 'session', 'other-session')] }))
    expect(full.dispatch!.decisions.items.map(value => value.id)).toEqual(['own', 'downstream'])
    expect(full.dispatch!.reconciliation.gates.items.map(value => value.id)).toEqual(['project', 'session', 'own'])
  })

  it('preserves unknown original identities and separates historical release from success', () => {
    const input = fixture(), full = build(replaceDispatch(input, { gates: [gate('project', 'project', 'project-one')], humanReleasedOperationIds: ['old-unknown'] }))
    expect(full.dispatch!.reconciliation.automaticWritesBlocked).toBe(true)
    expect(full.dispatch!.reconciliation.gates.items[0]!.effects.items[0]!.operationId).toBe('original-unknown')
    expect(full.dispatch!.reconciliation.humanReleasedOperationIds.items).toEqual(['old-unknown'])
    expect(render(full)).toContain('does not resolve or replay any original receipt')
  })

  it('distinguishes available modules from actual current-runtime loads', () => {
    const input = fixture()
    expect(build(input).dispatch!.modules.loaded).toEqual([])
    const loaded = { runtimeSessionId: 'runtime-session-one', runtimeKey: 'runtime-key-one', operationId: 'module-load-one', modules: input.dispatch!.modules.available }
    expect(build(replaceDispatch(input, { modules: { ...input.dispatch!.modules, loaded: [loaded] } })).dispatch!.modules.loaded[0]!.operationId).toBe('module-load-one')
    expect(() => build(replaceDispatch(input, { modules: { ...input.dispatch!.modules, loaded: [{ ...loaded, runtimeSessionId: 'old-runtime' }] } }))).toThrow('runtime_binding')
    expect(() => build(replaceDispatch(input, { modules: { ...input.dispatch!.modules, loaded: [{ ...loaded, modules: [{ ...loaded.modules[0]!, schemaHash: digest('new schema') }] }] } }))).toThrow('native_context_changed')
    const selected={...loaded,modules:[{...loaded.modules[0]!,toolNames:['canvas_read'],selectedSchemaHash:h,selectedGuideHash:h}]}
    expect(build(replaceDispatch(input,{modules:{...input.dispatch!.modules,loaded:[selected]}})).dispatch!.modules.loaded[0]!.modules[0]!.toolNames).toEqual(['canvas_read'])
    for(const toolNames of [['chat_text_read'],['canvas_read','canvas_read']])expect(()=>build(replaceDispatch(input,{modules:{...input.dispatch!.modules,loaded:[{...selected,modules:[{...selected.modules[0]!,toolNames}]}]}}))).toThrow('toolNames')
  })

  it('requires selected Skill identities to match exact frozen extension references', () => {
    const input = fixture(), skill = { installationId: 'skill-one', revision: 2, version: '2026-11-12.1', contentHash: h, source: { kind: 'admission_text' as const, inputOperationId: 'turn-one' } }, reference = { kind: 'extension' as const, id: 'skill-one', revision: 2, version: skill.version, contentHash: h }
    const withSkill = { ...input, admission: { ...input.admission, references: [...input.admission.references, reference], selectedSkills: [skill] } }
    expect(build(replaceDispatch(withSkill, { revalidatedReferences: withSkill.admission.references })).admission.selectedSkills).toEqual([skill])
    expect(() => build({ ...input, admission: { ...input.admission, selectedSkills: [skill] } })).toThrow('selectedSkills.reference')
  })

  it('does not upgrade prepared media to sent or infer missing frame timestamps', () => {
    const input = fixture(), full = build(replaceDispatch(input, { observations: [observation()] })), item = full.dispatch!.observations.items[0]!
    expect(item.state).toBe('prepared')
    expect(item.rangeEvidence).toBe('not_recorded')
    expect(item.guidance).toContain('not evidence that a transport sent')
    expect(full.admission.model.observationCapabilities.audioInput).toBe('not_adapted')
    expect(() => build(replaceDispatch(input, { observations: [{ ...observation(), method: 'original_audio' } as unknown as Observation] }))).toThrow('method_or_state')
  })

  it('clones and freezes nested data without mutating caller-owned records', () => {
    const input = structuredClone(fixture()), full = build(input)
    ;(input.admission.references[0] as { revision: number }).revision = 77
    expect(full.admission.references[0]!.revision).toBe(3)
    expect(Object.isFrozen(full)).toBe(true)
    expect(Object.isFrozen(full.admission.references[0])).toBe(true)
    expect(() => { (full.admission.references[0] as { revision: number }).revision = 88 }).toThrow()
  })

  it('rejects authority or mandatory goal budget overflow without trimming', () => {
    const input = fixture()
    expect(() => build({ ...input, admission: { ...input.admission, goal: { ...input.admission.goal, text: 'x'.repeat(200001) }, executionObjective: { ...input.admission.executionObjective, text: 'x'.repeat(200001) } } })).toThrow('native_context_budget_exceeded:admission.executionObjective.text')
    const permission = { ...input.admission.permission, writeTargetRefs: Array.from({ length: 51 }, (_, index) => ({ kind: 'task' as const, id: `task-${index}` })) }
    expect(() => build({ ...input, admission: { ...input.admission, permission } })).toThrow('native_context_budget_exceeded:permission.writeTargetRefs')
    const huge = { ...input, admission: { ...input.admission, goal: { ...input.admission.goal, text: '界'.repeat(150000) }, executionObjective: { ...input.admission.executionObjective, text: '界'.repeat(150000) } } }
    expect(build(huge).admission.goal.text).toBe(huge.admission.goal.text)
    expect(() => render(build(huge))).toThrow('native_context_budget_exceeded:render')
  })

  it('rejects unsupported reader identities and safely omits unknown private fields', () => {
    const input = fixture()
    expect(() => build({ ...input, envelopeReader: { tool: 'project_context_read', collection: 'inputs', objectId: 'sibling-input', field: 'contextEnvelope' } })).toThrow('envelopeReader.original_input')
    expect(() => build({ ...input, envelopeReader: { ...input.envelopeReader!, field: 'frozenInput' } })).toThrow('envelopeReader.field')
    expect(() => build({ ...input, envelopeReader: { ...input.envelopeReader!, limit: 9000 } })).toThrow('envelopeReader.limit')
    expect(() => build({ ...input, envelopeReader: { ...input.envelopeReader!, expectedRevision: 0 } })).toThrow('envelopeReader.expectedRevision')
    const extra = { ...input.envelopeReader!, credential: 'private-reader-data' }
    expect(render(build({ ...input, envelopeReader: extra }))).not.toContain('private-reader-data')
  })

  it('rejects a different native contract instead of mixing module schemas', () => {
    const input = fixture()
    expect(() => build({ ...input, contractVersion: 'old-contract' } as unknown as Input)).toThrow('native_context_changed:contractVersion')
    expect(() => build(replaceDispatch(input, { modules: { available: [{ ...input.dispatch!.modules.available[0]!, contractVersion: 'old-contract' }], loaded: [] } }))).toThrow('native_context_changed:dispatch.modules.available[0].contractVersion')
  })

  it('does not confuse primary project permissions with a worker target allowlist', () => {
    const primary = fixture(), worker = fixture('worker')
    expect(build(primary).admission.permission.accessPolicy).toBe('project_native_permissions')
    expect(build(worker).admission.permission.accessPolicy).toBe('worker_explicit_targets')
    expect(() => build({ ...worker, admission: { ...worker.admission, permission: { ...worker.admission.permission, accessPolicy: 'project_native_permissions' } } })).toThrow('permission.accessPolicy')
    expect(() => build({ ...primary, admission: { ...primary.admission, permission: { ...primary.admission.permission, accessPolicy: 'worker_explicit_targets' } } })).toThrow('permission.accessPolicy')
  })

  it.each(['worker', 'continuation'] as const)('retains a separate exact %s objective without changing original user goal', kind => {
    const input = fixture(kind), longObjective = 'Specific native step. '.repeat(4000)
    const { full, wire } = rendered({ ...input, admission: { ...input.admission, executionObjective: { ...input.admission.executionObjective, text: longObjective } } })
    expect(full.admission.goal.text).toBe(input.admission.goal.text)
    expect(full.admission.executionObjective.text).toBe(longObjective)
    expect(full.admission.executionObjective.hash).toBe(digest(longObjective))
    expect(wire.context.admission.executionObjective.text).toBe(longObjective)
    expect(full.admission.executionObjective.guidance).toContain('neither proves new human authorization')
  })

  it.each(['primary', 'worker', 'continuation'] as const)('requires exact %s objective source kind/id/field/revision', kind => {
    const input = fixture(kind), current = input.admission.executionObjective
    for (const source of [{ ...current.source, id: 'different-source' }, { ...current.source, revision: 0 }, { ...current.source, kind: 'invented' }, { ...current.source, field: 'private_args' }]) {
      expect(() => build({ ...input, admission: { ...input.admission, executionObjective: { ...current, source } } } as unknown as Input)).toThrow('admission.executionObjective.source')
    }
    if (kind === 'primary') {
      expect(() => build({ ...input, admission: { ...input.admission, executionObjective: { ...current, text: 'A different original instruction.' } } })).toThrow('admission.executionObjective.original_input')
      expect(() => build({ ...input, admission: { ...input.admission, executionObjective: { ...current, source: { ...current.source, revision: 99 } } } })).toThrow('admission.executionObjective.original_input')
    }
  })

  it('rejects oversized worker objective without shortening the original or delegated instruction', () => {
    const input = fixture('worker')
    expect(() => build({ ...input, admission: { ...input.admission, executionObjective: { ...input.admission.executionObjective, text: 'x'.repeat(200001) } } })).toThrow('native_context_budget_exceeded:admission.executionObjective.text')
  })
})
