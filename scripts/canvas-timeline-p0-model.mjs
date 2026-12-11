import assert from 'node:assert/strict'
import { creativeScenarioReplies } from './creative-harness-e2e-scenario.mjs'

export const prompt = 'P0_TIMELINE: Cut a five-second editable opening using the attached local videos. P0 source A: [0s, 2s). P0 source B: [2s, 5s). Keep source audio. Leave the connected timeline in this Canvas and read it back. No export, generation or upload.'

/** Only the loopback model's tool choices are scripted; all receipts come from Main. */
export function createScenario(getSetup) {
  const state = { calls: [], receipts: [], reads: [], done: false }
  let pending
  function* tools({ workflowId, timelineName, sources }) {
    const names = ['canvas_read', 'canvas_sequence_create']
    const loaded = yield ['native_load_modules', { modules: ['canvas'], toolNames: names }]
    for (const name of names) {
      const contract = loaded.tools.find(tool => tool.name === name)
      assert(contract?.schemaHash, `Missing advertised ${name} schema`)
      let offset = 0, text = ''
      for (;;) {
        const page = yield ['native_schema_read', { toolName: name, schemaType: 'input', expectedSchemaHash: contract.schemaHash, offset, limit: 8000 }]
        assert.equal(page.schemaHash, contract.schemaHash)
        assert.equal(page.offset, offset)
        text += page.text
        if (!page.hasMore) break
        assert(page.nextOffset > offset)
        offset = page.nextOffset
      }
      assert.equal(JSON.parse(text).type, 'object')
    }
    const before = yield ['canvas_read', { workflowId }]
    assert.equal(before.id, workflowId)
    for (const source of sources) assert(before.nodes.some(node => node.id === source.nodeId && node.type === 'video_asset'))
    state.reads.push(before)
    const receipt = yield ['canvas_sequence_create', { workflowId, expectedGraphRevision: before.revision, name: timelineName,
      clips: [{ nodeId: sources[0].nodeId, inMs: 0, outMs: 2000 }, { nodeId: sources[1].nodeId, inMs: 2000, outMs: 5000 }] }]
    assert.notEqual(receipt.ok, false, JSON.stringify(receipt))
    const after = yield ['canvas_read', { workflowId }]
    assert.equal(after.id, workflowId)
    assert(after.revision > before.revision)
    assert.equal(after.nodes.filter(node => node.type === 'edit_sequence').length, 1)
    state.reads.push(after)
  }
  let steps
  const scenario = {
    selectCalls({ body, userText, call }) {
      assert(userText.includes(prompt), 'Unexpected model turn in P0 fixture')
      assert(!body.messages.some(row => Array.isArray(row.content) && row.content.some(part => part.type !== 'text')), 'P0 text fixture must not receive media')
      assert(!JSON.stringify(body.messages).includes('data:video/'), 'P0 fixture must not receive embedded video')
      steps ??= tools(getSetup())
      let result
      if (pending) {
        const receipt = creativeScenarioReplies(body).get(pending.id)
        assert(receipt, `Missing Main receipt for ${pending.name}`)
        assert(!receipt.isError && !receipt.error && !['failed', 'unknown', 'rejected', 'blocked', 'outcome_unknown'].includes(receipt.state), JSON.stringify(receipt))
        state.receipts.push({ ...pending, receipt })
        pending = undefined
        result = receipt.result ?? receipt
      }
      const step = steps.next(result)
      if (step.done) { state.done = true; return [] }
      const [name, args] = step.value
      const request = call(name, args)
      pending = { id: request.id, name, args }
      state.calls.push(pending)
      return [request]
    },
    finalText: () => 'The editable timeline was saved and read back from Canvas.',
  }
  return { scenario, state }
}
