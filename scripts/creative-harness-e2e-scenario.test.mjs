import test from 'node:test'
import assert from 'node:assert/strict'
import { createCreativeE2EScenario, creativeScenarioReplies } from './creative-harness-e2e-scenario.mjs'

// These test the model fixture protocol and DTO consumption, not production tools.
function conversation(scenario, marker, handler) {
  const body = { messages: [{ role: 'user', content: marker }] }, calls = [], supplied = []; let index = 0
  const call = (name, args) => ({ id: `fixture-${++index}`, type: 'function', function: { name, arguments: JSON.stringify({ input: args }) } })
  const next = async () => {
    const selected = await scenario.selectCalls({ body, userText: marker, requestIndex: index, call })
    if (selected?.length) {
      body.messages.push({ role: 'assistant', tool_calls: selected })
      for (const item of selected) {
        const name = item.function.name, args = JSON.parse(item.function.arguments).input
        calls.push({ name, args, id: item.id })
        const response = await handler(name, args, calls)
        const receipt = typeof response === 'string' ? response : { operationId: `operation-${item.id}`, phase: 'completed', artifacts: [], ...response }
        supplied.push(receipt); body.messages.push({ role: 'tool', tool_call_id: item.id, content: JSON.stringify(receipt) })
      }
    }
    return selected
  }
  const run = async () => { for (let i = 0; i < 120; i++) if (!(await next())?.length) return; assert.fail('fixture did not terminate') }
  return { body, calls, supplied, run, next, call }
}
const cfg = { models: { text: 'actual-text', image: 'actual-image', audio: 'actual-audio', video: 'actual-video' }, canvasNodeData: Object.fromEntries(['text', 'image', 'audio', 'video'].map(kind => [kind, { modelConfigId: `actual-${kind}`, prompt: 'fixture' }])), imageRequest: { modelConfigId: 'actual-image', prompt: 'image' }, videoRequest: { modelConfigId: 'actual-video', prompt: 'video' } }

test('reads both supported protocol tool outputs including MCP text content envelopes', () => {
  const receipt = { operationId: 'actual-operation', phase: 'accepted', result: { run: { id: 'actual-run' } } }
  assert.deepEqual(creativeScenarioReplies({ input: [{ type: 'function_call_output', call_id: 'r', output: JSON.stringify(receipt) }] }).get('r'), receipt)
  assert.deepEqual(creativeScenarioReplies({ messages: [{ role: 'tool', tool_call_id: 'c', content: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(receipt) }] }) }] }).get('c'), receipt)
})

test('plain, wrapped and native text tool failures stop at the exact tool in both model protocols and remain terminal', async t => {
  const reason = 'canvas_graph_invalid', error = { error: reason }, shapes = [
    ['plain-error-object', error, reason],
    ['json-error-object', JSON.stringify({ error: { code: reason, message: 'Main rejected this graph' } }), reason],
    ['mcp-json-text', { content: [{ type: 'text', text: JSON.stringify(error) }] }, reason],
    ['mcp-isError-text', { isError: true, content: [{ type: 'text', text: reason }] }, reason],
    ['native-plain-text', reason, reason],
    ['native-error-prefix', `Error: ${reason}`, reason],
    ['opencode-truncated-success', '\n\n...99995 bytes truncated...\n\nThe tool call succeeded but the output was truncated. Full output saved to: isolated-profile/tool-output/tool-fixture', 'output was truncated'],
    ['nested-result-error', { result: error }, reason],
    ['native-tool-state-error', { state: { status: 'error', error: reason } }, reason],
    ['mixed-mcp-content-error', [{ type: 'text', text: JSON.stringify({ operationId: 'not-a-success', phase: 'completed' }) }, { type: 'text', text: JSON.stringify(error) }], reason],
  ]
  for (const protocol of ['chat_completions', 'responses']) for (const [label, output, expected] of shapes) await t.test(`${protocol}/${label}`, async () => {
    const scenario = createCreativeE2EScenario(cfg), marker = 'CREATIVE_CASE2'; let emitted = 0
    const body = protocol === 'responses' ? { input: [] } : { messages: [] }
    const context = { body, userText: marker, requestIndex: 1, call: (name, args) => ({ id: `actual-call-${++emitted}`, function: { name, arguments: JSON.stringify(args) } }) }
    const selected = await scenario.selectCalls(context)
    assert.equal(selected.length, 1); assert.equal(selected[0].function.name, 'project_context')
    if (protocol === 'responses') body.input.push({ type: 'function_call_output', call_id: selected[0].id, output })
    else body.messages.push({ role: 'tool', tool_call_id: selected[0].id, content: output })
    const rejectsActualTool = error => { assert(error.message.includes('tool_failed:project_context:')); assert(error.message.includes(expected)); assert(!error.message.includes('main_remapped_nodes_missing')); return true }
    await assert.rejects(scenario.selectCalls(context), rejectsActualTool)
    await assert.rejects(scenario.selectCalls(context), rejectsActualTool)
    assert.equal(emitted, 1, 'A rejected reply must not emit a retry or any dependent tool.')
    const state = scenario.snapshot()
    assert.equal(state.contexts[0].done, false); assert(state.contexts[0].failure.includes(expected))
    assert.equal(state.trace.at(-1).tool, 'project_context'); assert.equal(state.trace.at(-1).callId, selected[0].id); assert.equal(state.trace.at(-1).status, 'Failed')
  })
})

