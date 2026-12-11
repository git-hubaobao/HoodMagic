'use strict'

/** Model protocol fixture and UI acceptance only. OpenCode runs the Agent loop;
 * production Main creates decisions, answers them after the human UI action,
 * and persists documents. This module never writes a business database or calls
 * a business mutation API directly, and never launches or closes an App. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { pathToFileURL } = require('node:url')

const root = path.resolve(__dirname, '..')
const QUESTION = '产品片应突出哪个方向？'
const CHOICES = Object.freeze([{ id: 'detail', label: '产品细节' }, { id: 'scene', label: '使用场景' }])
const DOCUMENT_TITLE = '产品片方向：人工决定交付'
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const nameOf = call => call.function?.name ?? call.name
const idOf = call => call.call_id ?? call.id
const resultOf = receipt => receipt?.result ?? receipt
const inputIdOf = userId => {
  assert(userId.startsWith('user-'), 'Expected a production Main user-message identity.')
  return 'msg_' + createHash('sha256').update(userId.slice('user-'.length)).digest('hex').slice(0, 32)
}
let protocolHelpers
const helpers = () => protocolHelpers ??= import(pathToFileURL(path.join(__dirname, 'creative-harness-e2e-scenario.mjs')).href)

function currentCalls(context) {
  const messages = context.messages ?? context.body?.messages ?? []
  const lastUser = messages.findLastIndex(message => message.role === 'user')
  const calls = messages.slice(lastUser + 1).flatMap(message => message.tool_calls ?? [])
  const input = context.body?.input ?? []
  const lastInputUser = input.findLastIndex(item => item.role === 'user')
  calls.push(...input.slice(lastInputUser + 1).filter(item => item.type === 'function_call'))
  return [...new Map(calls.map(call => [idOf(call), call])).values()]
}

/** Attach this selectCalls as a fallback to the caller's already running model
 * fixture. undefined leaves unrelated creative/extension scenarios untouched. */
