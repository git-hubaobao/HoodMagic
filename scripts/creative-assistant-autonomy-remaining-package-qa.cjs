'use strict'

// The caller owns the actual packaged App, isolated profile, explicit inbound
// MCP grant and existing local deterministic model fixture. This file neither
// launches an App nor creates credentials, providers, transport or seeded rows.
// A checkpoint is written before each submission. Re-entry observes the exact
// originals; it never replaces an uncertain call with a new operation identity.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { stored } = require('./creative-assistant-ux-session-controls.cjs')
const { policy } = require('./creative-native-tools-package-qa.cjs')
const { selectConversation } = require('./creative-assistant-autonomy-package-qa.cjs')
const root = path.resolve(__dirname, '..')
const button = (p, name) => p.getByRole('button', { name, exact: true })
const labels = {
  request: /^(创作需求|Creative request)$/u, send: /^(发送|Send)$/u,
  queue: /^(加入队列|Queue input)$/u, model: /^(会话模型|Chat model)$/u,
  newChat: /^(新会话|New chat)$/u, add: /^(添加|Add)$/u,
}
const composer = t => t.s.page.getByTestId('creative-composer')
const session = async (t, id) => (await t.s.snapshot()).sessions.find(row => row.id === id)
const ready = async (t, id) => (await t.api({ type: 'readiness', sessionId: id })).result
const operation = (t, projectId, id) => stored(t, projectId).operations.find(row => row.id === id)
const jsonClone = value => JSON.parse(JSON.stringify(value))
const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

function executionObjectiveText(body, userText) {
  const messages = Array.isArray(body?.messages) ? body.messages : Array.isArray(body?.input) ? body.input : undefined
  const text = content => typeof content === 'string' ? content : Array.isArray(content) ? content.map(part => part.text ?? '').join('\n') : ''
  const contents = messages ? [...messages].reverse().filter(message => message.role === 'user').map(message => text(message.content)) : [text(userText)]
  for (const content of contents) for (const line of content.split(/\r?\n/u).reverse()) {
    if (!line.startsWith('{"fullManifest":')) continue
    const objective = JSON.parse(line).context?.admission?.executionObjective?.text
    assert.equal(typeof objective, 'string', 'Match only the latest Main fullManifest admission objective')
    return objective
  }
  return undefined
}
const holdToken = objective => objective?.match(/^UX_CONTROL_HOLD\s+(\S+)(?:\s|$)/u)?.[1] ?? null

function checkpoint(t) {
  const profile = path.resolve(t.media.profile)
  const relative = path.relative(path.join(root, 'tmp/creative-runtime'), profile)
  assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Use only this task-owned isolated profile.')
  const file = path.join(t.output, 'remaining-package-qa-checkpoint.json')
  const value = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { version: 1, profile, createdAt: new Date().toISOString() }
  assert.equal(value.profile, profile, 'A checkpoint cannot be transferred to another profile.')
  const save = () => fs.writeFileSync(file, JSON.stringify(value, null, 2))
  save()
  return { value, file, save }
}

function recordUnrun(t, id, scenario, reason, observations = {}) {
  const entry = { id, status: 'Unrun', scenario, layers: ['P'], reason, ...observations, finishedAt: new Date().toISOString() }
  t.report.checks.push(entry); t.save(); return entry
}

async function attempt(t, name, execute) {
  const file = path.join(t.output, `remaining-${name}-attempt-${Date.now()}-${randomUUID().slice(0, 6)}.json`)
  const result = { status: 'Unrun', startedAt: new Date().toISOString(), artifact: file,
    boundary: 'Actual packaged controls and production Main/preload/SQLite. Explicit existing loopback MCP and deterministic model fixtures only. No paid model, real supplier, private configuration, OAuth or upload.' }
  try { Object.assign(result, await execute(result)); return result }
  catch (error) { result.status = 'Failed'; result.error = String(error.stack ?? error); throw error }
  finally {
    result.finishedAt = new Date().toISOString()
    fs.writeFileSync(file, JSON.stringify(result, null, 2), { flag: 'wx' })
    ;(t.report.remainingPackageQa ??= []).push({ name, artifact: file, status: result.status }); t.save()
  }
}