test('a Canvas mutation returning a plain error stops before another graph read or remapped-node assertion', async () => {
  const graph = { id: 'actual-workflow', revision: 0, nodes: [], edges: [] }
  const scenario = createCreativeE2EScenario(cfg)
  const c = conversation(scenario, 'CREATIVE_CASE1', async (name, args) => {
    if (name === 'harness_delegate') return { workItemId: `actual-${args.role}` }
    if (name === 'harness_work') return { snapshot: { works: ['assets', 'copy'].map(role => ({ id: `actual-${role}`, state: 'succeeded', deliveries: [{ operationId: `real-${role}` }] })) } }
    if (name === 'project_create_task') return { result: { workspaceItemId: 'actual-canvas', workflowId: graph.id } }
    if (name === 'library_search') return { result: { items: Array.from({ length: 3 }, (_, index) => ({ entry: { id: `entry-${index}`, revision: 1, contentKind: 'image' }, placement: { id: `placement-${index}`, revision: 1, scope: { kind: 'local' } } })) } }
    if (name === 'library_prepare_asset') return { result: { id: `asset-${args.entryId}`, assetUrl: `hoodmagic-image://artifact/${args.entryId}`, status: 'Active' } }
    if (name === 'canvas_read') return { result: structuredClone(graph) }
    if (name === 'canvas_apply') return { error: 'canvas_graph_invalid' }
    return { result: {} }
  })
  await assert.rejects(c.run(), /tool_failed:canvas_apply:.*canvas_graph_invalid/u)
  assert.equal(c.calls.at(-1).name, 'canvas_apply')
  assert.equal(c.calls.filter(item => item.name === 'canvas_apply').length, 1)
  assert.equal(c.calls.filter(item => item.name === 'canvas_read').length, 1)
  assert.equal(scenario.snapshot().trace.at(-1).tool, 'canvas_apply')
})
test('native Chat case uses returned task and revision identities and collects each original exactly once', async () => {
  const scenario = createCreativeE2EScenario(cfg), originals = []
  const c = conversation(scenario, 'CREATIVE_CASE2', async (name, args, calls) => {
    if (name === 'project_create_task') return { result: { workspaceItemId: 'main-chat-937' } }
    if (name === 'chat_text_draft') return { result: { revision: 24 } }
    if (name === 'chat_text_save_draft') { assert.equal(args.expectedRevision, 24); assert.equal(args.modelConfigId, 'actual-text'); return { result: { revision: 25 } } }
    if (name === 'chat_audio_draft') return { result: { revision: 41, draft: { mode: 'speech', speech: { references: [], prompt: '' } } } }
    if (name === 'chat_audio_save_draft') { assert.equal(args.expectedRevision, 41); return { result: { revision: 42 } } }
    if (name.endsWith('_generate')) { originals.push(`operation-${calls.at(-1).id}`); return { phase: 'accepted', result: { run: { id: `real-${name}` } } } }
    if (name === 'delivery_collect') { assert.equal(args.sourceOperationId, originals.at(-1)); return { artifacts: [{ kind: 'generation_run', id: `run-${originals.length}` }], result: { proofs: [{ state: 'completed' }] } } }
    return { result: {} }
  })
  await c.run()
  assert.equal(originals.length, 4)
  assert.equal(c.calls.filter(call => call.name === 'delivery_collect').length, 4)
  assert(c.calls.filter(call => /^chat_/u.test(call.name)).every(call => call.args.workspaceItemId === 'main-chat-937'))
  assert.equal(c.calls.find(call => call.name === 'chat_text_generate').args.expectedDraftRevision, 25)
  assert.equal(c.calls.find(call => call.name === 'chat_audio_generate').args.expectedDraftRevision, 42)
  assert(scenario.snapshot().contexts.every(state => state.done))
})
test('Canvas case consumes remapped nodes, real graph revisions, six formal cells and Director export identities', async () => {
  let graph = { id: 'actual-workflow', revision: 8, nodes: [], edges: [] }, book = { book: { bookId: 'actual-book', structureRevision: 17, defaultsRevision: 23, defaults: { configuration: {} }, globalContext: 'preserved human style' }, columns: [{ columnId: 'visual', kind: 'text', binding: { kind: 'prompt', role: 'visual' } }, { columnId: 'image', kind: 'image', binding: { kind: 'reference' } }], rows: [], cells: [] }
  const runs = new Map()
  const makeRows = count => { book.rows = Array.from({ length: count }, (_, index) => ({ rowId: `actual-row-${index}`, orderKey: index })); book.cells = book.rows.flatMap(row => book.columns.map(column => ({ bookId: 'actual-book', rowId: row.rowId, columnId: column.columnId, cellId: `actual-cell-${row.rowId}-${column.columnId}`, valueRevision: 9 }))) }
  makeRows(1)
  const scenario = createCreativeE2EScenario(cfg)
  const c = conversation(scenario, 'CREATIVE_CASE1', async (name, args, calls) => {
    if (name === 'harness_delegate') return { workItemId: `actual-worker-${args.role}` }
    if (name === 'harness_work') return { snapshot: { works: ['assets', 'copy'].map(role => ({ id: `actual-worker-${role}`, state: 'succeeded', deliveries: [{ operationId: 'real-delivery' }] })) } }
    if (name === 'project_create_task') return { result: { workspaceItemId: 'actual-canvas', workflowId: graph.id } }
    if (name === 'library_search') return { result: { items: Array.from({ length: 3 }, (_, index) => ({ entry: { id: `entry-${index}`, revision: 7, contentKind: 'image' }, placement: { id: `placement-${index}`, revision: 3, scope: { kind: 'local' } } })) } }
    if (name === 'library_prepare_asset') return { result: { id: `asset-${args.entryId}`, assetUrl: `hoodmagic-image://artifact/${args.entryId}`, status: 'Active' } }
    if (name === 'canvas_read') return { result: structuredClone(graph) }
    if (name === 'canvas_apply') {
      assert.equal(args.expectedGraphRevision, graph.revision)
      for (const op of args.operations) {
        if (op.type === 'add_nodes') graph.nodes.push(...op.nodes.map((node, index) => ({ ...node, id: `remapped-main-node-${index}` })))
        if (op.type === 'connect_edges') { assert(op.edges.every(edge => edge.sourceNodeId.startsWith('remapped-main-') && edge.targetNodeId.startsWith('remapped-main-'))); graph.edges.push(...op.edges) }
        if (op.type === 'replace_nodes') for (const node of op.nodes) {
          assert.equal(node.id, 'remapped-main-formal-video')
          assert.deepEqual(node.data.storyboardInput.source, { bookId: 'actual-book', rowId: 'actual-row-0' })
          assert.equal(node.data.storyboardInput.bindingPolicyVersion, 1)
          assert.equal(node.data.storyboardInput.localDraft.prompt, 'native local draft')
          assert.equal(node.data.generationMode, 'reference')
          assert.equal(node.data.modelConfigId, cfg.models.video)
          assert.equal(node.data.storyboardInput.overrides.configuration.mode, 'reference')
          graph.nodes = graph.nodes.map(current => current.id === node.id ? structuredClone(node) : current)
        }
      }
      graph.revision++; return { result: { workflow: graph } }
    }
    if (name === 'canvas_preflight' || name === 'canvas_generate') { assert.equal(args.expectedWorkflowRevision, graph.revision); assert(args.nodeId.startsWith('remapped-main-')); if (name === 'canvas_generate') { const run = { id: `run-${calls.length}`, graphSnapshot: args.nodeId === 'remapped-main-formal-video' ? { targetNodeId: args.nodeId, storyboard: { bookId: 'actual-book', rowId: 'actual-row-0', snapshotId: 'actual-frozen-shot' }, references: [{ source: { kind: 'workbench_content', contentId: 'actual-director-content' }, role: 'reference_image' }] } : {} }; runs.set(run.id, run); graph.revision++; return { phase: 'accepted', result: run } } return { result: { ok: true } } }
    if (name === 'generation_read') { assert(runs.has(args.runId)); return { result: { ...runs.get(args.runId), status: 'succeeded' } } }
    if (name === 'delivery_collect') return { artifacts: [{ kind: 'generation_run', id: 'actual-original' }], result: { proofs: [{ state: 'completed' }] } }
    if (name === 'storyboard_create' || name === 'storyboard_read') return { result: structuredClone(book) }
    if (name === 'storyboard_apply') {
      if (args.operation.kind === 'insertRows') { assert.equal(args.guard.structureRevision, 17); makeRows(1 + args.operation.count) }
      else if (args.operation.kind === 'setDefaults') { assert.equal(args.guard.defaultsRevision, 23); assert.equal(args.operation.globalContext, 'preserved human style'); assert.equal(args.operation.defaults.configuration.modelConfigId, cfg.models.video); assert.equal(args.operation.defaults.configuration.mode, 'reference'); book.book.defaults = structuredClone(args.operation.defaults); book.book.defaultsRevision++ }
      else { assert.equal(args.operation.values.length, 6); assert(args.guard.cells.every(cell => cell.expectedValueRevision === 9)); assert(args.operation.values.every(cell => cell.cellId.startsWith('actual-cell-'))) }
      return { result: {} }
    }
    if (name === 'storyboard_add_canvas') {
      assert.equal(args.expectedGraphRevision, graph.revision)
      if (!args.createVideoNodes) { assert.equal(args.rowIds.length, 6); graph.nodes.push({ id: 'remapped-main-all-shots', type: 'storyboard_source', data: { bookId: args.bookId, rowScope: { kind: 'selected', rowIds: args.rowIds } } }); graph.revision++; return { result: { nodeId: 'remapped-main-all-shots', createdVideoNodeIds: [] } } }
      assert.deepEqual(args.rowIds, ['actual-row-0'])
      graph.nodes.push({ id: 'remapped-main-formal-source', type: 'storyboard_source', data: { bookId: args.bookId } }, { id: 'remapped-main-formal-video', type: 'video_generation', position: { x: 560, y: 80 }, data: { prompt: '', generationMode: 'reference', storyboardInput: { overrides: {}, bindingPolicyVersion: 1, source: { bookId: args.bookId, rowId: args.rowIds[0] }, localDraft: { prompt: 'native local draft' } } } })
      graph.edges.push({ id: 'actual-formal-edge', sourceNodeId: 'remapped-main-formal-source', targetNodeId: 'remapped-main-formal-video', targetHandle: 'shotInput', binding: { mode: 'storyboard_row', bookId: args.bookId, rowId: args.rowIds[0], policy: 'follow_latest' } })
      graph.revision++; return { result: { nodeId: 'remapped-main-formal-source', createdVideoNodeIds: ['remapped-main-formal-video'] } }
    }
    if (name === 'storyboard_compile_shot') { assert.equal(args.rowId, 'actual-row-0'); assert.equal(args.overrides.configuration.modelConfigId, cfg.models.video); assert.equal(args.overrides.configuration.mode, 'reference'); assert(calls.some(call => call.name === 'storyboard_attach_director')); return { result: { bookId: args.bookId, rowId: args.rowId, state: 'ready', references: [{ role: 'reference_image', source: { contentId: 'actual-director-content', director: { exportId: 'actual-export' } } }], diagnostics: [] } } }
    if (name === 'director_create') return { result: { id: 'actual-scene', revision: 71, content: { objects: [{ id: 'actual-object', locked: false }], shots: [{ id: 'actual-shot' }] } } }
    if (name === 'director_edit') { assert.equal(args.expectedRevision, 71); return { result: { id: 'actual-scene', revision: 72, content: { objects: [{ id: 'actual-object' }], shots: [{ id: 'actual-shot' }] } } } }
    if (name === 'director_render') { assert.equal(args.expectedRevision, 72); return { phase: 'accepted', result: { id: 'actual-export' } } }
    if (name === 'director_attach' || name === 'storyboard_attach_director') assert.equal(args.exportId, 'actual-export')
    return { result: {} }
  })
  await c.run()
  assert.equal(c.calls.filter(call => call.name === 'harness_delegate').length, 2)
  assert.equal(c.calls.filter(call => call.name === 'canvas_generate').length, 5)
  assert.equal(c.calls.filter(call => call.name === 'storyboard_attach_director').length, 1)
  assert.equal(c.calls.filter(call => call.name === 'storyboard_compile_shot').length, 1)
  assert.equal(c.calls.filter(call => call.name === 'generation_read').length, 1)
  assert(c.calls.find(call => call.name === 'project_document').args.text.includes('actual-frozen-shot'))
  assert(scenario.snapshot().contexts.every(state => state.done))
})
test('loss case submits once, never treats partial content as delivery and after restart only reads the same run', async () => {
  const scenario = createCreativeE2EScenario({ ...cfg, lostResponseTextModelId: 'unknown-response-model' })
  const handler = async (name, args) => {
    if (name === 'project_context') return { snapshot: { tasks: [{ id: 'task-record', value: { workspaceItemId: 'lost-chat', title: '响应丢失与重启恢复' } }] } }
    if (name === 'project_create_task') return { result: { workspaceItemId: 'lost-chat' } }
    if (name === 'chat_text_draft') return { result: { revision: 4 } }
    if (name === 'chat_text_save_draft') { assert.equal(args.modelConfigId, 'unknown-response-model'); return { result: { revision: 5 } } }
    if (name === 'chat_text_generate') return { phase: 'accepted', result: { run: { id: 'one-only-original' } } }
    if (name === 'chat_text_generations') return { phase: 'outcome_unknown', result: [{ run: { id: 'one-only-original', status: 'submission_unknown' }, artifacts: [], outputs: [] }] }
    if (name === 'chat_text_generation_read') return { phase: 'outcome_unknown', result: { run: { id: 'one-only-original', status: 'submission_unknown' }, artifacts: [], outputs: [] } }
    return { result: {} }
  }
  const before = conversation(scenario, 'CREATIVE_CASE4_SINGLE', handler); await before.run()
  const after = conversation(createCreativeE2EScenario(cfg), 'CREATIVE_CASE4_AFTER_RESTART', handler); await after.run()
  assert.equal(before.calls.filter(call => call.name.endsWith('_generate')).length, 1)
  assert.deepEqual(after.calls.map(call => call.name), ['project_context', 'chat_text_generations', 'chat_text_generation_read'])
  assert(!before.calls.some(call => call.name === 'delivery_collect'))
})
test('a repeated request before tool output keeps the exact invocation identity', async () => {
  const scenario = createCreativeE2EScenario(cfg), body = { messages: [] }; let id = 0
  const context = { body, userText: 'CREATIVE_CASE2', requestIndex: 1, call: (name, args) => ({ id: String(++id), function: { name, arguments: JSON.stringify(args) } }) }
  const one = await scenario.selectCalls(context), two = await scenario.selectCalls(context)
  assert.deepEqual(two, one); assert.equal(id, 1)
})
test('case4 latency hook starts after the original submission receipt and blocks only the local model continuation', async () => {
  let held = false, release
  const gate = new Promise(resolve => { release = resolve })
  const scenario = createCreativeE2EScenario({ ...cfg, lostResponseTextModelId: 'unknown-response-model', case4AfterOriginalSubmit: async ({ receipts }) => { assert.equal(receipts[0].result.run.id, 'native-original'); held = true; await gate } })
  const c = conversation(scenario, 'CREATIVE_CASE4_SINGLE', async name => name === 'project_create_task' ? { result: { workspaceItemId: 'native-chat' } } : name === 'chat_text_draft' ? { result: { revision: 1 } } : name === 'chat_text_save_draft' ? { result: { revision: 2 } } : name === 'chat_text_generate' ? { phase: 'accepted', result: { run: { id: 'native-original' } } } : name === 'chat_text_generations' || name === 'chat_text_generation_read' ? { phase: 'outcome_unknown', result: name === 'chat_text_generations' ? [{ run: { id: 'native-original', status: 'submission_unknown' }, artifacts: [], outputs: [] }] : { run: { id: 'native-original', status: 'submission_unknown' }, artifacts: [], outputs: [] } } : { result: {} })
  while (!c.calls.some(item => item.name === 'chat_text_generate')) await c.next()
  const continuation = c.next()
  await new Promise(resolve => setImmediate(resolve))
  assert(held); assert.equal(c.calls.filter(item => item.name === 'chat_text_generate').length, 1); assert(!c.calls.some(item => item.name === 'chat_text_generations'))
  release(); await continuation; await c.run()
  assert.equal(c.calls.filter(item => item.name === 'chat_text_generate').length, 1)
})
test('unknown original generation stops normal successful-case progress without creating a replacement', async () => {
  const c = conversation(createCreativeE2EScenario(cfg), 'CREATIVE_CASE2', async name => name === 'project_create_task' ? { result: { workspaceItemId: 'chat' } } : name === 'chat_text_draft' ? { result: { revision: 0 } } : name === 'chat_text_save_draft' ? { result: { revision: 1 } } : name === 'chat_text_generate' ? { phase: 'outcome_unknown', result: { run: { id: 'original', status: 'submission_unknown' } } } : { result: {} })
  await assert.rejects(c.run(), /tool_failed:chat_text_generate/u)
  assert.equal(c.calls.filter(call => call.name === 'chat_text_generate').length, 1)
})
test('parallel loss case delegates separate scoped shot and loss contexts, while the observer preserves a human version', async () => {
  const target = { bookId: 'actual-formal-book', rowId: 'actual-row', columnId: 'actual-visual', cellId: 'actual-cell' }
  const scenario = createCreativeE2EScenario({ ...cfg, case4Target: target, case4ExpectedValueRevision: 7 })
  const primary = conversation(scenario, 'CREATIVE_CASE4', async (name, args) => {
    if (name === 'harness_delegate') return { workItemId: `actual-${args.role}` }
    if (name === 'harness_work') return { snapshot: { works: [{ id: 'actual-shot_observer', state: 'waiting_user' }, { id: 'actual-lost_response', state: 'reconciliation_required' }] } }
    return { result: {} }
  })
  await primary.run()
  assert.equal(primary.body.messages.filter(message => message.role === 'assistant').find(message => message.tool_calls.length === 2).tool_calls.length, 2)
  assert.deepEqual(primary.calls.find(call => call.name === 'harness_delegate' && call.args.role === 'shot_observer').args.targetRefs, [target.bookId])
  let reads = 0
  const observer = conversation(scenario, 'Work item actual-shot. Role: shot_observer. Objective: FIXTURE_CASE4_SHOT', async (name, args) => {
    if (name === 'storyboard_read') return { result: { cells: [{ ...target, valueRevision: ++reads >= 3 ? 8 : 7, value: { kind: 'text', text: reads >= 3 ? 'human saved actual edit' : 'old copy' } }] } }
    if (name === 'project_document') assert(args.text.includes('human saved actual edit') && args.text.includes('版本 8'))
    return { result: {} }
  })
  await observer.run()
  assert.equal(observer.calls.filter(call => call.name === 'storyboard_read').length, 3)
  assert(!observer.calls.some(call => call.name === 'storyboard_apply'))
})
test('animation followup makes a visible text, parameter and motion edit at the exact human revision while retaining source and originals', async () => {
  const content = { title: 'human title', width: 320, height: 180, fps: 30, frameCount: 60, background: '#121212', seed: 7, source: 'human source', parameters: [{ key: 'accent', type: 'color', default: '#123456' }], values: { accent: '#123456' }, layers: [{ id: 'actual-layer', kind: 'text', visible: true, text: 'Human saved product title', startFrame: 0, endFrame: 60, transform: { x: 80, y: 90, opacity: 1, scale: 1, rotation: 0 }, keyframes: { x: [{ frame: 0, value: 80, easing: 'linear' }, { frame: 30, value: 240, easing: 'linear' }], y: [{ frame: 0, value: 90, easing: 'linear' }] } }], assets: [{ id: 'actual-asset' }], audio: [{ id: 'actual-track' }] }
  const human = structuredClone(content); let current = { id: 'actual-animation', revision: 93, content: structuredClone(content) }, saved
  const c = conversation(createCreativeE2EScenario({ animationId: 'actual-animation' }), 'CREATIVE_CASE3_AFTER', async (name, args) => {
    if (name === 'animation_get') return { result: structuredClone(current) }
    if (name === 'animation_save') {
      assert.equal(args.animationId, 'actual-animation'); assert.equal(args.expectedRevision, 93)
      saved = structuredClone(args.content)
      assert.notDeepEqual(saved, human); assert.equal(saved.source, human.source); assert.deepEqual(saved.assets, human.assets); assert.deepEqual(saved.audio, human.audio)
      assert.equal(saved.layers[0].id, 'actual-layer'); assert.equal(saved.layers[0].text, human.layers[0].text + ' · 场景展示（助手修订 94）')
      assert.deepEqual(saved.layers[0].keyframes.x, [...human.layers[0].keyframes.x, { frame: 59, value: 264, easing: 'ease-out' }])
      assert.deepEqual(saved.layers[0].keyframes.y, human.layers[0].keyframes.y); assert.equal(saved.values.accent, '#ffb45b')
      current = { id: 'actual-animation', revision: 94, content: saved }; return { result: structuredClone(current) }
    }
    if (name === 'animation_versions') return { result: [{ animationId: 'actual-animation', revision: 94, content: saved }, { animationId: 'actual-animation', revision: 93, content: human }] }
    return { result: [] }
  })
  await c.run()
  assert.deepEqual(c.calls.map(call => call.name), ['project_context', 'animation_get', 'animation_save', 'animation_get', 'animation_versions'])
  assert.deepEqual(content, human, 'The fixture must not mutate the human snapshot object.')
})

