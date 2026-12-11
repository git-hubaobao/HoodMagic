import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { creativeScenarioReplies } from './creative-harness-e2e-scenario.mjs'

export const AUTONOMY_CANVAS_ROOT_TURN_ID = 'original-r2-goal-only-request'
export const AUTONOMY_CANVAS_GOAL_TEXT = '请自主创建一个可人工续改的画板：保留“蓝色产品主体”的提示词节点，建立正常图片生成节点，并将提示词连接到图片节点的prompt输入。请自行发现已授权能力、选择工具、保存并读回核验；本次只制作工作流，不提交任何媒体生成。'
export const AUTONOMY_CANVAS_GOAL_PROPOSAL = {
  purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'editable-workflow', kind: 'workflow', source: 'created' }], requirements: [
    { id: 'preserve-product-instruction', kind: 'canvas_graph', targetSlot: 'editable-workflow', exact: false, nodes: [{ key: 'instruction', type: 'prompt', data: { text: '蓝色产品主体' } }], edges: [] },
    { id: 'complete-connected-editable-workflow', kind: 'canvas_graph', targetSlot: 'editable-workflow', exact: true, nodes: [{ key: 'instruction', type: 'prompt', data: { text: '蓝色产品主体' } }, { key: 'image', type: 'image_generation', data: { modelConfigId: 'r2-local-media-fixture-never-invoked', prompt: '', functionMode: 'generate' } }], edges: [{ source: 'instruction', sourceHandle: 'text', target: 'image', targetHandle: 'prompt', order: 0 }] },
  ],
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
const result = receipt => object(receipt.result ?? receipt)
const sha = text => createHash('sha256').update(text).digest('hex')

/** A deterministic model protocol scenario, never a business-service mock.
 * Production Main must discover, validate, execute, persist and read back each
 * tool. It must also schedule the second input; this helper cannot do so.
 * It deliberately invokes no media model, supplier, OAuth or upload. */
