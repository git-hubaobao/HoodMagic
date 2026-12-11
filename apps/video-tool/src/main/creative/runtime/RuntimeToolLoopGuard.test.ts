import { describe, expect, it } from 'vitest'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import { RUNTIME_NO_PROGRESS_CORRECTION, RUNTIME_NO_PROGRESS_POLICY, RuntimeToolLoopGuard } from './RuntimeToolLoopGuard'
import type { RuntimeToolInvocation, RuntimeToolReceipt } from './contracts'

const invocation = (toolName = 'canvas_read', args: unknown = { workflowId: 'canvas' }, index = 1): RuntimeToolInvocation => ({ sessionId: 'session', inputId: 'input', messageId: `message-${index}`, callId: `call-${index}`, toolName, args })
const receipt = (index = 1, result: unknown = { id: 'canvas', revision: 5, nodes: [{ id: 'one', data: { text: 'Original', timestamp: 'user content', revision: 3 } }], edges: [] }): RuntimeToolReceipt => ({ operationId: `operation-${index}`, state: 'read', targetRefs: [], result })
const read = (guard: RuntimeToolLoopGuard, index: number, tool = 'canvas_read') => guard.returned(invocation(tool, tool === 'project_context' ? {} : { workflowId: 'canvas' }, index), tool === 'project_context' ? { operationId: `context-${index}`, state: 'read', targetRefs: [], snapshot: { sessions: [{ id: 'session', revision: index, updatedAt: `time-${index}`, value: { role: 'primary', messages: ['noise'], paused: false } }], projects: [{ id: 'project', revision: 2 }], contextPages: { sessions: { hash: `projection-${index}` } } } } : receipt(index))