function createDecisionScenario() {
  const observed = { emitted: [], received: [], finishedTurns: [] }
  const receivedIds = new Set(), finishedIds = new Set()
  const note = (tool, call, receipt, context) => {
    const key = `${idOf(call)}:${receipt.operationId ?? ''}`
    if (receivedIds.has(key)) return
    receivedIds.add(key)
    const value = resultOf(receipt)
    observed.received.push({ tool, callId: idOf(call), operationId: receipt.operationId, state: receipt.state ?? receipt.phase,
      requestIndex: context.requestIndex, ...(value.decisionId ? { decisionId: value.decisionId } : {}),
      ...(value.documentId ? { documentId: value.documentId } : {}), ...(value.status ? { status: value.status } : {}),
      ...(value.answer !== undefined ? { answer: value.answer } : {}), ...(value.revision ? { revision: value.revision } : {}) })
  }
  const emit = (context, name, args) => {
    const call = context.call(name, args)
    observed.emitted.push({ tool: name, callId: idOf(call), requestIndex: context.requestIndex, args })
    return [call]
  }
  const finish = key => { if (!finishedIds.has(key)) { finishedIds.add(key); observed.finishedTurns.push(key) } return [] }
  return {
    observed,
    async selectCalls(context) {
      const text = String(context.userText ?? '')
      const continuation = /Human decision\s+(decision-[A-Za-z0-9_-]+):\s*([A-Za-z0-9_-]+)\.\s*Read\b/u.exec(text)
      if (!continuation && !text.includes('CREATIVE_DECISION')) return undefined
      const calls = currentCalls(context), { creativeScenarioReplies } = await helpers(), replies = creativeScenarioReplies(context.body ?? { messages: context.messages ?? [] })
      if (!continuation) {
        const requested = calls.find(call => nameOf(call) === 'request_decision')
        if (!requested) return emit(context, 'request_decision', { question: QUESTION, choices: CHOICES.map(choice => ({ ...choice })) })
        const receipt = replies.get(idOf(requested))
        assert(receipt && !receipt.error, 'The native runtime must return the actual request_decision receipt.')
        const value = resultOf(receipt)
        assert.equal(value.status, 'pending'); assert.equal(value.question, QUESTION)
        assert.equal(typeof value.decisionId, 'string'); assert(value.decisionId.startsWith('decision-'))
        note('request_decision', requested, receipt, context)
        // Requesting a choice ends this input. The fixture never answers it or
        // writes a speculative document before a fresh human continuation.
        return finish(`requested:${value.decisionId}`)
      }
      const [, decisionId, continuationAnswer] = continuation
      const read = calls.find(call => nameOf(call) === 'read_decision')
      if (!read) return emit(context, 'read_decision', { decisionId })
      const receipt = replies.get(idOf(read))
      assert(receipt && !receipt.error, 'No document may be emitted without the actual read_decision receipt.')
      const saved = resultOf(receipt)
      assert.equal(saved.decisionId, decisionId, 'Use the original Main decision identity.')
      assert.equal(saved.status, 'answered', 'Wait for a saved human answer.')
      assert.equal(saved.answer, continuationAnswer, 'The continuation must agree with the authoritative saved answer.')
      assert(CHOICES.some(choice => choice.id === saved.answer), 'The saved answer must be an offered choice.')
      note('read_decision', read, receipt, context)
      const written = calls.find(call => nameOf(call) === 'project_document')
      if (written) {
        const delivery = replies.get(idOf(written))
        assert(delivery && !delivery.error && (delivery.state ?? delivery.phase) === 'completed', 'The native runtime must return a completed project_document receipt.')
        assert.equal(typeof resultOf(delivery).documentId, 'string')
        note('project_document', written, delivery, context)
        return finish(`delivered:${decisionId}`)
      }
      const label = saved.choices?.find(choice => choice.id === saved.answer)?.label ?? CHOICES.find(choice => choice.id === saved.answer).label
      return emit(context, 'project_document', { title: DOCUMENT_TITLE, expectedRevision: 0,
        text: JSON.stringify({ decisionId: saved.decisionId, answer: saved.answer, label, question: saved.question }, null, 2) })
    },
  }
}

async function wait(read, label, timeout = 120000) {
  const end = Date.now() + timeout
  while (Date.now() < end) { const result = await read(); if (result) return result; await delay(100) }
  throw new Error('Timeout: ' + label)
}

/** Reuses the caller's sole packaged App and an existing active project. Every
 * mutation is a visible UI action or a model tool handled by production Main. */