async function originals(t, value) {
  const result = []
  for (const call of value.calls) {
    try {
      const response = await t.client.callTool({ name: 'mcp_operation_read', arguments: { operationToken: call.operationToken } })
      result.push({ operationToken: call.operationToken, response: response.structuredContent, isError: !!response.isError })
    } catch (error) { result.push({ operationToken: call.operationToken, readError: String(error.message ?? error) }) }
  }
  return result
}

async function windowState(t) {
  return t.s.app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html'))
    return { bounds: window.getBounds(), zoom: window.webContents.getZoomFactor() }
  })
}
async function setZoom(t, value) {
  await t.s.app.evaluate(({ BrowserWindow }, zoom) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(zoom), value)
}
async function paint(t) { await t.s.page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))) }) }

/** R03 / multiple-reviews, actual packaged layer. Two ordinary
 * inbound calls create simultaneous real Main reviews. Only navigation is
 * exercised: the original pending calls remain undecided for the parent. */
async function runMultipleReviews(t) {
  return attempt(t, 'multiple-reviews', async result => {
    result.scenarios = [{ id: 'R03', subscenario: 'multiple-reviews', layers: ['P'] }]
    assert(t.client && t.mcp?.binding?.sessionId, 'Reuse the already explicitly authorized inbound client; this helper creates no grant.')
    const cp = checkpoint(t), id = t.mcp.binding.sessionId, owning = await session(t, id)
    assert(owning?.projectId)
    if (cp.value.multiple) {
      const prior = cp.value.multiple
      assert.equal(prior.projectId, owning.projectId); assert.equal(prior.sessionId, id)
      const observed = await originals(t, prior)
      result.originals = observed; result.checkpoint = cp.file; result.previousStatus = prior.status
      recordUnrun(t, 'R03-P-multiple-reviews-readonly-original-observation', result.scenarios[0],
        'An earlier submission attempt exists. These are the same original tokens, read without resubmission. Earlier failures remain authoritative until separately reviewed.', { originalObservation: observed })
      return { status: 'Unrun', originalNeverResubmitted: true }
    }
    await selectConversation(t, id)
    await policy(t, 'manual')
    const grant = (await t.api({ type: 'localMcpStatus' })).result.clients.find(row => row.clientId === t.mcp.binding.clientId)
    assert(grant && !grant.revoked && grant.sessionId === id)
    const before = await t.s.snapshot(), nonce = randomUUID().slice(0, 10)
    const value = cp.value.multiple = { status: 'Unrun', projectId: owning.projectId, sessionId: id,
      modelRequestsBefore: await t.s.modelRequestCount(), taskIdsBefore: before.tasks.map(row => row.id),
      calls: ['chat', 'canvas'].map(kind => ({ kind, title: `R2 real pending ${kind} ${nonce}`, operationToken: `r2-multiple-${nonce}-${kind}`, attempted: false })) }
    cp.save()
    const layout = await windowState(t)
    try {
      await t.check('R03-P-multiple-reviews-two-real-inbound-originals-cyclic-native-focus', async () => {
        // Do not await either human-pending response before admitting the other.
        // Persist attempted=true before handing the exact token to the SDK.
        for (const call of value.calls) {
          call.attempted = true; call.attemptedAt = new Date().toISOString(); cp.save()
          const promise = t.client.callTool({ name: 'project_create_task', arguments: { kind: call.kind, title: call.title }, _meta: { 'hoodmagic/operationToken': call.operationToken } })
          promise.then(response => { call.transport = { isError: !!response.isError, structuredContent: response.structuredContent }; cp.save() }, error => { call.transport = { error: String(error.message ?? error) }; cp.save() })
          ;(t.remainingPackageOriginalPromises ??= []).push(promise)
        }
        const observed = await waitFor(async () => {
          const reads = await originals(t, value)
          return reads.every(row => row.response?.operationId) && reads
        }, 'read both original inbound operation identities without replay', 20000)
        for (const [index, original] of observed.entries()) {
          const call = value.calls[index]
          call.operationId = original.response.operationId
          call.approvalId = 'tool-approval-' + createHash('sha256').update(JSON.stringify([value.projectId, id, call.operationId])).digest('hex')
        }
        cp.save()
        const ids = value.calls.map(call => call.approvalId)
        const approvals = await waitFor(async () => {
          const rows = (await t.api({ type: 'toolApprovals', projectId: value.projectId, sessionId: id, includeResolved: true })).result
          return ids.every(approvalId => rows.some(row => row.id === approvalId && row.status === 'pending')) && rows.filter(row => ids.includes(row.id))
        }, 'two simultaneous genuine Main approvals', 20000)
        for (const approval of approvals) {
          const row = t.s.page.locator(`[data-approval-id="${approval.id}"]`)
          await row.waitFor()
          assert.equal(await row.count(), 1)
          assert.equal(await row.getAttribute('data-session-id'), id)
          const wrapper = t.s.page.locator(`[data-review-id="${approval.id}"]`)
          assert.equal(await wrapper.count(), 1)
          assert.equal(await wrapper.getAttribute('data-turn-id'), approval.turnId || `unlocated:${approval.id}`)
          assert.equal(await button(row, /^(批准此次操作|Approve action)$/u).count(), 1)
          assert.equal(await button(row, /^(拒绝此次操作|Reject action)$/u).count(), 1)
        }
        // A real narrow window and ordinary zoom make original controls require
        // scrolling. There is no fabricated history, DOM row or synthetic CSS.
        await t.s.setSize(800, 640); await setZoom(t, 2); await paint(t)
        const messages = t.s.page.locator('.creative-messages'), shortcut = t.s.page.locator('.creative-pending-shortcut')
        const pending = (await t.api({ type: 'reviewLocations', projectId: value.projectId, sessionId: id })).result.items.filter(row => row.pending)
        assert(ids.every(approvalId => pending.some(row => row.id === approvalId)))
        const reached = []
        for (let index = 0; index < pending.length + 1; index++) {
          await messages.hover(); await t.s.page.mouse.wheel(0, -12000); await paint(t)
          await waitFor(() => shortcut.isVisible(), 'real offscreen review exposes its one locator', 8000)
          await t.s.click(shortcut, 'locate the next exact simultaneous original pending request')
          const focus = await t.s.page.evaluate(() => {
            const control = document.activeElement, owner = control?.closest('[data-review-id]'), box = control?.getBoundingClientRect(), viewport = document.querySelector('.creative-messages')?.getBoundingClientRect()
            return { reviewId: owner?.getAttribute('data-review-id'), sessionId: owner?.getAttribute('data-session-id'), turnId: owner?.getAttribute('data-turn-id'), tag: control?.tagName,
              label: control?.textContent.trim(), visibleInTranscript: !!box && !!viewport && box.top >= viewport.top - 2 && box.bottom <= viewport.bottom + 2 }
          })
          assert(pending.some(row => row.id === focus.reviewId)); assert.equal(focus.sessionId, id)
          assert.equal(focus.tag, 'BUTTON'); assert(focus.visibleInTranscript, JSON.stringify(focus))
          reached.push(focus)
          if (ids.every(approvalId => reached.some(row => row.reviewId === approvalId))) break
        }
        assert(ids.every(approvalId => reached.some(row => row.reviewId === approvalId)), 'Both original reviews must be reachable by the actual cyclic locator.')
        await t.capture('r2-two-real-inbound-pending-originals-native-focus')
        const after = await t.s.snapshot(), finalApprovals = (await t.api({ type: 'toolApprovals', projectId: value.projectId, sessionId: id, includeResolved: true })).result.filter(row => ids.includes(row.id))
        assert(finalApprovals.every(row => row.status === 'pending'))
        assert.deepEqual(after.tasks.map(row => row.id).sort(), [...value.taskIdsBefore].sort(), 'Navigation cannot create either reviewed native task.')
        assert.equal(await t.s.modelRequestCount(), value.modelRequestsBefore)
        value.status = 'Passed'; value.approvals = finalApprovals; value.reached = reached; cp.save()
        Object.assign(result, { status: 'Passed', approvals: finalApprovals, reached, originals: await originals(t, value), checkpoint: cp.file })
        return { scenarios: result.scenarios, approvals: finalApprovals, reached, originals: result.originals, checkpoint: cp.file,
          physicalWrappersPerOriginal: 1, submittedCalls: value.calls.map(({ operationToken, operationId, approvalId }) => ({ operationToken, operationId, approvalId })),
          originalCallsRemainPending: true, originalNeverResubmitted: true, automaticVerdicts: 0, nativeTasksCreatedByNavigation: 0, modelRequests: 0 }
      })
      return { status: 'Passed' }
    } catch (error) { value.status = 'Failed'; value.error = String(error.stack ?? error); cp.save(); result.originals = await originals(t, value); result.checkpoint = cp.file; throw error }
    finally { await t.s.setSize(layout.bounds.width, layout.bounds.height); await setZoom(t, layout.zoom) }
  })
}