test('animation followup refuses a fake saved revision and never retries by changing expectedRevision', async () => {
  const content = { frameCount: 30, source: 'source', parameters: [], values: {}, layers: [{ id: 'text', kind: 'text', visible: true, text: 'human', startFrame: 0, endFrame: 30, transform: { x: 4 }, keyframes: {} }], assets: [], audio: [] }
  const c = conversation(createCreativeE2EScenario({ animationId: 'animation' }), 'CREATIVE_CASE3_AFTER', async (name, args) => {
    if (name === 'animation_get') return { result: { id: 'animation', revision: 17, content } }
    if (name === 'animation_save') { assert.equal(args.expectedRevision, 17); return { result: { id: 'animation', revision: 99, content: args.content } } }
    return { result: {} }
  })
  await assert.rejects(c.run(), /case3_saved_version_identity_invalid/u)
  assert.equal(c.calls.filter(call => call.name === 'animation_save').length, 1)
})

function conflictConversation(options = {}) {
  const original = { id: 'native-conflict-animation', revision: 41, content: { title: 'original human title', source: 'function render() {}', layers: [{ id: 'native-text', kind: 'text', visible: true, text: 'Preserved human text' }], assets: [{ id: 'managed-original' }], audio: [{ id: 'managed-audio' }], values: { accent: '#123456' } } }
  const human = { ...structuredClone(original), revision: 42 }; human.content.title = 'Actual later human title'; human.content.source += '\n// actual later human source'
  const suffix = ' · native fixture merge', versions = [structuredClone(original)]; let current = structuredClone(original), saveCount = 0
  const scenario = createCreativeE2EScenario({ animationId: original.id, case3ConflictHumanTitle: human.content.title, case3ConflictHumanSource: human.content.source, case3ConflictAgentSuffix: suffix,
    case3ConflictAfterRead: async info => { assert.deepEqual(info.document, original); current = structuredClone(human); versions.push(structuredClone(human)); await options.afterRead?.(info) } })
  const c = conversation(scenario, 'CREATIVE_CASE3_CONFLICT offline', async (name, args) => {
    if (name === 'animation_get') return { result: structuredClone(options.missingHuman && saveCount === 1 ? original : current) }
    if (name === 'animation_save') {
      saveCount++
      if (saveCount === 1) {
        assert.equal(args.expectedRevision, original.revision); assert.equal(args.content.source, original.content.source)
        return options.staleSuccess ? { result: structuredClone(current) } : options.rejection ?? { error: { code: 'animation_revision_conflict', message: 'Main rejected the old native revision' } }
      }
      assert.equal(args.expectedRevision, human.revision); assert.equal(args.content.source, human.content.source); assert.deepEqual(args.content.assets, human.content.assets); assert.deepEqual(args.content.audio, human.content.audio)
      if (options.mergeRejection) return { error: options.mergeRejection }
      current = { ...structuredClone(human), revision: options.fakeMergedRevision ?? human.revision + 1, content: structuredClone(args.content) }; versions.push(structuredClone(current))
      return { result: structuredClone(current) }
    }
    if (name === 'animation_versions') return { result: versions.map(document => ({ animationId: document.id, revision: document.revision, content: document.content })) }
    return { result: {} }
  })
  return { ...c, scenario, original, human, suffix, current: () => current }
}