export function createAutonomyCanvasScenario({ rootTurnId = AUTONOMY_CANVAS_ROOT_TURN_ID, originalText = AUTONOMY_CANVAS_GOAL_TEXT } = {}) {
  const state = {
    rootTurnId, originalText, goalProposal: structuredClone(AUTONOMY_CANVAS_GOAL_PROPOSAL), workflowId: '', taskId: '',
    firstGraph: undefined, finalGraph: undefined, repairRequestSeen: false, rootReplyEnded: false, completedInitial: false, completedRepair: false,
    schemaReads: [], calls: [], toolReceipts: [],
  }
  function* fullSchema(toolName, load) {
    const pinned = result(load).tools.find(tool => tool.name === toolName)
    assert.ok(pinned, `Current schema identity missing for ${toolName}`)
    let text = '', offset = 0, pages = 0
    for (;;) {
      const page = result(yield { name: 'native_schema_read', args: { toolName, schemaType: 'input', expectedSchemaHash: pinned.schemaHash, offset, limit: 8000 } })
      assert.equal(page.schemaHash, pinned.schemaHash); assert.equal(page.offset, offset)
      text += String(page.text); pages++
      if (!page.hasMore) break
      assert.ok(Number(page.nextOffset) > offset); offset = Number(page.nextOffset)
    }
    assert.ok(Object.hasOwn(JSON.parse(text), 'type'), `Incomplete schema for ${toolName}`)
    state.schemaReads.push({ toolName, schemaHash: pinned.schemaHash, characters: text.length, pages, fullSchemaSha256: sha(text) })
  }
  function* initial() {
    const discovery = result(yield { name: 'native_modules', args: { query: 'canvas', limit: 50 } })
    assert.ok(discovery.items.some(item => item.name === 'canvas_read')); assert.ok(discovery.items.some(item => item.name === 'canvas_apply'))
    const goalLoad = yield { name: 'native_load_modules', args: { modules: [], toolNames: ['native_goal_propose'] } }
    yield* fullSchema('native_goal_propose', goalLoad)
    const proposed = result(yield { name: 'native_goal_propose', args: state.goalProposal })
    assert.equal(proposed.state, 'policy_admitted'); assert.equal(proposed.source, 'Main_policy'); assert.equal(proposed.contractVersion, 2)
    const createLoad = yield { name: 'native_load_modules', args: { modules: [], toolNames: ['project_create_task'] } }
    yield* fullSchema('project_create_task', createLoad)
    const made = result(yield { name: 'project_create_task', args: { kind: 'canvas', title: '蓝色产品 · 可编辑工作流' } })
    assert.equal(typeof made.workflowId, 'string'); assert.equal(typeof made.workspaceItemId, 'string')
    state.workflowId = made.workflowId; state.taskId = made.workspaceItemId
    // Deliberately make one correctable selection error and consume the actual
    // field diagnostic in this same model turn before selecting the module.
    const rejected = yield { name: 'native_load_modules', args: { modules: [], toolNames: ['canvas_apply', 'canvas_read'] }, expectedRejection: 'native_tool_selection_invalid' }
    assert.equal(rejected.effect, 'none'); assert.equal(rejected.diagnostics[0].path, '$.toolNames[0]'); assert.equal(rejected.diagnostics[0].recovery, 'after_correction')
    const editLoad = yield { name: 'native_load_modules', args: { modules: ['canvas'], toolNames: ['canvas_apply', 'canvas_read'] } }
    yield* fullSchema('canvas_apply', editLoad); yield* fullSchema('canvas_read', editLoad)
    const original = result(yield { name: 'canvas_read', args: { workflowId: state.workflowId } })
    assert.equal(original.id, state.workflowId); assert.deepEqual(original.nodes, []); assert.deepEqual(original.edges, [])
    const added = result(yield { name: 'canvas_apply', args: { workflowId: state.workflowId, expectedGraphRevision: Number(original.revision), operations: [{ type: 'add_nodes', nodes: [
      { id: 'model-local-prompt-key', type: 'prompt', position: { x: 40, y: 80 }, data: { label: '保留主体', text: '蓝色产品主体' } },
      { id: 'model-local-image-key', type: 'image_generation', position: { x: 450, y: 80 }, data: { label: '正常图片生成', providerProfileId: 'r2-local-media-fixture', modelConfigId: 'r2-local-media-fixture-never-invoked', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1, prompt: '', functionMode: 'generate' } },
    ] }] } })
    assert.equal(added.workflow.nodes.length, 2)
    state.firstGraph = result(yield { name: 'canvas_read', args: { workflowId: state.workflowId } })
    assert.equal(state.firstGraph.nodes.length, 2); assert.equal(state.firstGraph.edges.length, 0)
    const bindingLoad = yield { name: 'native_load_modules', args: { modules: [], toolNames: ['native_goal_read'] } }
    yield* fullSchema('native_goal_read', bindingLoad)
    const binding = result(yield { name: 'native_goal_read', args: {} })
    assert.equal(binding.rootTurnId, rootTurnId)
    assert.ok(binding.goal.bindings.some(item => item.slotId === 'editable-workflow' && item.ref.kind === 'workflow' && item.ref.id === state.workflowId))
  }
  function* repair() {
    const load = yield { name: 'native_load_modules', args: { modules: ['canvas'], toolNames: ['canvas_apply', 'canvas_read'] } }
    yield* fullSchema('canvas_apply', load); yield* fullSchema('canvas_read', load)
    const current = result(yield { name: 'canvas_read', args: { workflowId: state.workflowId } })
    assert.deepEqual(current.nodes.map(node => node.id), state.firstGraph.nodes.map(node => node.id)); assert.equal(current.edges.length, 0)
    const prompt = current.nodes.find(node => node.type === 'prompt'), image = current.nodes.find(node => node.type === 'image_generation')
    assert.ok(prompt && image)
    yield { name: 'canvas_apply', args: { workflowId: state.workflowId, expectedGraphRevision: current.revision, operations: [{ type: 'connect_edges', edges: [{ id: 'model-local-edge-key', sourceNodeId: prompt.id, sourceHandle: 'text', targetNodeId: image.id, targetHandle: 'prompt', order: 0 }] }] } }
    state.finalGraph = result(yield { name: 'canvas_read', args: { workflowId: state.workflowId } })
    assert.deepEqual(state.finalGraph.nodes.map(node => node.id), state.firstGraph.nodes.map(node => node.id)); assert.equal(state.finalGraph.edges.length, 1)
  }
  let iterator = initial(), pending
  const scenario = {
    selectCalls({ body, userText, call }) {
      let receipt
      if (pending) {
        receipt = creativeScenarioReplies(body).get(pending.id)
        assert.ok(receipt, `Exact reply missing for ${pending.name}`)
        if (pending.expectedRejection) { assert.equal(receipt.effect, 'none'); assert.equal(receipt.code, pending.expectedRejection) }
        else { assert.equal(receipt.error, undefined, `Unexpected tool error ${pending.name}: ${JSON.stringify(receipt)}`); assert.doesNotMatch(String(receipt.state), /unknown|failed/u) }
        state.toolReceipts.push({ tool: pending.name, callId: pending.id, receipt }); pending = undefined
      }
      if (state.completedInitial && !state.repairRequestSeen) {
        if (!userText.includes('Main_missing_conditions')) { state.rootReplyEnded = true; return [] }
        state.repairRequestSeen = true; iterator = repair()
        assert.ok(userText.includes(originalText)); assert.ok(userText.includes('preserve-product-instruction')); assert.ok(userText.includes('complete-connected-editable-workflow'))
      }
      if (state.completedRepair) return []
      const step = iterator.next(receipt)
      if (step.done) { if (state.repairRequestSeen) state.completedRepair = true; else state.completedInitial = true; state.rootReplyEnded ||= !state.repairRequestSeen; return [] }
      const selected = call(step.value.name, step.value.args)
      pending = { name: step.value.name, id: selected.id, ...(step.value.expectedRejection ? { expectedRejection: step.value.expectedRejection } : {}) }
      state.calls.push({ ...step.value, callId: selected.id, phase: state.repairRequestSeen ? 'repair' : 'initial' })
      return [selected]
    },
    finalText: () => state.completedRepair ? '已补齐缺少的连接并读回核验；原画板和节点身份保持，可打开继续人工修改。' : '已保存原生画板与两个节点，本轮尚缺提示词连接；保留现有结果供后续补齐。',
  }
  return { state, scenario }
}
