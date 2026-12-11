'use strict'

// Supplemental checks on the caller's existing owned EXE/profile. No storage
// seeding, replacement bridge, model account, process or permission is added.
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const primary = require('./creative-assistant-autonomy-package-qa.cjs')
const recovery = require('./creative-assistant-autonomy-recovery-package-qa.cjs')
const locator = require('./creative-assistant-autonomy-locator-package-qa.cjs')
const native = require('./creative-native-tools-package-qa.cjs')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const rx = (zh, en) => new RegExp(`^(${zh}|${en})$`, 'u')
const frame = page => page.evaluate(async () => { await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); await new Promise(done => setTimeout(done, 400)) })
const anchor = page => page.locator('.creative-messages').evaluate(node => {
  const box = node.getBoundingClientRect(), first = [...node.querySelectorAll('[data-message-id]')].find(item => item.getBoundingClientRect().bottom > box.top + 2)
  return { messageId: first?.dataset.messageId, offset: first ? first.getBoundingClientRect().top - box.top : null, top: node.scrollTop, maximum: node.scrollHeight - node.clientHeight }
})

async function runPendingPolicyAndAnchor(t) {
  let before
  return recovery.runStopPending(t, {
    kind: 'approval', prepareConversation: locator.prepareConversation,
    beforeReviewDispatch: async () => {
      await t.s.page.locator('.creative-messages').hover(); await t.s.page.mouse.wheel(0, -700)
      await frame(t.s.page); before = await anchor(t.s.page)
      assert(before.messageId && before.maximum - before.top > 60)
    },
    observePending: async ({ owner, original, title }) => {
      await t.check('L06-actual-original-review-insertion-retains-human-message-anchor', async () => {
        await frame(t.s.page); const after = await anchor(t.s.page)
        assert.equal(after.messageId, before.messageId); assert(Math.abs(after.offset - before.offset) < 4)
        await t.capture('r2-real-review-insertion-retains-anchor')
        return { owner, original, before, after, boundary: 'Real model HTTP was held before issuing its native write, while a real wheel established a previous message anchor. The actual original pending review was then inserted through official runtime/Main. No synthetic DOM/history/event.' }
      })
      await t.check('R01-actual-policy-switch-retains-original-pending-runtime-review', async () => {
        await native.policy(t, 'automatic'); await frame(t.s.page)
        const approvals = (await t.api({ type: 'toolApprovals', ...owner, includeResolved: true })).result
        const retained = approvals.find(row => row.id === original.id)
        assert.equal(retained.status, 'pending'); assert.equal(retained.turnId, original.turnId)
        assert.equal((await t.s.snapshot()).documents.filter(row => row.value.title === title).length, 0)
        assert.equal(await t.s.page.locator(`[data-approval-id="${original.id}"][data-approval-status=pending]`).count(), 1)
        await t.capture('r2-policy-switch-original-pending-not-approved')
        return { owner, original, retained, nativeDocumentCount: 0, policy: 'automatic', boundary: 'Actual settings policy switch while a live official-runtime original write waits. Policy save does not provide a verdict or execute the admitted manual call. Outer recovery stops this same original review afterward.' }
      })
    },
  })
}

async function runReadGroupsAndHumanAnchor(t) {
  const p = t.s.page, originalChain = t.report.checks.find(row => row.id === 'A01-A02-A06-A07-A08-actual-package-goal-only-native-canvas-and-automatic-missing-edge-repair' && row.status === 'Passed')
  assert(originalChain)
  const session = (await t.s.snapshot()).sessions.find(row => row.value.messages.some(message => message.turnId === originalChain.rootTurnId))
  assert(session); await primary.selectConversation(t, session.id)
  const prior = t.ux.selectCalls, marker = 'UX_R2_ACTUAL_READ_GROUP_' + Date.now(), trace = []
  const { creativeScenarioReplies } = await import(pathToFileURL(path.join(__dirname, 'creative-harness-e2e-scenario.mjs')).href)
  let pending, loaded, stage = 0
  t.ux.selectCalls = async context => {
    if (!context.userText.includes(marker)) return prior(context)
    if (pending) {
      const receipt = creativeScenarioReplies(context.body).get(pending.id)
      assert(receipt && !receipt.error, JSON.stringify(receipt)); trace.push({ tool: pending.function.name, callId: pending.id, receipt })
      if (pending.function.name === 'native_load_modules') loaded = receipt.result ?? receipt
      if (pending.function.name === 'native_schema_read') { const schema = receipt.result ?? receipt; assert.equal(schema.hasMore, false); JSON.parse(schema.text) }
      pending = undefined
    }
    const steps = [
      ['native_load_modules', { modules: ['canvas'], toolNames: ['canvas_read'] }],
      ['native_schema_read', () => ({ toolName: 'canvas_read', schemaType: 'input', expectedSchemaHash: loaded.tools.find(row => row.name === 'canvas_read').schemaHash, offset: 0, limit: 8000 })],
      ['canvas_read', { workflowId: originalChain.workflowId }],
      ['canvas_read', { workflowId: originalChain.workflowId }],
      ['canvas_read', { workflowId: originalChain.workflowId }],
    ], step = steps[stage++]
    if (!step) return []
    pending = context.call(step[0], typeof step[1] === 'function' ? step[1]() : step[1]); return [pending]
  }
  try {
    const beforeIds = new Set((await t.s.snapshot()).sessions.find(row => row.id === session.id).value.messages.map(message => message.id))
    await p.locator('.creative-composer textarea').fill(marker + ' Read the existing editable workflow without changing it.')
    await t.s.click(p.getByRole('button', { name: rx('发送', 'Send'), exact: true }), 'send an explicit read-only native workflow request')
    const message = await waitFor(async () => (await t.s.snapshot()).sessions.find(row => row.id === session.id).value.messages.find(row => row.role === 'user' && !beforeIds.has(row.id)), 'one original native reading input')
    await waitFor(async () => { const state = (await t.api({ type: 'readiness', sessionId: session.id })).result; return state.run.turnId === message.turnId && state.run.state === 'completed' }, 'official runtime completes actual consecutive reads')
    t.report.finalReadGroupOriginal = { sessionId: session.id, turnId: message.turnId, workflowId: originalChain.workflowId, trace }
    t.save()
    await inspectExistingReadGroup(t, t.report.finalReadGroupOriginal)
  } finally { t.ux.selectCalls = prior; t.save() }
}