async function runDecisionPackagedAcceptance({ s, scenario }) {
  assert(s?.app && s?.page && typeof s.snapshot === 'function' && scenario?.selectCalls, 'Pass an existing packaged session and its active model decision scenario.')
  const output = path.join(s.output, 'decisions'); fs.mkdirSync(output, { recursive: true })
  const reportFile = path.join(output, 'packaged-decision-report.json')
  const report = { status: 'Running', startedAt: new Date().toISOString(), evidenceClass: 'Existing packaged HoodMagic App UI + actual OpenCode runtime + local model protocol fixture + production Main decisions/documents', paidRequests: 0, checks: [], captures: [] }
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const click = async (locator, label) => {
    if (s.click) return s.click(locator, label)
    await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded(); await locator.click()
  }
  const capture = async label => { const file = path.join(output, label + '.png'); await s.page.screenshot({ path: file }); report.captures.push(file); save() }
  const run = async () => {
    const runtime = await s.app.evaluate(({ app }) => ({ packaged: app.isPackaged, executable: process.execPath, profile: app.getPath('userData') }))
    assert(runtime.packaged, 'Use the packaged App.')
    assert.equal(path.resolve(runtime.executable).toLowerCase(), path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe').toLowerCase())
    const profileWithinTmp = path.relative(path.join(root, 'tmp'), path.resolve(runtime.profile))
    assert(profileWithinTmp && !path.isAbsolute(profileWithinTmp) && profileWithinTmp !== '..' && !profileWithinTmp.startsWith('..' + path.sep), 'Decision acceptance is limited to an isolated repository tmp profile.')
    const initial = await s.snapshot(), preferred = s.report?.identity?.projectId ?? s.report?.projectId ?? s.projectId
    const project = initial.projects.find(project => project.id === preferred && project.value.lifecycle === 'active') ?? initial.projects.find(project => project.value.lifecycle === 'active')
    assert(project, 'An existing active project is required; this helper does not create one.')
    report.runtime = runtime; report.projectId = project.id
    const priorDecisions = new Set(initial.documents.filter(document => document.value.kind === 'decision').map(document => document.id))
    const marker = `CREATIVE_DECISION_${randomUUID()}: ask the human to choose a product-film direction, then wait for the saved human decision.`
    report.marker = marker
    await click(s.page.locator('.app-navigation-rail').getByRole('button', { name: /^(创作助手|Creative Assistant)$/u, exact: true }), 'open Creative Assistant for human decision')
    await s.page.getByTestId('creative-assistant').waitFor()
    const title = project.value.title.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    const projectRow = s.page.locator('.creative-project-row').filter({ hasText: new RegExp('^' + title + '$', 'u') })
    if (!await projectRow.isVisible()) await click(s.page.locator('.creative-tree-toggle'), 'open project tree')
    await s.page.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
    await projectRow.waitFor({ state: 'attached' })
    if (await projectRow.getAttribute('aria-pressed') !== 'true') await click(projectRow, 'select existing decision project')
    await s.page.waitForFunction(() => document.querySelector('.creative-project-row[aria-pressed="true"]') !== null)
    await s.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const context = s.page.locator('.creative-context')
    if (await context.isVisible()) await click(context.getByRole('button', { name: /^(关闭|Close)$/u, exact: true }), 'close context before model request')
    const observedEvents = new Map(); let cursor = 0
    const snapshot = async () => {
      let state
      for (let page = 0; page < 100; page++) {
        state = (await s.page.evaluate(request => window.videoTool.creative(request), { type: 'snapshot', projectId: project.id, afterSequence: cursor })).snapshot
        assert(state, 'Production Main snapshot is required.')
        for (const event of state.events) observedEvents.set(event.sequence, event)
        cursor = Math.max(cursor, state.lastSequence)
        if (state.events.length < 1000) return state
      }
      throw new Error('Decision event pagination exceeded 100 pages.')
    }
    await snapshot()
    await s.page.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true }).fill(marker)
    await click(s.page.locator('.creative-composer').getByRole('button', { name: /^(发送|Send)$/u, exact: true }), 'request necessary human choice through real model runtime')
    const pending = await wait(async () => (await snapshot()).documents.find(document => document.projectId === project.id && !priorDecisions.has(document.id) && document.value.kind === 'decision' && document.value.question === QUESTION && document.value.status === 'pending'), 'actual pending Main decision')
    const beforeAnswer = await snapshot(), session = beforeAnswer.sessions.find(session => session.id === pending.value.sessionId)
    assert(session?.value.runtimeSessionId, 'A real native runtime session must own this decision.')
    const firstUser = session.value.messages.find(message => message.role === 'user' && message.text === marker)
    assert(firstUser, 'The original UI input must be persisted in the same primary session.')
    assert(!beforeAnswer.documents.some(document => document.value.title === DOCUMENT_TITLE && String(document.value.text).includes(pending.id)), 'No decision delivery may exist before the human answer.')
    await wait(() => scenario.observed.received.find(receipt => receipt.tool === 'request_decision' && receipt.decisionId === pending.id), 'native request_decision result returned through the model protocol')
    if (!await context.isVisible()) await click(s.page.getByRole('button', { name: /^(项目上下文|Project context)$/u, exact: true }), 'open human decision controls')
    const card = context.locator('[data-decision-id="' + pending.id + '"]')
    await card.waitFor(); await capture('pending-human-choice')
    await click(card.getByRole('button', { name: /^(决定选项|Decision choice):/u }), 'choose a human decision option')
    await click(s.page.getByRole('option', { name: '使用场景', exact: true }), 'human explicitly chooses scene rather than the first default')
    await click(card.getByRole('button', { name: /^(提交决定|Submit decision)$/u, exact: true }), 'submit human choice through visible controls')
    const delivered = await wait(async () => {
      const state = await snapshot(), decision = state.documents.find(document => document.id === pending.id)
      if (decision?.value.status !== 'answered') return undefined
      const document = state.documents.find(document => document.projectId === project.id && document.value.title === DOCUMENT_TITLE && String(document.value.text).includes(pending.id))
      return document && { state, decision, document }
    }, 'answered decision read by native runtime and persisted as a real document')
    const { decision, document } = delivered, saved = JSON.parse(document.value.text)
    assert.equal(decision.value.answer, 'scene'); assert.equal(decision.value.answeredBy, 'human'); assert.equal(decision.revision, pending.revision + 1)
    assert.equal(saved.decisionId, pending.id); assert.equal(saved.answer, 'scene'); assert.equal(saved.label, '使用场景')
    assert.equal(document.revision, 1); assert.equal(document.value.sourceSessionId, session.id)
    const afterSession = delivered.state.sessions.find(item => item.id === session.id)
    assert.equal(afterSession.value.runtimeSessionId, session.value.runtimeSessionId)
    const resumedUser = afterSession.value.messages.find(message => message.role === 'user' && message.text.startsWith(`Human decision ${pending.id}: scene. Read`))
    assert(resumedUser); assert.notEqual(resumedUser.id, firstUser.id)
    const inputIds = [inputIdOf(firstUser.id), inputIdOf(resumedUser.id)]
    assert.notEqual(...inputIds)
    await wait(async () => { await snapshot(); return inputIds.every(id => [...observedEvents.values()].some(event => event.type === 'runtime_activity' && event.data?.runtimeSessionId === session.value.runtimeSessionId && event.data?.messageId === id)) }, 'both distinct input identities observed from actual native runtime events')
    const answerEvent = [...observedEvents.values()].find(event => event.type === 'decision_answered_by_human' && event.data?.decisionId === pending.id)
    assert(answerEvent); assert.equal(resumedUser.id, `user-${answerEvent.operationId}:continue`)
    await wait(() => scenario.observed.received.find(receipt => receipt.tool === 'project_document' && receipt.documentId === document.id), 'native project_document completion receipt')
    const requestReceipt = scenario.observed.received.find(receipt => receipt.tool === 'request_decision' && receipt.decisionId === pending.id)
    const readReceipt = scenario.observed.received.find(receipt => receipt.tool === 'read_decision' && receipt.decisionId === pending.id)
    const documentReceipt = scenario.observed.received.find(receipt => receipt.tool === 'project_document' && receipt.documentId === document.id)
    assert(readReceipt && documentReceipt); assert.equal(requestReceipt.operationId, pending.value.requestedByOperationId)
    assert.equal(readReceipt.answer, 'scene'); assert.equal(readReceipt.status, 'answered')
    assert.equal(document.id, 'document-' + documentReceipt.operationId)
    assert.equal(new Set([requestReceipt.callId, readReceipt.callId, documentReceipt.callId]).size, 3)
    await capture('answered-choice-and-native-delivery')
    assert.equal(typeof s.modelRequestCount, 'function', 'Decision revision acceptance requires the local fixture request counter.')
    const beforeRevision = await snapshot(), beforeProject = beforeRevision.projects.find(item => item.id === project.id)
    const contextRevisionBefore = Number(beforeProject.value.contextRevision ?? 1), modelRequestsBefore = await s.modelRequestCount()
    const originalWorks = new Map(beforeRevision.work.map(work => [work.id, work]))
    await click(card.getByRole('button', { name: /^(修改决定|Revise decision)$/u, exact: true }), 'human revises an already confirmed decision')
    await click(card.getByRole('button', { name: /^(决定选项|Decision choice):/u }), 'open the revised human choice')
    await click(s.page.getByRole('option', { name: '产品细节', exact: true }), 'human changes the saved choice to product details')
    await click(card.getByRole('button', { name: /^(保存修改并重审|Save revision for review)$/u, exact: true }), 'save changed decision and require dependency review')
    const revised = await wait(async () => {
      const state = await snapshot(), savedDecision = state.documents.find(item => item.id === pending.id)
      return savedDecision?.value.answer === 'detail' && savedDecision.value.reviewRequired === true ? { state, decision: savedDecision } : undefined
    }, 'confirmed decision revised with persistent review gate')
    assert.equal(revised.decision.revision, decision.revision + 1)
    assert.equal(revised.decision.value.contextRevision, contextRevisionBefore + 1)
    assert.equal(revised.state.projects.find(item => item.id === project.id).value.contextRevision, contextRevisionBefore + 1)
    assert.equal(typeof revised.decision.value.workspaceId, 'string')
    assert(Array.isArray(revised.decision.value.affectedWorkIds))
    assert(revised.decision.value.previousAnswers.some(item => item.answer === 'scene' && item.revision === decision.revision))
    const affected = new Set(revised.decision.value.affectedWorkIds)
    for (const work of revised.state.work.filter(work => affected.has(work.id))) {
      const original = originalWorks.get(work.id)
      assert(original, 'The affected work identity must already exist.')
      assert.equal(work.value.reviewRequired, true)
      assert(work.value.decisionReviewIds.includes(pending.id))
      assert.equal(work.value.contextRevision, contextRevisionBefore + 1)
      assert.deepEqual(work.value.deliveries, original.value.deliveries, 'A decision revision preserves real delivered receipts.')
      const terminal = ['succeeded', 'failed', 'cancelled', 'reconciliation_required'].includes(original.value.state)
      assert.equal(work.value.state, terminal ? original.value.state : 'waiting_user')
    }
    const retainedDocument = revised.state.documents.find(item => item.id === document.id)
    assert.equal(retainedDocument.revision, document.revision); assert.equal(retainedDocument.value.text, document.value.text)
    await wait(() => card.getByRole('button', { name: /^(确认已重审|Confirm review complete)$/u, exact: true }).isVisible(), 'visible explicit human review control')
    await capture('revised-choice-requires-review')
    await delay(1000)
    assert.equal(await s.modelRequestCount(), modelRequestsBefore, 'Revising must not submit any model or replay generation.')
    await card.getByRole('textbox', { name: /^(重审结论|Review finding):/u }).fill('已检查已保存的成果及依赖，保留原交付；稍后明确继续。')
    await click(card.getByRole('button', { name: /^(确认已重审|Confirm review complete)$/u, exact: true }), 'human explicitly confirms review without continuing execution')
    const reviewed = await wait(async () => {
      const state = await snapshot(), savedDecision = state.documents.find(item => item.id === pending.id)
      return savedDecision?.value.reviewRequired === false && savedDecision.revision === revised.decision.revision + 1 ? { state, decision: savedDecision } : undefined
    }, 'review completion persisted without automatic continuation')
    assert.equal(reviewed.decision.value.answer, 'detail'); assert.equal(reviewed.decision.value.contextRevision, contextRevisionBefore + 1)
    assert.equal(reviewed.decision.value.reviewResolvedBy, 'human')
    for (const work of reviewed.state.work.filter(work => affected.has(work.id))) {
      assert(!work.value.decisionReviewIds.includes(pending.id))
      assert.deepEqual(work.value.deliveries, originalWorks.get(work.id).value.deliveries)
      assert.equal(work.value.state, revised.state.work.find(item => item.id === work.id).value.state)
    }
    assert.equal(reviewed.state.documents.find(item => item.id === document.id).revision, document.revision)
    await delay(1000)
    assert.equal(await s.modelRequestCount(), modelRequestsBefore, 'Confirming review must not automatically continue a model or media request.')
    const reviseEvent = [...observedEvents.values()].find(event => event.type === 'decision_revised_by_human' && event.data?.decisionId === pending.id)
    const reviewEvent = [...observedEvents.values()].find(event => event.type === 'decision_review_resolved_by_human' && event.data?.decisionId === pending.id)
    assert(reviseEvent && reviewEvent); assert.notEqual(reviseEvent.operationId, reviewEvent.operationId)
    await capture('review-complete-explicit-continuation-required')
    return { projectId: project.id, sessionId: session.id, runtimeSessionId: session.value.runtimeSessionId,
      decision: { id: decision.id, revision: decision.revision, answer: decision.value.answer, answeredBy: decision.value.answeredBy },
      revisionAndReview: { revisedAnswer: revised.decision.value.answer, revisedDecisionRevision: revised.decision.revision, reviewedDecisionRevision: reviewed.decision.revision, contextRevisionBefore, contextRevisionAfter: reviewed.decision.value.contextRevision, affectedWorkIds: [...affected], retainedDocumentId: document.id, deliveredReceiptsPreserved: true, reviewConfirmedByHuman: true, autoModelRequests: 0, modelRequestsBefore, modelRequestsAfter: await s.modelRequestCount() },
      inputs: [{ userMessageId: firstUser.id, nativeInputId: inputIds[0] }, { userMessageId: resumedUser.id, nativeInputId: inputIds[1] }],
      receipts: [requestReceipt, readReceipt, documentReceipt], document: { id: document.id, revision: document.revision, text: document.value.text }, nativeInputEventsObserved: true }
  }
  const checked = async () => {
    const check = { id: 'human-decision-ui-to-native-runtime-continuation', status: 'Running' }; report.checks.push(check); save()
    try { const result = await run(); Object.assign(check, result); check.status = 'Passed'; return result }
    catch (error) { check.status = 'Failed'; check.error = String(error.stack ?? error); throw error }
    finally { save() }
  }
  try { if (s.check) await s.check('human-decision-ui-to-native-runtime-continuation', checked); else await checked(); report.status = 'Passed' }
  catch (error) { report.status = 'Failed'; report.error = String(error.stack ?? error); throw error }
  finally { report.finishedAt = new Date().toISOString(); report.observed = scenario.observed; save() }
  return report
}

