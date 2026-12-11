'use strict'

// Caller-owned packaged App only. Every write is an actual UI action or an
// official-runtime tool. This wraps the established local model decision
// scenario; it never seeds SQLite, answers by API, or starts another App.
const assert = require('node:assert/strict')
const { randomUUID, createHash } = require('node:crypto')
const { createDecisionScenario } = require('./creative-harness-decision-scenario.cjs')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { sendAssistantUxScenario } = require('./creative-assistant-ux-packaged-acceptance.cjs')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const inputId = userId => {
  assert(userId.startsWith('user-'))
  return 'msg_' + createHash('sha256').update(userId.slice(5)).digest('hex').slice(0, 32)
}
const labels = { assistant: /^(创作助手|Creative Assistant)$/u, close: /^(关闭|Close)$/u, projects: /^(全部项目|Projects)$/u }

async function run(t) {
  assert(t?.s?.page && t?.s?.app && t?.ux?.selectCalls && t?.report?.identity)
  const p = t.s.page, identity = structuredClone(t.report.identity), token = randomUUID().slice(0, 8)
  const scenario = createDecisionScenario(), originalSelector = t.ux.selectCalls
  const originalSelection = await p.evaluate(() => ({ projectId: sessionStorage.getItem('creative-project'), sessionId: sessionStorage.getItem('creative-session') }))
  const marker = 'CREATIVE_DECISION_UX_' + token + ': ask the human to choose a product-film direction and wait for the saved answer.'
  const facts = { status: 'Unrun', startedAt: new Date().toISOString(), token, marker, protectedIdentity: identity, sessions: {}, businessPublicApiWrites: 0, paidProvider: 'Unrun',
    boundary: 'Actual packaged UI, official OpenCode runtime, production Main/preload/SQLite/decision receipts and readable project document. Only local model decisions are scripted with createDecisionScenario. No new App, direct business API writes, paid provider or OAuth.' }
  if (t.report.decisionAcceptance) (t.report.decisionAcceptanceAttempts ??= []).push(t.report.decisionAcceptance)
  t.report.decisionAcceptance = facts; t.save()
  const click = (locator, name) => t.s.click(locator, 'C10 decision: ' + name)
  const observedEvents = new Map(); let eventCursor = 0
  const snapshot = async () => {
    const state = await t.s.snapshot()
    // The global snapshot contains complete records but only its first 1000
    // events. Track this project's event pages explicitly for real input and
    // answer receipt assertions, including profiles already beyond 1000.
    for (let page = 0; page < 100; page++) {
      const response = await t.api({ type: 'snapshot', projectId: identity.projectId, afterSequence: eventCursor })
      assert(response.snapshot, 'Actual Main decision event page is required.')
      for (const event of response.snapshot.events) observedEvents.set(event.sequence, event)
      eventCursor = Math.max(eventCursor, response.snapshot.lastSequence)
      if (response.snapshot.events.length < 1000) return state
    }
    throw Error('C10 project event pagination exceeded 100 pages.')
  }
  const ready = sessionId => t.api({ type: 'readiness', projectId: identity.projectId, sessionId }).then(response => response.result)
  const events = sessionId => t.api({ type: 'conversationEvents', sessionId, limit: 500 }).then(response => response.result)
  const tree = async () => {
    const panel = p.locator('.creative-tree')
    if (!await panel.isVisible()) await click(p.locator('.creative-tree-toggle'), 'open exact project sidebar')
    await panel.waitFor(); return panel
  }
  const select = async sessionId => {
    await p.keyboard.press('Escape')
    await click(button(p.locator('.app-navigation-rail'), labels.assistant), 'open actual assistant')
    await p.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
    const context = p.locator('.creative-context')
    if (await context.isVisible()) await click(button(context, labels.close).first(), 'close auxiliary panel')
    let sidebar = await tree()
    await click(button(sidebar.locator('.creative-sidebar-views'), labels.projects), 'active project view')
    await sidebar.getByRole('textbox', { name: /^(搜索项目|Search projects)$/u, exact: true }).fill('')
    await click(sidebar.locator(`[data-project-id="${identity.projectId}"]`), 'select trusted exact project')
    sidebar = await tree()
    await click(sidebar.locator(`[data-session-id="${sessionId}"]`), 'select exact session ' + sessionId)
    await waitFor(async () => await p.getByTestId('creative-assistant').getAttribute('data-session-id') === sessionId, 'selected session identity')
    await p.getByTestId('creative-composer').waitFor()
  }
  const newSession = async name => {
    const before = new Set((await snapshot()).sessions.map(value => value.id))
    await click(button(p.locator('.creative-header'), /^(新会话|New chat)$/u), 'new isolated decision session ' + name)
    const made = await waitFor(async () => (await snapshot()).sessions.find(value => value.projectId === identity.projectId && value.value.role === 'primary' && !before.has(value.id)), 'actual new session ' + name)
    assert.notEqual(made.id, identity.sessionId)
    facts.sessions[name] = { sessionId: made.id, initialRevision: made.revision }; t.save()
    await select(made.id); return made
  }
  t.ux.selectCalls = async request => {
    const relevant = request.userText.includes(marker) || facts.decisionId && request.userText.includes('Human decision ' + facts.decisionId + ':')
    if (relevant) {
      const result = await scenario.selectCalls(request)
      if (result !== undefined) return result
    }
    return originalSelector.call(t.ux, request)
  }
  let baseline, sessionA, sessionB, bBefore, bReadiness, bEvents, pending
  try {
    await t.check('C10-real-ui-create-distinct-A-B-and-bind-B-model-operation', async () => {
      await select(identity.sessionId)
      baseline = await snapshot(); assert(baseline.projects.find(value => value.id === identity.projectId)?.value.lifecycle === 'active')
      sessionA = await newSession('A'); sessionB = await newSession('B')
      assert.notEqual(sessionA.id, sessionB.id)
      const aReady = await ready(sessionA.id), bReady = await ready(sessionB.id)
      const choice = bReady.models.find(model => model.state === 'ready' && model.modelConfigId !== aReady.effectiveModel?.modelConfigId)
        ?? bReady.models.find(model => model.state === 'ready' && model.modelConfigId === bReady.effectiveModel?.modelConfigId)
      assert(choice, 'Use a caller-configured, actually tested local model; this helper never configures or probes another provider.')
      await click(button(p.getByTestId('creative-composer'), /^(会话模型|Chat model)$/u), 'choose B explicit tested model')
      const option = p.getByRole('option').and(p.locator(`[data-value="${choice.modelConfigId}"]`))
      await click(option, 'select exact B model identity ' + choice.modelConfigId)
      await p.keyboard.press('Escape'); await option.waitFor({ state: 'hidden' })
      await waitFor(async () => (await snapshot()).sessions.find(value => value.id === sessionB.id)?.value.modelId === choice.modelConfigId, 'B model saved by production Main')
      t.report.identity = { projectId: identity.projectId, sessionId: sessionB.id }
      const bMarker = 'UX_TEXT C10_B_' + token + ' 请给我简短文字回答，不要建立作品。'
      const answer = await sendAssistantUxScenario(t, bMarker)
      await waitFor(async () => (await events(sessionB.id)).events.some(event => event.type === 'status' && event.state === 'completed'), 'B completed conversation event persisted')
      bBefore = (await snapshot()).sessions.find(value => value.id === sessionB.id); bReadiness = await ready(sessionB.id); bEvents = await events(sessionB.id)
      const originalUser = bBefore.value.messages.find(message => message.role === 'user' && message.text === bMarker)
      assert(originalUser?.id.startsWith('user-')); assert(bBefore.value.runtimeSessionId)
      Object.assign(facts.sessions.B, { modelId: choice.modelConfigId, differentFromAModel: choice.modelConfigId !== aReady.effectiveModel?.modelConfigId, originalUserId: originalUser.id, operationId: originalUser.id.slice(5), answerId: answer.answer.id, runtimeSessionId: bBefore.value.runtimeSessionId, beforeRevision: bBefore.revision })
      return { sessionA: facts.sessions.A, sessionB: facts.sessions.B, paidProvider: 'Unrun' }
    })
    await t.check('C10-A-inline-decision-pending-B-does-not-display-or-consume-it', async () => {
      await select(sessionA.id); t.report.identity = { projectId: identity.projectId, sessionId: sessionA.id }
      const oldDecisions = new Set((await snapshot()).documents.filter(value => value.value.kind === 'decision').map(value => value.id))
      await p.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true }).fill(marker)
      await click(button(p.getByTestId('creative-composer'), /^(发送|Send)$/u), 'A requests real runtime decision')
      pending = await waitFor(async () => (await snapshot()).documents.find(value => !oldDecisions.has(value.id) && value.value.kind === 'decision' && value.value.status === 'pending' && value.value.sessionId === sessionA.id), 'A actual persisted pending decision')
      facts.decisionId = pending.id
      await waitFor(() => scenario.observed.received.find(receipt => receipt.tool === 'request_decision' && receipt.decisionId === pending.id), 'request_decision actual native receipt')
      const owner = (await snapshot()).sessions.find(value => value.id === sessionA.id), user = owner.value.messages.find(message => message.role === 'user' && message.text === marker)
      assert(owner.value.runtimeSessionId && user)
      Object.assign(facts.sessions.A, { runtimeSessionId: owner.value.runtimeSessionId, originalUserId: user.id, operationId: user.id.slice(5) })
      assert(!(await snapshot()).documents.some(value => value.value.title === '产品片方向：人工决定交付' && String(value.value.text).includes(pending.id)), 'No delivery may predate the human choice.')
      const card = p.locator(`.creative-decisions [data-decision-id="${pending.id}"]`)
      await card.waitFor(); assert.equal(await p.locator('.creative-context').count(), 0, 'Necessary decision belongs in the conversation.')
      assert(await button(card, /^(提交决定|Submit decision)$/u).isDisabled(), 'No implicit default answer.')
      await t.capture('31-decision-inline-pending-session-A')
      const beforeSwitchRequests = await t.s.modelRequestCount()
      await select(sessionB.id)
      assert.equal(await p.locator(`.creative-decisions [data-decision-id="${pending.id}"]`).count(), 0, 'B must not display A decision.')
      assert.deepEqual((await snapshot()).sessions.find(value => value.id === sessionB.id), bBefore, 'Selecting B while A waits preserves B operation/model/transcript.')
      assert.deepEqual(await ready(sessionB.id), bReadiness)
      assert.equal(await t.s.modelRequestCount(), beforeSwitchRequests, 'Switching to B must not answer or resume A.')
      assert.equal((await snapshot()).documents.find(value => value.id === pending.id).value.status, 'pending')
      await t.capture('32-decision-session-B-isolated')
      await select(sessionA.id); await card.waitFor()
      return { decisionId: pending.id, sessionId: sessionA.id, initialRevision: pending.revision, inlineConversation: true, notDisplayedInB: true, passiveModelRequests: 0, noDefaultAnswer: true }
    })
    await t.check('C10-human-FormSelect-scene-resumes-only-owner-read-decision-real-document-card', async () => {
      const card = p.locator(`.creative-decisions [data-decision-id="${pending.id}"]`)
      await click(card.getByRole('button', { name: /^(决定选项|Decision choice):/u }), 'open actual decision FormSelect')
      await click(p.getByRole('option', { name: '使用场景', exact: true }), 'human chooses scene rather than first option')
      await p.keyboard.press('Escape'); await p.getByRole('listbox').waitFor({ state: 'hidden' })
      assert.equal(await card.getByRole('button', { name: /^(决定选项|Decision choice):/u }).getAttribute('data-value'), 'scene')
      assert(await button(card, /^(提交决定|Submit decision)$/u).isEnabled())
      await click(button(card, /^(提交决定|Submit decision)$/u), 'human submits saved scene answer')
      const delivered = await waitFor(async () => {
        const state = await snapshot(), decision = state.documents.find(value => value.id === pending.id), owner = state.sessions.find(value => value.id === sessionA.id)
        if (decision?.value.status !== 'answered') return false
        const document = state.documents.find(value => value.value.title === '产品片方向：人工决定交付' && String(value.value.text).includes(pending.id))
        const answer = owner.value.messages.find(message => message.role === 'assistant' && message.refs?.some(ref => ref.id === document?.id))
        return document && answer && ['idle', 'completed'].includes((await ready(sessionA.id)).run.state) && { state, decision, owner, document, answer }
      }, 'A saved human answer read by actual runtime and delivered as native document', 180000)
      const { decision, owner, document, answer } = delivered, saved = JSON.parse(document.value.text)
      assert.equal(decision.value.answer, 'scene'); assert.equal(decision.value.answeredBy, 'human'); assert.equal(decision.revision, pending.revision + 1)
      assert.equal(saved.decisionId, pending.id); assert.equal(saved.answer, 'scene'); assert.equal(saved.label, '使用场景')
      assert.equal(owner.value.runtimeSessionId, facts.sessions.A.runtimeSessionId)
      assert.equal(document.revision, 1); assert.equal(document.value.sourceSessionId, sessionA.id)
      const continued = owner.value.messages.find(message => message.role === 'user' && message.text.startsWith('Human decision ' + pending.id + ': scene. Read'))
      assert(continued && continued.id !== facts.sessions.A.originalUserId)
      const answerEvent = [...observedEvents.values()].find(event => event.type === 'decision_answered_by_human' && event.data?.decisionId === pending.id)
      assert(answerEvent && answerEvent.sessionId === sessionA.id)
      assert.equal(continued.id, 'user-' + answerEvent.operationId + ':continue')
      const expectedInputs = [inputId(facts.sessions.A.originalUserId), inputId(continued.id)]
      await waitFor(async () => {
        await snapshot()
        return expectedInputs.every(id => [...observedEvents.values()].some(event => event.type === 'runtime_activity' && event.sessionId === sessionA.id && event.data?.runtimeSessionId === owner.value.runtimeSessionId && event.data?.messageId === id))
      }, 'both actual native input identities belong to A')
      await waitFor(() => scenario.observed.received.some(receipt => receipt.tool === 'project_document' && receipt.documentId === document.id), 'actual runtime document receipt')
      const requested = scenario.observed.received.find(receipt => receipt.tool === 'request_decision' && receipt.decisionId === pending.id)
      const readReceipt = scenario.observed.received.find(receipt => receipt.tool === 'read_decision' && receipt.decisionId === pending.id)
      const written = scenario.observed.received.find(receipt => receipt.tool === 'project_document' && receipt.documentId === document.id)
      assert(requested && readReceipt && written); assert.equal(requested.operationId, pending.value.requestedByOperationId)
      assert.equal(readReceipt.status, 'answered'); assert.equal(readReceipt.answer, 'scene'); assert.equal(document.id, 'document-' + written.operationId)
      assert.equal(new Set([requested.callId, readReceipt.callId, written.callId]).size, 3)
      const actualCard = p.locator(`.creative-messages .creative-artifact-card[data-object-id="${document.id}"]`)
      await actualCard.waitFor(); await waitFor(async () => await actualCard.getAttribute('data-artifact-state') === 'available', 'production presentation makes decision document card available')
      assert(await button(actualCard, /^(打开编辑|Open to edit)$/u).isEnabled())
      await t.capture('33-decision-answered-and-readable-document-card')
      await click(button(actualCard, /^(打开编辑|Open to edit)$/u), 'locate actual native document from result card')
      const native = p.locator(`.creative-document[data-document-id="${document.id}"]`); await native.waitFor()
      assert.equal(await native.locator('p').first().textContent(), document.value.text); assert(await button(native, /^(人工编辑|Edit manually)$/u).isEnabled())
      await t.capture('34-decision-document-open-native-editable')
      Object.assign(facts, { decision: { id: pending.id, answer: decision.value.answer, revision: decision.revision, answeredBy: decision.value.answeredBy }, document: { id: document.id, revision: document.revision, text: document.value.text }, answerId: answer.id, continuation: { userId: continued.id, operationId: answerEvent.operationId + ':continue', inputIds: expectedInputs, answerEventSequence: answerEvent.sequence }, receipts: [requested, readReceipt, written] })
      return { decision: facts.decision, ownerSessionId: sessionA.id, ownerRuntimeSessionId: owner.value.runtimeSessionId, document: facts.document, continuation: facts.continuation, receipts: facts.receipts, realCard: true, nativeDocumentOpenable: true }
    })
    await t.check('C10-B-model-operation-conversation-and-preexisting-records-preserved', async () => {
      await select(sessionB.id)
      assert.equal(await p.locator(`.creative-decisions [data-decision-id="${pending.id}"]`).count(), 0)
      assert.equal(await p.locator(`.creative-messages .creative-artifact-card[data-object-id="${facts.document.id}"]`).count(), 0)
      const state = await snapshot(), currentB = state.sessions.find(value => value.id === sessionB.id)
      assert.deepEqual(currentB, bBefore, 'A answer/continuation must not mutate B session, model, runtime identity or original input operation.')
      assert.deepEqual(await ready(sessionB.id), bReadiness); assert.deepEqual(await events(sessionB.id), bEvents)
      assert.equal(currentB.value.messages.filter(message => message.id === facts.sessions.B.originalUserId).length, 1)
      assert(!currentB.value.messages.some(message => message.text.includes('Human decision ' + pending.id)))
      for (const kind of ['projects', 'sessions', 'tasks', 'documents', 'work', 'links']) for (const previous of baseline[kind]) assert.deepEqual(state[kind].find(value => value.id === previous.id), previous, 'Preserve baseline ' + kind + ' ' + previous.id)
      facts.isolation = { BModelId: currentB.value.modelId, BRuntimeSessionId: currentB.value.runtimeSessionId, BOperationId: facts.sessions.B.operationId, BRevision: currentB.revision, BConversationEventsUnchanged: true, onlyAContinued: true, baselineUnchanged: true }
      return facts.isolation
    })
    facts.status = 'Passed'; return facts
  } catch (error) { facts.status = 'Failed'; facts.error = String(error.stack || error); throw error }
  finally {
    t.ux.selectCalls = originalSelector; t.report.identity = structuredClone(identity)
    facts.observed = scenario.observed
    try {
      const previous = (await snapshot()).sessions.find(value => value.id === originalSelection.sessionId && value.projectId === identity.projectId && value.value.lifecycle === 'active')
      await select(previous?.id ?? identity.sessionId); facts.restoredSelection = previous?.id ?? identity.sessionId
    } catch (error) { const failed = facts.status === 'Failed'; facts.status = 'Failed'; facts.restoreError = String(error.stack || error); if (!failed) { t.save(); throw error } }
    facts.callerIdentityRestored = JSON.stringify(t.report.identity) === JSON.stringify(identity)
    facts.modelRouterRestored = t.ux.selectCalls === originalSelector
    facts.finishedAt = new Date().toISOString(); t.save()
  }
}

module.exports = { run }