test('animation conflict hook holds only after actual read; old native revision rejects then reread merges while preserving human originals', async () => {
  let held = false, release
  const gate = new Promise(resolve => { release = resolve })
  const c = conflictConversation({ afterRead: async info => { assert(info.callId && info.operationId); held = true; await gate } })
  while (!c.calls.some(call => call.name === 'animation_get')) await c.next()
  const continuation = c.next(); await new Promise(resolve => setImmediate(resolve))
  assert(held); assert.equal(c.calls.filter(call => call.name === 'animation_save').length, 0)
  assert.equal(c.current().revision, 42); release(); await continuation; await c.run()
  assert.deepEqual(c.calls.map(call => call.name), ['project_context', 'animation_get', 'animation_save', 'animation_get', 'animation_save', 'animation_get', 'animation_versions'])
  assert.deepEqual(c.calls.filter(call => call.name === 'animation_save').map(call => call.args.expectedRevision), [41, 42])
  assert.equal(c.current().content.title, c.human.content.title); assert.equal(c.current().content.source, c.human.content.source)
  assert.equal(c.current().content.layers[0].text, c.human.content.layers[0].text + c.suffix)
  const rejection = c.scenario.snapshot().trace.filter(row => row.expectedRejection)
  assert.equal(rejection.length, 1); assert.equal(rejection[0].expectedRejection, 'animation_revision_conflict'); assert.equal(rejection[0].evidenceKind, 'native_expected_rejection')
  assert(c.scenario.snapshot().contexts.every(context => context.done))
})