/** Tests the model fixture, protocol envelopes and strict use of returned
 * identities. Synthetic tool receipts are not Main/runtime/App acceptance. */
async function runDecisionScenarioSelftest(options = {}) {
  const { startCreativeHarnessFixture } = await import(pathToFileURL(path.join(__dirname, 'creative-harness-fixture.mjs')).href)
  const report = { status: 'Running', evidenceClass: 'Real local model HTTP fixture, Chat Completions/Responses protocol; synthetic tool receipts only', protocols: [], officialRuntime: 'Unrun', mainBusinessExecution: 'Unrun', packagedApp: 'Unrun', paidRequests: 0 }
  const fields = { request_decision: { question: { type: 'string' }, choices: { type: 'array', items: { type: 'object' } } }, read_decision: { decisionId: { type: 'string' } }, project_document: { title: { type: 'string' }, text: { type: 'string' }, expectedRevision: { type: 'integer', minimum: 0 } } }
  const tools = Object.entries(fields).map(([name, properties]) => ({ type: 'function', function: { name, parameters: { type: 'object', properties: { input: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false } }, required: ['input'], additionalProperties: false } } }))
  for (const protocol of ['chat_completions', 'responses']) {
    const scenario = createDecisionScenario(), fixture = await startCreativeHarnessFixture({ scenario, delayMs: 0 })
    try {
      const marker = 'CREATIVE_DECISION_SELFTEST_' + protocol, history = [{ role: 'user', content: marker }]
      const post = async () => {
        const body = { model: 'fixture-agent', tools, stream: false, ...(protocol === 'responses' ? { input: history } : { messages: history }) }
        const response = await fetch(fixture.origin + (protocol === 'responses' ? '/v1/responses' : '/v1/chat/completions'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
        const value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value))
        const calls = protocol === 'responses' ? value.output.filter(item => item.type === 'function_call') : value.choices[0].message.tool_calls ?? []
        history.push(...(protocol === 'responses' ? value.output : [value.choices[0].message]))
        return calls
      }
      const args = call => JSON.parse(call.function?.arguments ?? call.arguments).input
      const reply = (call, receipt, envelope = false) => {
        const content = JSON.stringify(envelope ? { content: [{ type: 'text', text: JSON.stringify(receipt) }] } : receipt)
        history.push(protocol === 'responses' ? { type: 'function_call_output', call_id: idOf(call), output: content } : { role: 'tool', tool_call_id: idOf(call), content })
      }
      const [request] = await post(); assert.equal(nameOf(request), 'request_decision'); assert.deepEqual(args(request), { question: QUESTION, choices: CHOICES })
      const decisionId = 'decision-real-returned-' + protocol
      reply(request, { operationId: 'tool-request', state: 'waiting_user', result: { decisionId, status: 'pending', question: QUESTION, choices: CHOICES, revision: 1 } }, true)
      assert.deepEqual(await post(), [], 'Initial round must stop after requesting the human.')
      history.push({ role: 'user', content: `Human decision ${decisionId}: scene. Read the saved decision and latest objects before continuing.` })
      const [read] = await post(); assert.equal(nameOf(read), 'read_decision'); assert.deepEqual(args(read), { decisionId })
      reply(read, { operationId: 'tool-read', state: 'read', result: { decisionId, status: 'answered', answer: 'scene', question: QUESTION, choices: CHOICES, revision: 2 } }, true)
      const [document] = await post(); assert.equal(nameOf(document), 'project_document'); assert.equal(args(document).expectedRevision, 0)
      assert.deepEqual(JSON.parse(args(document).text), { decisionId, answer: 'scene', label: '使用场景', question: QUESTION })
      reply(document, { operationId: 'tool-document', state: 'completed', result: { documentId: 'native-returned-document-' + protocol, revision: 1 } })
      assert.deepEqual(await post(), [])
      assert.deepEqual(scenario.observed.received.map(receipt => receipt.tool), ['request_decision', 'read_decision', 'project_document'])
      assert.equal(scenario.observed.emitted.length, 3)
      assert.equal(await scenario.selectCalls({ userText: 'unrelated extension turn', call: () => { throw Error('must not intercept unrelated input') } }), undefined)
      report.protocols.push({ protocol, requests: fixture.evidence.length, emitted: scenario.observed.emitted.map(call => call.tool), actualReturnedDecisionId: decisionId, nestedInputSchemaPreserved: true, initialRoundStops: true, noBusinessWrites: true })
    } finally { await fixture.close() }
  }
  const untrusted = createDecisionScenario(), call = (name, args) => ({ id: 'call-read', type: 'function', function: { name, arguments: JSON.stringify({ input: args }) } })
  const text = 'Human decision decision-negative: scene. Read the saved decision.'
  const body = { messages: [{ role: 'user', content: text }] }
  const [read] = await untrusted.selectCalls({ body, userText: text, call })
  body.messages.push({ role: 'assistant', tool_calls: [read] }, { role: 'tool', tool_call_id: read.id, content: JSON.stringify({ operationId: 'tool-negative', state: 'read', result: { decisionId: 'decision-negative', status: 'answered', answer: 'detail' } }) })
  await assert.rejects(untrusted.selectCalls({ body, userText: text, call }), /authoritative saved answer/u)
  assert.equal(untrusted.observed.emitted.length, 1, 'A mismatched answer must never emit project_document.')
  report.rejectsMismatchedSavedAnswer = true; report.status = 'Passed'
  const output = options.output ?? path.join(root, 'output/creative-harness/decision-scenario')
  fs.mkdirSync(output, { recursive: true }); fs.writeFileSync(path.join(output, 'selftest.json'), JSON.stringify(report, null, 2))
  return report
}

module.exports = { createDecisionScenario, runDecisionPackagedAcceptance, runDecisionScenarioSelftest }
if (require.main === module) runDecisionScenarioSelftest().then(report => process.stdout.write(JSON.stringify(report) + '\n')).catch(error => { console.error(error); process.exitCode = 1 })