async function choose(t, id, modelConfigId) {
  assert.equal(await composer(t).getAttribute('data-session-id'), id)
  await t.s.click(button(composer(t), labels.model), 'choose the exact existing local model configuration')
  const search = t.s.page.getByRole('searchbox', { name: /^(搜索模型与厂商|Search models and providers|搜索模型|Search models)$/u, exact: true })
  if (await search.count()) await search.fill(modelConfigId)
  await t.s.click(t.s.page.locator(`[role="option"][data-value="${modelConfigId}"]`), 'select the original public V5 model identity ' + modelConfigId)
  await t.s.page.keyboard.press('Escape')
  return waitFor(async () => {
    const current = await session(t, id), state = await ready(t, id)
    return current.value.modelId === modelConfigId && state.effectiveModel?.modelConfigId === modelConfigId && state.model.state === 'ready' && state
  }, 'persisted local model selection with its existing actual nonce proof')
}

async function attach(t, reference) {
  const p = t.s.page
  await t.s.click(button(composer(t), labels.add), 'open the actual shared Add flow')
  await t.s.click(p.locator('[data-add-action="object"]'), 'browse actual native works inside the same Add panel')
  await p.getByRole('searchbox', { name: /^(搜索作品|Search work)$/u, exact: true }).fill(reference.label || reference.id)
  const item = p.locator(`[data-add-reference][data-reference-id="${reference.id}"]`)
  assert.equal(await item.count(), 1)
  await t.s.click(item, 'attach the exact existing native work and version')
  await waitFor(async () => (await session(t, await composer(t).getAttribute('data-session-id'))).value.draftContext?.some(row => row.id === reference.id && row.revision === reference.revision), 'Main draft contains the actual selected reference')
  assert.equal(await composer(t).locator('.creative-input-reference').count(), 1)
}

