'use strict'
const assert = require('node:assert/strict')
const objective = 'revise selected prompt', original = 'Morning light', revised = 'Evening light', untouched = 'Unselected violet field'
const answer = 'Updated the selected prompt.'

// Script model decisions, not tool outputs. Only the worker input and linked tool replies can supply IDs and revisions.
async function provider(report) {
  const { startCreativeHarnessFixture } = await import('../creative-harness-fixture.mjs')
  const { creativeScenarioReplies } = await import('../creative-harness-e2e-scenario.mjs')
  const turns = report.model = []
  let read, apply
  return startCreativeHarnessFixture({ host: '127.0.0.1', delayMs: 0, scenario: {
    finalText: () => answer,
    selectCalls({ body, tools, userText, call }) {
      const names = tools.map(t => t.function?.name ?? t.name).sort()
      const step = { names, model: body.model }; turns.push(step)
      assert.equal(body.model, 'fixture-agent')
      assert.deepEqual(names, ['canvas_apply', 'canvas_read'])
      assert(!JSON.stringify(body).includes(untouched), 'Unselected text reached model')
      assert(userText.includes(objective), 'Not the requested worker input')
      if (!read) {
        const workflowId = userText.match(/"workflowId":"([^"]+)"/)?.[1]
        assert(workflowId, 'No workflow ID in worker prompt')
        read = call('canvas_read', { workflowId })
        step.emit = 'canvas_read'
        return [read]
      }
      const receipt = creativeScenarioReplies(body).get((apply ?? read).id)
      step.receipt = { state: receipt?.state, operationId: receipt?.operationId, error: receipt?.error || receipt?.text }
      if (!apply) {
        assert.equal(receipt?.state, 'read')
        const { nodes, writable, workflowId, revision } = receipt.result
        assert.equal(nodes.length, 1)
        const { id, type, position, label, text } = nodes[0]
        assert.deepEqual(writable, [id]); assert.equal(type, 'prompt'); assert.equal(text, original)
        apply = call('canvas_apply', { workflowId, expectedGraphRevision: revision, operations: [
          { type: 'replace_nodes', nodes: [{ id, type, position, data: { label, text: revised } }] },
        ] })
        step.emit = 'canvas_apply'
        return [apply]
      }
      assert.equal(receipt?.state, 'completed')
      assert(!report.applied, 'Unexpected duplicate model turn')
      report.applied = { operationId: receipt.operationId, revision: receipt.result.graphRevision }
      return []
    },
  } })
}
module.exports = { provider, objective, original, revised, untouched, answer }