describe('business no-progress policy', () => {
  it('fixes the counting unit at three 1–3-action cycles, then two cycles after actual transport', () => {
    expect(RUNTIME_NO_PROGRESS_POLICY).toMatchObject({ correctionCycles: 3, stopCyclesAfterTransport: 2, maximumCycleLength: 3 })
    for (const tools of [['canvas_read'], ['project_context', 'canvas_read']]) {
      const guard = new RuntimeToolLoopGuard('session', 'input')
      for (let cycle = 0; cycle < 3; cycle++) for (let step = 0; step < tools.length; step++) read(guard, cycle * tools.length + step, tools[step])
      expect(guard.correction()).toContain(RUNTIME_NO_PROGRESS_CORRECTION)
      for (let cycle = 0; cycle < 2; cycle++) for (const tool of tools) read(guard, 30 + cycle, tool)
      expect(guard.stopProof()).toBeUndefined()
      guard.transported('actual-request-hash', 'chat_completions')
      for (let cycle = 0; cycle < 2; cycle++) for (const tool of tools) read(guard, 40 + cycle, tool)
      expect(guard.stopProof()).toMatchObject({ code: 'runtime_no_progress_stopped', knownOutcomesOnly: true, afterCorrectionCycles: 2, correction: { requestFingerprint: 'actual-request-hash', protocol: 'chat_completions' } })
    }
  })

  it('keeps business revisions and nested user timestamps/content in the fingerprint', () => {
    const guard = new RuntimeToolLoopGuard('session', 'input')
    for (let index = 0; index < 20; index++) guard.returned(invocation('canvas_read', { workflowId: 'canvas' }, index), receipt(index, { id: 'canvas', revision: index, nodes: [{ data: { timestamp: `user-${index}`, revision: index } }], edges: [] }))
    expect(guard.correction()).toBeUndefined()
    for (let index = 0; index < 20; index++) guard.returned(invocation('canvas_read', { workflowId: 'canvas', page: index }, index), receipt(index))
    expect(guard.correction()).toBeUndefined()
  })

  it('does not accept call IDs, top-level CAS-only no-op writes or repeated selection as progress', () => {
    const guard = new RuntimeToolLoopGuard('session', 'input')
    for (let index = 0; index < 3; index++) guard.returned(invocation('canvas_apply', { operationId: `different-${index}`, expectedRevision: index, operations: [] }, index), { ...receipt(index, { workflow: { id: 'canvas', revision: index, nodes: [], edges: [] } }), state: 'completed' }, { name: 'canvas_apply', access: 'write', nativeEntry: 'apply', description: '', parameters: {} })
    expect(guard.correction()).toBeDefined()
    const selection = new RuntimeToolLoopGuard('session', 'input')
    for (let index = 0; index < 3; index++) selection.returned(invocation('native_load_modules', { modules: ['canvas'], toolNames: ['canvas_read'] }, index), receipt(index, { selectedToolNames: ['canvas_read'], tools: [{ name: 'canvas_read', schemaHash: 'same' }] }))
    expect(selection.correction()).toBeDefined()
  })

  it('resets after actual corrected parameters, a newly loaded schema and real content changes', () => {
    const guard = new RuntimeToolLoopGuard('session', 'input')
    const error = new KnownToolRejectionError('field_invalid', 'Use a valid mode.', 'not_executed', [{ code: 'field_invalid', category: 'parameter', path: '$.mode', messageZh: '模式无效', messageEn: 'Invalid mode', effect: 'none', recovery: 'after_correction' }])
    for (let index = 0; index < 3; index++) guard.rejected(invocation('canvas_apply', { mode: 'bad' }, index), error)
    expect(guard.correction()).toBeDefined()
    guard.rejected(invocation('canvas_apply', { mode: 'corrected' }), error)
    expect(guard.correction()).toBeUndefined()
    for (let index = 0; index < 3; index++) guard.rejected(invocation('canvas_apply', { expectedRevision: 1 }), error)
    expect(guard.correction()).toBeDefined()
    guard.rejected(invocation('canvas_apply', { expectedRevision: 2 }), error)
    expect(guard.correction()).toBeUndefined()
    for (let index = 0; index < 3; index++) read(guard, index)
    expect(guard.correction()).toBeDefined()
    guard.returned(invocation('native_load_modules', { modules: ['canvas'], toolNames: ['canvas_apply'] }), receipt(20, { selectedToolNames: ['canvas_apply'], tools: [{ name: 'canvas_apply', schemaHash: 'new-complete-schema' }] }))
    expect(guard.correction()).toBeUndefined()
  })

  it('counts identical document content across fresh CAS revisions and resets for a real content edit', () => {
    const guard = new RuntimeToolLoopGuard('session', 'input')
    const definition = { name: 'project_document', access: 'write' as const, nativeEntry: 'CreativeProjectService.commit/document', description: '', parameters: {} }
    const save = (index: number, text = 'Unchanged native content') => guard.returned(invocation('project_document', { documentId: 'same-document', expectedRevision: index, title: 'Same title', text }, index), { ...receipt(index, { documentId: 'same-document', revision: index + 1 }), state: 'completed' }, definition)
    for (let index = 0; index < 3; index++) save(index)
    expect(guard.correction()).toBeDefined()
    guard.transported('actual-document-correction', 'responses')
    save(3, 'One actual content change')
    expect(guard.correction()).toBeUndefined()
    save(4, 'One actual content change')
    expect(guard.correction()).toBeUndefined()
    save(5, 'One actual content change')
    expect(guard.correction()).toBeDefined()
    expect(guard.shouldStop()).toBe(false)
  })

  it('preserves transported correction when selecting or reordering already loaded complete schemas, including restoration', () => {
    const guard = new RuntimeToolLoopGuard('session', 'input')
    const tools = [{ name: 'canvas_read', schemaHash: 'read-v1' }, { name: 'canvas_apply', schemaHash: 'write-v1' }]
    guard.returned(invocation('native_load_modules', { modules: ['canvas'], toolNames: tools.map(tool => tool.name) }), receipt(0, { tools, selectedToolNames: tools.map(tool => tool.name) }))
    for (let index = 0; index < 3; index++) read(guard, index)
    guard.transported('actual-correction', 'responses')
    const restored = new RuntimeToolLoopGuard('session', 'input', guard.snapshot())
    restored.returned(invocation('native_load_modules', { modules: ['canvas'], toolNames: ['canvas_apply'] }), receipt(10, { tools: [tools[1]], selectedToolNames: ['canvas_apply'] }))
    expect(restored.snapshot().correction).toMatchObject({ requestFingerprint: 'actual-correction', transportedAt: expect.any(String) })
    restored.returned(invocation('native_load_modules', { toolNames: ['canvas_apply', 'canvas_read'], modules: ['canvas'] }), receipt(11, { tools, selectedToolNames: ['canvas_read', 'canvas_apply'] }))
    expect(restored.snapshot().correction).toMatchObject({ requestFingerprint: 'actual-correction' })
    expect(restored.snapshot().loadedSchemas).toHaveLength(2)
  })

  it.each(['chat_completions', 'responses'] as const)('projects bounded Main data through %s without changing the user goal or call/result pairing', protocol => {
    const guard = new RuntimeToolLoopGuard('session', 'input')
    for (let index = 0; index < 3; index++) read(guard, index)
    const items = [{ role: 'user', content: 'Read-only analysis. Preserve this request.' }, { role: 'assistant', tool_calls: [{ id: 'original-call' }] }, { role: 'tool', tool_call_id: 'original-call', content: 'original result' }]
    const projected = guard.project(protocol === 'responses' ? { input: items, instructions: 'Original instructions' } : { messages: items }, protocol, ['canvas_read'])
    expect((protocol === 'responses' ? projected.input : (projected.messages as unknown[]).slice(0, 3))).toEqual(items)
    expect(JSON.stringify(projected)).toContain('A read-only goal should be answered')
    expect(JSON.stringify(projected)).toContain('original-call')
    expect(guard.stopProof()).toBeUndefined()
  })

  it('cannot certify pending work, unknown outcomes or mismatched restored identities', () => {
    const guard = new RuntimeToolLoopGuard('session', 'input')
    for (let index = 0; index < 3; index++) read(guard, index)
    guard.transported('request', 'responses'); read(guard, 4); read(guard, 5)
    guard.toolStarted(); expect(guard.stopProof()).toBeUndefined(); guard.toolFinished()
    guard.modelStarted(); expect(guard.stopProof()).toBeUndefined(); guard.modelFinished()
    expect(guard.stopProof()).toBeDefined()
    const restored = new RuntimeToolLoopGuard('session', 'input', guard.snapshot())
    expect(restored.stopProof()).toEqual(guard.stopProof())
    expect(() => new RuntimeToolLoopGuard('other', 'input', guard.snapshot())).toThrow('runtime_progress_identity_invalid')
    restored.returned(invocation(), { ...receipt(), state: 'outcome_unknown' })
    expect(restored.stopProof()).toBeUndefined()
  })
})