async function admit(t, value, key, text, queued, save) {
  const p = t.s.page
  value[key + 'Attempted'] = true; value[key + 'Text'] = text; save()
  await p.getByRole('textbox', { name: labels.request, exact: true }).fill(text)
  await t.s.click(button(composer(t), queued ? labels.queue : labels.send), queued ? 'admit one real FIFO successor with frozen model and reference' : 'admit the original held input through actual controls')
  const message = await waitFor(async () => (await session(t, value.sessionId)).value.messages.find(row => row.role === 'user' && row.text === text), 'durable exact original user input', 20000)
  value[key + 'TurnId'] = message.turnId; save(); return message
}

/** S03 / frozen-model-and-references, actual packaged layer.
 * Parent first runs the existing dual-model prepare/restart/run workflow. The
 * gpt-named endpoints are scripted local HTTP routes, not real inference. */
async function runFrozenModelAndReferences(t) {
  return attempt(t, 'frozen-model-and-references', async result => {
    result.scenarios = [{ id: 'S03', subscenario: 'frozen-model-and-references', layers: ['P'] }]
    const cp = checkpoint(t), prepared = t.dualModel
    if (cp.value.frozen) {
      const prior = cp.value.frozen, facts = stored(t, prior.projectId)
      const reads = { session: await session(t, prior.sessionId), readiness: await ready(t, prior.sessionId), queue: (await t.api({ type: 'inputQueue', sessionId: prior.sessionId, includeWithdrawn: true })).result,
        operations: facts.operations.filter(row => [prior.currentTurnId, prior.queuedTurnId].includes(row.id)), receipts: facts.receipts.filter(row => [prior.currentTurnId, prior.queuedTurnId].includes(row.operationId)) }
      result.originalObservation = reads; result.checkpoint = cp.file; result.previousStatus = prior.status
      recordUnrun(t, 'S03-P-frozen-model-reference-readonly-original-observation', result.scenarios[0],
        'An earlier actual admission attempt exists. This re-entry only reads its original Main identities and never resubmits a current or queued input.', { originalObservation: reads })
      return { status: 'Unrun', originalNeverResubmitted: true }
    }
    if (!prepared?.configuration?.a || !prepared.configuration.b || prepared.status !== 'Passed') {
      recordUnrun(t, 'S03-P-frozen-model-and-references-existing-dual-model-precondition', result.scenarios[0],
        'Parent must first use existing dual-model.prepare(t), close/relaunch only the owned profile, and dual-model.run(t) to establish both actual local nonce proofs. This helper creates no replacement model or credentials.')
      return { status: 'Unrun' }
    }
    const cfg = prepared.configuration, projectId = (t.identity ?? t.report.identity).projectId
    assert.notEqual(cfg.a.modelConfigId, cfg.b.modelConfigId)
    const references = (await t.api({ type: 'inputReferences', projectId })).result
    const reference = references.find(row => row.kind === 'object' && row.objectKind === 'document' && row.inputSupport === 'text' && row.revision !== undefined)
      ?? references.find(row => row.kind === 'object' && row.objectKind === 'task' && row.inputSupport === 'text' && row.revision !== undefined)
    assert(reference, 'Reuse a genuinely existing authorized native text work; do not seed a reference or create a substitute.')
    await selectConversation(t, (t.identity ?? t.report.identity).sessionId)
    const previousIds = new Set((await t.s.snapshot()).sessions.map(row => row.id)), nonce = randomUUID().slice(0, 10)
    const value = cp.value.frozen = { status: 'Unrun', projectId, reference, configuration: cfg, nonce, currentToken: `FROZEN_CURRENT_${nonce}`, queuedToken: `FROZEN_QUEUED_${nonce}`, wire: [], sessionCreationAttempted: true }
    cp.save()
    const gates = new Map(), add = token => {
      let release; const pending = new Promise(resolve => { release = resolve })
      const gate = { token, entered: false, requests: [], release, pending }; gates.set(token, gate); return gate
    }
    const currentGate = add(value.currentToken), queuedGate = add(value.queuedToken), originalSelectCalls = t.ux.selectCalls
    t.configure({ controlHold: async ({ userText, requestIndex }) => {
      const objective = executionObjectiveText(undefined, userText), gate = gates.get(holdToken(objective))
      assert(gate, 'Only the two exact local fixture holds belong to this check.')
      gate.entered = true; gate.requests.push({ requestIndex, executionObjective: objective }); await gate.pending
    } })
    t.ux.selectCalls = async function (context) {
      const objective = executionObjectiveText(context.body, context.userText), gate = gates.get(holdToken(objective))
      if (gate) {
        const file = path.join(t.output, `remaining-frozen-wire-${gate.token}-${context.requestIndex}.json`)
        const body = JSON.stringify(context.body)
        fs.writeFileSync(file, JSON.stringify(context.body, null, 2), { flag: 'wx' })
        value.wire.push({ token: gate.token, executionObjective: objective, requestIndex: context.requestIndex, model: context.body.model, bodySha256: createHash('sha256').update(body).digest('hex'),
          referenceIdentityPresent: body.includes(reference.id), file, observedAt: new Date().toISOString() }); cp.save()
      }
      return originalSelectCalls.call(this, context)
    }
    try {
      await t.check('S03-P-frozen-local-model-and-native-reference-actual-queue-and-wire', async () => {
        const newChat = button(t.s.page, labels.newChat)
        if (!await newChat.isVisible()) await t.s.click(button(t.s.page.locator('.creative-header'), /^(项目与会话|Projects and chats)$/u), 'open the current narrow-window project drawer before creating a chat')
        await newChat.waitFor({ state: 'visible' })
        await t.s.click(newChat, 'create one independent actual test conversation through the current project sidebar')
        const created = await waitFor(async () => (await t.s.snapshot()).sessions.find(row => !previousIds.has(row.id) && row.projectId === projectId && row.value.role === 'primary'), 'new native conversation')
        value.sessionId = created.id; cp.save()
        await waitFor(async () => await composer(t).getAttribute('data-session-id') === created.id, 'new chat selected')
        await choose(t, created.id, cfg.a.modelConfigId)
        await attach(t, reference)
        const currentMessage = await admit(t, value, 'current', `UX_CONTROL_HOLD ${currentGate.token} UX_TEXT Discuss only the exact attached native work; keep the original model and reference.`, false, cp.save)
        await waitFor(() => currentGate.entered, 'original actual request reaches existing model A', 60000)
        const original = operation(t, projectId, value.currentTurnId)
        assert.equal(original.phase, 'running'); assert.equal(original.modelConfigId, cfg.a.modelConfigId)
        assert.deepEqual(original.context, currentMessage.inputReferences); assert.equal(original.context.length, 1)
        assert.equal(original.context[0].id, reference.id); assert.equal(original.context[0].revision, reference.revision)
        value.originalCurrent = original; cp.save()
        await choose(t, created.id, cfg.b.modelConfigId)
        await attach(t, reference)
        const queuedMessage = await admit(t, value, 'queued', `UX_CONTROL_HOLD ${queuedGate.token} UX_TEXT This real successor must retain admitted model B and the exact attached work.`, true, cp.save)
        const queued = operation(t, projectId, value.queuedTurnId), pending = (await t.api({ type: 'inputQueue', sessionId: created.id })).result
        assert.equal(queued.phase, 'queued'); assert.equal(queued.modelConfigId, cfg.b.modelConfigId)
        assert.equal(pending.length, 1); assert.equal(pending[0].operationId, value.queuedTurnId)
        assert.deepEqual(queued.context, queuedMessage.inputReferences); assert.deepEqual(pending[0].context, queued.context)
        assert.deepEqual(queued.context, original.context)
        value.originalQueued = queued; value.publicQueueAtAdmission = pending; cp.save()
        await choose(t, created.id, cfg.a.modelConfigId)
        // The real composer draft is a different input. Attaching then removing
        // its reference must not edit the admitted queue's frozen reference.
        await attach(t, reference)
        await t.s.page.getByRole('textbox', { name: labels.request, exact: true }).fill(`UNSENT_DRAFT_${nonce} The admitted FIFO item must not adopt this draft.`)
        await t.s.click(composer(t).locator('.creative-input-reference-remove'), 'remove only the next unsent draft reference')
        await waitFor(async () => (await session(t, created.id)).value.draftContext?.length === 0, 'actual draft reference removal persists')
        assert.equal(await composer(t).locator('.creative-input-reference').count(), 0)
        assert.equal(operation(t, projectId, value.currentTurnId).modelConfigId, cfg.a.modelConfigId)
        assert.equal(operation(t, projectId, value.currentTurnId).configurationFingerprint, original.configurationFingerprint)
        const afterSettings = operation(t, projectId, value.queuedTurnId)
        assert.equal(afterSettings.modelConfigId, cfg.b.modelConfigId)
        assert.equal(afterSettings.configurationFingerprint, queued.configurationFingerprint)
        assert.deepEqual(afterSettings.context, queued.context)
        assert.deepEqual((await t.api({ type: 'inputQueue', sessionId: created.id })).result[0].context, queued.context)
        await t.capture('r2-frozen-model-b-real-reference-queue-despite-model-a-unsent-draft')
        currentGate.release()
        await waitFor(() => operation(t, projectId, value.currentTurnId).phase === 'completed', 'original model A input completes exactly once', 60000)
        await waitFor(() => queuedGate.entered, 'the same FIFO successor reaches its frozen model B', 60000)
        assert.equal(operation(t, projectId, value.queuedTurnId).modelConfigId, cfg.b.modelConfigId)
        assert.deepEqual(operation(t, projectId, value.queuedTurnId).context, queued.context)
        queuedGate.release()
        await waitFor(() => operation(t, projectId, value.queuedTurnId).phase === 'completed', 'original successor completes without replay', 60000)
        const transport = prepared.requests.filter(row => [value.currentToken, value.queuedToken].includes(row.userMarker))
        for (const [gate, side] of [[currentGate, 'a'], [queuedGate, 'b']]) {
          const requests = transport.filter(row => row.userMarker === gate.token), wires = value.wire.filter(row => row.token === gate.token)
          assert.equal(requests.length, 1); assert.equal(requests[0].side, side); assert.equal(requests[0].upstreamModel, cfg[side].upstreamModel); assert.equal(requests[0].statusCode, 200)
          assert.equal(gate.requests.length, 1); assert.equal(wires.length, 1); assert.equal(wires[0].model, cfg[side].upstreamModel); assert(wires[0].referenceIdentityPresent)
        }
        const final = await session(t, created.id), facts = stored(t, projectId), ids = [value.currentTurnId, value.queuedTurnId]
        for (const turnId of ids) {
          const messages = final.value.messages.filter(row => row.turnId === turnId)
          assert.equal(messages.filter(row => row.role === 'user').length, 1)
          assert.equal(messages.filter(row => row.role === 'assistant').length, 1)
          assert.deepEqual(messages.find(row => row.role === 'user').inputReferences, queued.context)
          assert(facts.receipts.some(row => row.operationId === turnId && row.result.accepted))
        }
        assert.equal(final.value.modelId, cfg.a.modelConfigId)
        assert.equal(final.value.draft, `UNSENT_DRAFT_${nonce} The admitted FIFO item must not adopt this draft.`)
        assert.equal(final.value.draftContext.length, 0)
        const historical = t.s.page.locator(`[data-message-id="${queuedMessage.id}"]`)
        await historical.waitFor()
        const preview = historical.locator('.creative-input-reference-open'); assert.equal(await preview.count(), 1)
        await t.s.click(preview, 'inspect the original successor reference from its real historical message')
        await waitFor(async () => await t.s.page.getByTestId('creative-reference-preview').getAttribute('aria-busy') === 'false', 'actual original reference preview resolves')
        const actualPreview = (await t.api({ type: 'inputReferencePreview', projectId, sessionId: created.id, reference: queued.context[0] })).result
        assert.equal(actualPreview.state, 'available'); assert.equal(actualPreview.reference.id, reference.id); assert.equal(actualPreview.reference.revision, reference.revision)
        assert.equal(await t.s.page.getByTestId('creative-reference-preview').getByRole('alert').count(), 0)
        await t.capture('r2-frozen-original-successor-reference-real-preview')
        await t.s.click(button(t.s.page, /^(关闭预览|Close preview)$/u), 'return from the exact historical frozen reference')
        value.status = 'Passed'; value.finalOperations = facts.operations.filter(row => ids.includes(row.id)); value.transport = transport; value.preview = actualPreview; cp.save()
        const proof = { scenarios: result.scenarios, checkpoint: cp.file, configuration: cfg, projectId, sessionId: created.id, currentTurnId: value.currentTurnId, queuedTurnId: value.queuedTurnId,
          originalCurrent: original, originalQueued: queued, afterSettings, finalOperations: value.finalOperations, queueAtAdmission: pending, wire: value.wire, transport, actualPreview,
          frozenReferenceFingerprint: fingerprint(queued.context), unsentDraftPreserved: true, originalNeverResubmitted: true,
          deterministicLocalModel: true, autonomousRealModel: 'Unrun', paidProviderRequests: 0 }
        Object.assign(result, proof, { status: 'Passed' }); return proof
      })
      return { status: 'Passed' }
    } catch (error) { value.status = 'Failed'; value.error = String(error.stack ?? error); cp.save(); result.checkpoint = cp.file; result.originals = stored(t, projectId).operations.filter(row => [value.currentTurnId, value.queuedTurnId].includes(row.id)); throw error }
    finally {
      // Release only this helper's two existing local HTTP waits. This does not
      // submit/retry any input, approve a review, stop a session or clear a gate.
      for (const gate of gates.values()) gate.release()
      t.ux.selectCalls = originalSelectCalls; t.configure({ controlHold: undefined }); cp.save(); t.save()
    }
  })
}

module.exports = { runMultipleReviews, runFrozenModelAndReferences }
