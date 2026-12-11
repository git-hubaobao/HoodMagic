'use strict'

// Caller owns this isolated packaged App and its explicit local MCP grant.
// Business actions use the real SDK or actual composer; native reads use the
// public preload. No database writes, replacement bridge or private IPC.
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const ui = require('./creative-assistant-autonomy-package-qa.cjs')
const native = require('./creative-native-tools-package-qa.cjs')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const rx = (zh, en) => new RegExp(`^(${zh}|${en})$`, 'u')
const request = p => p.getByRole('textbox', { name: rx('创作需求', 'Creative request'), exact: true })

async function run(t, { preparedOriginals } = {}) {
  const p = t.s.page, prior = t.ux.selectCalls
  const { creativeScenarioReplies } = await import(pathToFileURL(path.join(__dirname, 'creative-harness-e2e-scenario.mjs')).href)
  const { createRuntimeDiscoveryFixture } = await import(pathToFileURL(path.join(__dirname, 'creative-runtime-discovery-fixture.mjs')).href)
  await native.policy(t, 'automatic')
  const owner = { projectId: t.mcp.binding.projectId, sessionId: t.mcp.binding.sessionId }
  const external = async (name, args, token) => {
    const response = await t.client.callTool({ name, arguments: args, _meta: { 'hoodmagic/operationToken': token } })
    assert.notEqual(response.isError, true, JSON.stringify(response))
    assert.equal(response.structuredContent.effect, 'committed')
    return response.structuredContent.result
  }
  let current
  if (preparedOriginals) {
    assert.equal(preparedOriginals.length, 3)
    for (const original of preparedOriginals) { assert.equal(original.result.state, 'completed'); assert.equal(original.result.receipt.effect, 'committed') }
    current = preparedOriginals[2].result.receipt.result
    assert(preparedOriginals.every(row => row.result.receipt.result.id === current.id))
  } else {
    current = await external('animation_create', { title: 'Eighth package separate editable source', template: 'title' }, 'eighth-animation-prepare-create')
    current = await external('animation_trash', { animationId: current.id, expectedRevision: current.revision }, 'eighth-animation-prepare-trash')
    current = await external('animation_set_projects', { animationId: current.id, expectedRevision: current.revision, projectIds: [] }, 'eighth-animation-prepare-detach')
  }
  // Public get intentionally excludes trash. Read its real catalog and complete
  // retained version history instead; never restore it to satisfy a test read.
  const readTrashed = id => p.evaluate(async id => ({ catalog: (await window.videoTool.animation.listCatalog({ trash: true, projectId: 'all', limit: 100 })).items.find(row => row.id === id), versions: await window.videoTool.animation.versions(id) }), id)
  const before = await readTrashed(current.id)
  assert.equal(before.catalog.revision, current.revision)
  const traces = [], states = new Map()
  const createState = marker => ({ marker, discovery: createRuntimeDiscoveryFixture(), step: 0, pending: null, linked: [], current: marker === 'UX_R2_EIGHTH_MANDATORY' ? current : undefined })
  for (const marker of ['UX_R2_EIGHTH_MANDATORY', 'UX_R2_EIGHTH_PROTECTED']) states.set(marker, createState(marker))
  t.ux.selectCalls = async context => {
    const state = [...states.values()].find(item => context.userText.includes(item.marker))
    if (!state) return prior(context)
    if (state.pending) {
      const receipt = creativeScenarioReplies(context.body).get(state.pending.id)
      assert(receipt, 'The actual official runtime must receive its original tool result.')
      if (state.pending.tool === 'animation_trash') { assert.equal(receipt.effect, 'none'); assert.equal(receipt.code, 'animation_deletion_blocked') }
      else if (state.pending.tool === 'animation_purge') { assert.equal(receipt.effect, 'none'); assert.equal(receipt.code, 'tool_approval_rejected') }
      else { assert(!receipt.error && !receipt.isError, JSON.stringify(receipt)); if (state.pending.tool === 'animation_deletion_impact') state.impact = receipt.result; else state.current = receipt.result }
      state.linked.push({ ...state.pending, receipt }); state.pending = null
    }
    const steps = state.marker === 'UX_R2_EIGHTH_MANDATORY' ? [
      ['animation_deletion_impact', () => ({ animationId: state.current.id })],
      ['animation_purge', () => ({ animationId: state.current.id, expectedRevision: state.current.revision, impactFingerprint: state.impact.impactFingerprint })],
    ] : [
      ['animation_create', () => ({ title: 'Eighth package active source remains protected', template: 'title' })],
      ['animation_trash', () => ({ animationId: state.current.id, expectedRevision: state.current.revision })],
    ]
    const step = steps[state.step]
    if (!step) return []
    const discovery = state.discovery(context.body, context.call, step[0]); if (discovery) return [discovery]
    const args = step[1](), call = context.call(step[0], args); call.function.arguments = JSON.stringify({ input: args })
    state.pending = { id: call.id, tool: step[0], args }; state.step++; traces.push({ marker: state.marker, ...state.pending }); return [call]
  }
  const readiness = async () => (await t.api({ type: 'readiness', sessionId: owner.sessionId })).result
  const send = async marker => {
    await ui.selectConversation(t, owner.sessionId)
    const old = (await t.s.snapshot()).sessions.find(row => row.id === owner.sessionId).value.messages.filter(row => row.role === 'user').map(row => row.turnId)
    await request(p).fill(marker + ' Inspect the exact native animation, preserve its editable source when deletion is refused, and report the original result.')
    await t.s.click(p.getByRole('button', { name: rx('发送', 'Send'), exact: true }), 'send the actual native lifecycle goal')
    return waitFor(async () => (await t.s.snapshot()).sessions.find(row => row.id === owner.sessionId).value.messages.find(row => row.role === 'user' && !old.includes(row.turnId)), 'one actual original input')
  }
  try {
    await t.check('R01-eighth-actual-mandatory-confirmation-after-historical-terminal-receipts', async () => {
      const input = await send('UX_R2_EIGHTH_MANDATORY'), state = states.get('UX_R2_EIGHTH_MANDATORY')
      const approval = await waitFor(async () => (await t.api({ type: 'toolApprovals', ...owner })).result.find(row => row.toolName === 'animation_purge' && row.turnId === input.turnId), 'actual mandatory approval under automatic policy', 90000)
      assert.equal(approval.status, 'pending'); assert.equal(state.impact.canPurge, true)
      assert.deepEqual(await readTrashed(current.id), before)
      const row = p.locator(`[data-approval-id="${approval.id}"][data-approval-status=pending]`); await row.waitFor()
      assert.equal(await row.count(), 1); assert((await row.textContent()).includes(current.content.title))
      await t.capture('r2-eighth-animation-original-mandatory-review')
      await t.s.click(row.getByRole('button', { name: rx('拒绝此次操作', 'Reject action'), exact: true }), 'refuse the actual original permanent deletion')
      await waitFor(async () => { const value = await readiness(); if (['failed', 'reconciliation_required'].includes(value.run.state)) throw Error(JSON.stringify(value.run)); return value.run.turnId === input.turnId && value.run.state === 'completed' }, 'same original purge refusal returns through official runtime', 90000)
      const after = await readTrashed(current.id), gates = (await t.api({ type: 'effectGates', ...owner, includeResolved: true })).result
      assert.deepEqual(after, before); assert.equal(gates.length, 0); assert.equal(state.linked.filter(row => row.tool === 'animation_purge').length, 1)
      return { owner, originalTurnId: input.turnId, approval, impact: state.impact, before, after, linked: state.linked, gates, boundary: 'Actual eighth EXE; explicit SDK create/trash/detach completed before a new official-runtime input. Historical terminal dispatch targets do not create a current source claim. Actual unique mandatory approval was rejected; no purge, replay or unknown gate.' }
    })
    await t.check('R02-eighth-actual-active-source-trash-refusal-known-none-without-gate', async () => {
      const input = await send('UX_R2_EIGHTH_PROTECTED'), state = states.get('UX_R2_EIGHTH_PROTECTED')
      await waitFor(async () => { const value = await readiness(); if (['failed', 'reconciliation_required'].includes(value.run.state)) throw Error(JSON.stringify(value.run)); return value.run.turnId === input.turnId && value.run.state === 'completed' }, 'current input source protection returns known refusal', 90000)
      const after = await p.evaluate(id => window.videoTool.animation.get(id), state.current.id), gates = (await t.api({ type: 'effectGates', ...owner, includeResolved: true })).result
      assert.equal(after.revision, 1); assert(!after.deletedAt); assert.equal(gates.length, 0)
      assert.equal(state.linked.filter(row => row.tool === 'animation_create').length, 1)
      assert.equal(state.linked.filter(row => row.tool === 'animation_trash').length, 1)
      await t.capture('r2-eighth-animation-known-before-write-refusal')
      return { owner, originalTurnId: input.turnId, after, linked: state.linked, gates, boundary: 'Actual eighth EXE and official runtime create once then trash in the same live root. Active artifactRefs remain protected; exact native guard returns known effect:none/not_executed with unchanged revision and zero gate. This does not claim that active source trash succeeded.' }
    })
  } finally { t.ux.selectCalls = prior; t.save() }
  return t
}
module.exports = { run }