async function inspectExistingReadGroup(t, original) {
    const p = t.s.page, { sessionId, turnId, workflowId, trace = [] } = original
    const stored = (await t.s.snapshot()).sessions.find(row => row.id === sessionId)
    assert(stored?.value.messages.some(message => message.role === 'user' && message.turnId === turnId), 'Read the exact already admitted original input only')
    await primary.selectConversation(t, sessionId)
    const state = (await t.api({ type: 'readiness', sessionId })).result
    assert.equal(state.run.turnId, turnId); assert.equal(state.run.state, 'completed')
    await t.check('S06-actual-consecutive-read-group-and-every-original-receipt', async () => {
      const activity = p.locator(`.creative-turn-activity[data-turn-id="${turnId}"]`)
      await activity.waitFor(); if (!await activity.evaluate(node => node.open)) await t.s.click(activity.locator(':scope > summary'), 'open actual original-turn activity')
      const grouped = activity.locator('.creative-execution-receipts').filter({ hasText: /3 (次读取|reads)/u })
      await grouped.waitFor({ state: 'attached' })
      assert.equal(await grouped.count(), 1)
      if (!await grouped.evaluate(node => node.open)) await t.s.click(grouped.locator(':scope > summary'), 'show every original receipt in the real consecutive-read group')
      await waitFor(async () => await grouped.locator('.creative-activity').count() === 3, 'React mounts every actual original receipt after the native disclosure toggle')
      const rows = await grouped.locator('.creative-activity').evaluateAll(nodes => nodes.map(node => ({ partId: node.dataset.partId, tool: node.dataset.toolId, turnId: node.dataset.turnId })))
      assert.equal(rows.length, 3); assert.equal(new Set(rows.map(row => row.partId)).size, 3)
      assert(rows.every(row => row.tool === 'canvas_read' && row.turnId === turnId))
      if (trace.length) assert.equal(trace.filter(row => row.tool === 'canvas_read').length, 3)
      await t.capture('r2-actual-group-all-three-original-read-receipts')
      return { originalTurnId: turnId, workflowId, rows, trace, originalNeverResubmitted: true, boundary: 'Three actual distinct official-runtime native reads of the same saved editable graph. One computed group exposes all three unique original call receipt rows. No fake events or receipt-list seed. An optional same-original recovery only observes existing controls and never resends the input.' }
    })
    await t.check('L06-actual-details-fold-anchor-and-human-wheel-takeover', async () => {
      // Establish an actual human reading position first. At the bottom, a
      // disclosure legitimately follows the bottom and has no retained anchor.
      const activities = p.locator('.creative-turn-activity')
      const oldActivity = activities.nth((await activities.count()) - 2)
      const summary = oldActivity.locator(':scope > summary')
      await p.locator('.creative-messages').hover(); await p.mouse.wheel(0, -120); await frame(p)
      const first = await anchor(p); assert(first.messageId && first.maximum - first.top > 60)
      assert(await summary.evaluate(node => { const a = node.getBoundingClientRect(), b = node.closest('.creative-messages').getBoundingClientRect(); return a.top >= b.top && a.bottom <= b.bottom }), 'Use an already visible disclosure without scrolling the reading anchor to it')
      await t.s.click(summary, 'toggle the actual visible original activity disclosure')
      await frame(p); const folded = await anchor(p)
      assert.equal(folded.messageId, first.messageId); assert(Math.abs(folded.offset - first.offset) < 4)
      const delta = folded.top > 100 ? -300 : 300
      await p.locator('.creative-messages').hover(); await p.mouse.wheel(0, delta); await frame(p)
      const human = await anchor(p); assert(Math.abs(human.top - folded.top) > 30, 'A real later wheel must take over the previous restoration anchor')
      await frame(p); const stable = await anchor(p)
      assert.equal(stable.messageId, human.messageId); assert(Math.abs(stable.offset - human.offset) < 4)
      await t.capture('r2-folding-retains-anchor-real-human-wheel-takes-over')
      return { first, folded, human, stable, boundary: 'Original real activity disclosure changes by its DOM control click; reading uses real wheel input and measured message identity/offset after400ms. No DOM layout insertion or synthetic scroll event.' }
    })
}

module.exports = { runPendingPolicyAndAnchor, runReadGroupsAndHumanAnchor, inspectExistingReadGroup }