test('animation conflict consumes known native text and MCP rejection shapes without relaxing ordinary fail-fast', async t => {
  for (const [label, rejection] of [
    ['native text', 'AnimationError: The animation changed. Re-read the current version before merging your draft.'],
    ['MCP isError', { isError: true, error: 'animation_revision_conflict' }],
    ['nested result', { result: { error: { code: 'animation_revision_conflict' } } }],
    ['native state', { state: { status: 'error', error: 'animation_revision_conflict' } }],
  ]) await t.test(label, async () => { const c = conflictConversation({ rejection }); await c.run(); assert.equal(c.current().revision, 43) })
})

test('expected conflict cannot accept an old-write success, unrelated failure or missing newer human content', async t => {
  for (const [label, options, expected] of [
    ['unexpected success', { staleSuccess: true }, /expected_native_rejection_missing/u],
    ['wrong rejection', { rejection: { error: 'animation_asset_missing' } }, /expected_native_rejection_missing/u],
    ['no newer human version', { missingHuman: true }, /human_revision_not_advanced/u],
  ]) await t.test(label, async () => {
    const c = conflictConversation(options); await assert.rejects(c.run(), expected)
    assert.equal(c.calls.filter(call => call.name === 'animation_save').length, 1)
    const count = c.calls.length; await assert.rejects(c.next(), expected); assert.equal(c.calls.length, count, 'A failed scenario never emits dependent tools or a retry.')
  })
})

test('post-reread merged save still fails fast for native errors or fake revision and never retries', async t => {
  for (const [label, options, expected] of [
    ['native merge rejected', { mergeRejection: 'animation_revision_conflict' }, /tool_failed:animation_save/u],
    ['fake merged revision', { fakeMergedRevision: 1000 }, /merged_save_identity_invalid/u],
  ]) await t.test(label, async () => {
    const c = conflictConversation(options); await assert.rejects(c.run(), expected)
    assert.equal(c.calls.filter(call => call.name === 'animation_save').length, 2)
    assert.equal(c.calls.filter(call => call.name === 'animation_versions').length, 0)
  })
})
