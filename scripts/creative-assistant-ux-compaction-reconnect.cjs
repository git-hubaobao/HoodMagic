'use strict'

// Importing this helper never launches an App or sends a model input. The
// caller owns one current packaged App and its ordinary V5 loopback model bridge.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { sendAssistantUxScenario } = require('./creative-assistant-ux-packaged-acceptance.cjs')
const { stored } = require('./creative-assistant-ux-session-controls.cjs')
const marker = '__hoodmagicCompactionReconnectFinal8'

async function installFault(t, sessionId) {
  return t.s.app.evaluate((_electron, input) => {
    if (globalThis[input.marker]) throw Error('A compaction reconnect fault already exists')
    const original = globalThis.fetch, normalize = value => value.replaceAll('\\', '/').toLowerCase().replace(/\/$/u, '')
    const profile = normalize(input.profile), segment = '/' + input.sessionId.toLowerCase() + '/'
    const state = { original, wrapper: undefined, origin: undefined, directory: undefined, headers: undefined, requests: [], pendingPost: undefined, cut: undefined, wrapped: false, cuts: 0, lostResponses: 0, cutAt: undefined }
    const wrapper = async (resource, init) => {
      const url = new URL(typeof resource === 'string' || resource instanceof URL ? String(resource) : resource.url)
      const method = (init?.method ?? (typeof resource === 'object' && 'method' in resource ? resource.method : 'GET')).toUpperCase()
      const headers = new Headers(init?.headers ?? (typeof resource === 'object' && 'headers' in resource ? resource.headers : undefined))
      const directory = url.searchParams.get('directory') ?? decodeURIComponent(headers.get('x-opencode-directory') ?? '')
      const normalized = normalize(directory), scoped = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && normalized.startsWith(profile + '/') && normalized.includes(segment)
      const messagePath = /^\/session\/[^/]+\/message$/u.test(url.pathname)
      if (scoped && (url.pathname === '/event' || messagePath)) state.requests.push({ method, pathname: url.pathname, at: Date.now() })
      if (scoped && url.pathname === '/event' && !state.origin) { state.origin = url.origin; state.directory = directory; state.headers = headers }
      const upstream = original(resource, init)
      if (scoped && messagePath && method === 'POST') {
        let rejectLoss
        const loss = new Promise((_resolve, reject) => { rejectLoss = reject })
        const pending = { pathname: url.pathname, lost: false, rejectLoss }; state.pendingPost = pending
        const response = upstream.then(value => { if (pending.lost) void value.arrayBuffer().catch(() => undefined); return value })
        try { return await Promise.race([response, loss]) }
        finally { if (state.pendingPost === pending && !pending.lost) state.pendingPost = undefined }
      }
      const response = await upstream
      if (!scoped || url.origin !== state.origin || url.pathname !== '/event' || method !== 'GET' || state.wrapped) return response
      if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) throw Error('Expected the actual official-runtime SSE body')
      state.wrapped = true
      const reader = response.body.getReader(); let closed = false, output
      const stream = new ReadableStream({ start(controller) {
        output = controller
        void (async () => { try { while (!closed) { const chunk = await reader.read(); if (closed) return; if (chunk.done) { closed = true; controller.close(); return } controller.enqueue(chunk.value) } } catch (error) { if (!closed) { closed = true; controller.error(error) } } })()
      }, cancel(reason) { closed = true; return reader.cancel(reason) } })
      state.cut = () => {
        const pending = state.pendingPost
        if (closed || state.cuts || !pending || pending.lost) throw Error('The selected live event stream and original prompt response are required')
        state.cuts++; state.lostResponses++; state.cutAt = Date.now(); pending.lost = true
        pending.rejectLoss(new TypeError('Task-local loss of the original runtime prompt response; the request is not replayed.'))
        closed = true; output.close(); void reader.cancel('Task-local one-time event EOF').catch(() => undefined)
        return { cuts: state.cuts, lostResponses: state.lostResponses, cutAt: state.cutAt, originalPost: pending.pathname }
      }
      return new Response(stream, { status: response.status, statusText: response.statusText, headers: response.headers })
    }
    state.wrapper = wrapper; globalThis[input.marker] = state; globalThis.fetch = wrapper
    return { installed: true, sessionId: input.sessionId, onlyTaskOwnedRuntimeHttp: true, supplierAndToolBytesUnchanged: true }
  }, { marker, profile: t.media.profile, sessionId })
}
async function inspectFault(t) {
  return t.s.app.evaluate((_electron, key) => { const value = globalThis[key]; return value ? { installed: true, origin: value.origin, requests: value.requests, wrapped: value.wrapped, pendingPost: value.pendingPost?.pathname, cuts: value.cuts, lostResponses: value.lostResponses, cutAt: value.cutAt } : { installed: false } }, marker)
}
async function readRuntime(t, runtimeSessionId) {
  return t.s.app.evaluate(async (_electron, input) => {
    const value = globalThis[input.marker]; if (!value?.origin || !value.directory || !value.headers) throw Error('The task-owned runtime directory is not yet observed')
    const url = new URL('/session/' + encodeURIComponent(input.runtimeSessionId) + '/message', value.origin); url.searchParams.set('directory', value.directory); url.searchParams.set('limit', '200')
    const response = await value.original(url, { headers: value.headers }); if (!response.ok) throw Error('Read-only actual runtime GET failed')
    return (await response.json()).map(message => ({ id: message.info.id, role: message.info.role, parentId: message.info.parentID, agent: message.info.agent, mode: message.info.mode, summary: message.info.summary === true, completed: !!message.info.time.completed, error: !!message.info.error, parts: message.parts.map(part => ({ type: part.type, ...(part.type === 'text' ? { text: part.text } : {}), ...(part.type === 'compaction' ? { auto: part.auto, overflow: part.overflow } : {}) })) }))
  }, { marker, runtimeSessionId })
}
async function restoreFault(t) {
  return t.s.app.evaluate((_electron, key) => { const value = globalThis[key]; if (!value) return { restored: true, wasInstalled: false }; if (globalThis.fetch !== value.wrapper) throw Error('Another owner changed fetch; preserve their wrapper'); globalThis.fetch = value.original; delete globalThis[key]; return { restored: true, wasInstalled: true } }, marker)
}
async function publicEvents(t, sessionId) {
  const events = []; let afterSequence = 0
  for (;;) { const page = (await t.api({ type: 'conversationEvents', sessionId, afterSequence, limit: 200 })).result; events.push(...page.events); if (page.events.length < 200 || page.lastSequence <= afterSequence) return events; afterSequence = page.lastSequence }
}
async function run(t, { maximumWarmups = 60 } = {}) {
  assert(t.dualModel?.requests && t?.s?.app && t?.api, 'Use the current actual packaged App with the normal V5 local TLS bridge')
  const identity = { ...t.report.identity }, token = 'FINAL8_COMPACT_' + randomUUID().slice(0, 8)
  const created = (await t.api({ type: 'createSession', operationId: randomUUID(), projectId: identity.projectId, title: 'Compaction reconnect ' + token })).result
  const sessionId = created.sessionId, owned = { projectId: identity.projectId, sessionId }, local = { ...t, report: { ...t.report, identity: owned } }
  let installed = false, release = () => {}, entered = false, holdRequests = []
  const operation = id => stored(t, identity.projectId).operations.find(value => value.id === id)
  try {
    await installFault(t, sessionId); installed = true
    return await t.check('C08-compaction-clone-first-unfinished-reconnect-lost-send-final-calibration', async () => {
      const before = await t.s.snapshot(), transportStart = t.dualModel.requests.length
      let warmups = 0
      for (; warmups < maximumWarmups; warmups++) {
        await sendAssistantUxScenario(local, 'UX_TEXT compaction-reconnect-warmup-' + token + '-' + warmups, { viaUi: false })
        const last = t.dualModel.requests.filter(value => value.requestPurpose === 'model' && value.state === 'completed').at(-1)
        if ((last?.requestBytes ?? 0) >= 82000) { warmups++; break }
      }
      assert(warmups < maximumWarmups, 'Warmup did not reach the actual unchanged context boundary')
      const held = new Promise(resolve => { release = resolve })
      t.configure({ controlHold: async ({ userText, requestIndex }) => { assert(userText.includes(token), 'Only the exact task-local held input is accepted'); entered = true; holdRequests.push(requestIndex); await held } })
      const operationId = randomUUID(), specialStart = t.dualModel.requests.length
      await t.api({ type: 'send', operationId, sessionId, text: 'UX_CONTROL_HOLD ' + token + ' Continue this conversation after automatic compaction. ' + 'detail '.repeat(3300) })
      await waitFor(() => entered, 'the original input reaches its held post-compaction local model', 120000)
      const op = operation(operationId); assert.equal(op.phase, 'running')
      const nativeBefore = await readRuntime(t, op.runtimeSessionId), inputIndex = nativeBefore.findIndex(message => message.id === op.inputId)
      assert(inputIndex >= 0)
      const current = nativeBefore.slice(inputIndex + 1), summaryIndex = current.findIndex(message => message.summary && message.mode === 'compaction' && message.completed && !message.error)
      assert(summaryIndex >= 0, 'The held input itself must have completed a real automatic compaction')
      const summary = current[summaryIndex], compact = current.find(message => message.id === summary.parentId), clone = current[summaryIndex + 1]
      assert(compact?.parts.some(part => part.type === 'compaction' && part.auto && part.overflow)); assert.equal(clone?.role, 'user'); assert.equal(clone.agent, 'hoodmagic')
      const unfinished = current.find(message => message.role === 'assistant' && message.parentId === clone.id && !message.summary && !message.completed)
      assert(unfinished, 'An actual unfinished assistant with the clone parent must exist before its first model text')
      const fault = await t.s.app.evaluate((_electron, key) => globalThis[key].cut(), marker)
      await waitFor(() => operation(operationId).phase === 'reconciliation_required', 'lost original prompt response retains its exact unknown operation')
      const gateBefore = (await t.api({ type: 'effectGates', projectId: identity.projectId })).result.filter(gate => gate.value.targetId === sessionId && gate.value.active)
      assert(gateBefore.length > 0)
      await waitFor(async () => { const value = await inspectFault(t), after = value.requests.filter(request => request.at >= value.cutAt); return after.some(request => request.method === 'GET' && request.pathname === '/event') && after.some(request => request.method === 'GET' && request.pathname === `/session/${op.runtimeSessionId}/message`) }, 'actual event reconnect and GET calibration of the unfinished clone reply', 30000)
      release()
      const finalSession = await waitFor(async () => { const value = (await t.s.snapshot()).sessions.find(session => session.id === sessionId); return value?.value.messages.find(message => message.id === unfinished.id && message.turnId === operationId)?.text && value }, 'completed answer persisted by read-only calibration after the original send response was lost', 60000)
      const answer = finalSession.value.messages.find(message => message.id === unfinished.id), events = await publicEvents(t, sessionId), nativeAfter = await readRuntime(t, op.runtimeSessionId)
      const finalNative = nativeAfter.find(message => message.id === unfinished.id); assert(finalNative.completed && !finalNative.error)
      assert.equal(answer.text, finalNative.parts.filter(part => part.type === 'text').map(part => part.text).join('\n'))
      assert.equal(finalSession.value.messages.filter(message => message.id === unfinished.id).length, 1)
      assert.equal(events.filter(event => event.type === 'assistant_text' && event.messageId === unfinished.id && event.final).length, 1)
      assert(events.filter(event => event.messageId === unfinished.id).every(event => event.turnId === operationId && event.sessionId === sessionId))
      assert.equal(operation(operationId).phase, 'reconciliation_required'); assert.equal(operation(operationId).inputId, op.inputId)
      const gateAfter = (await t.api({ type: 'effectGates', projectId: identity.projectId })).result.filter(gate => gate.value.targetId === sessionId && gate.value.active)
      assert.deepEqual(gateAfter, gateBefore); assert.equal(holdRequests.length, 1)
      const fact = await inspectFault(t); assert.equal(fact.cuts, 1); assert.equal(fact.lostResponses, 1)
      assert.equal(fact.requests.filter(request => request.method === 'POST' && request.pathname === `/session/${op.runtimeSessionId}/message`).length, warmups + 1, 'Each explicit input may be submitted exactly once')
      assert.equal(t.dualModel.requests.slice(specialStart).filter(request => request.requestPurpose === 'model' && request.userMarker === token).length, 1)
      const summaries = nativeAfter.filter(message => message.summary || message.mode === 'compaction' || message.agent === 'compaction')
      assert(finalSession.value.messages.every(message => !summaries.some(summary => summary.id === message.id) && !message.text.includes('UX_INTERNAL_COMPACTION_SUMMARY')))
      assert(events.every(event => !summaries.some(summary => summary.id === event.messageId) && !String(event.text ?? '').includes('UX_INTERNAL_COMPACTION_SUMMARY')))
      await t.s.click(t.s.page.locator('.app-navigation-rail').getByRole('button', { name: /^(创作助手|Creative Assistant)$/u, exact: true }), 'open current-package compaction recovery result')
      const tree = t.s.page.locator('.creative-tree'), toggle = t.s.page.locator('.creative-header').getByRole('button', { name: /^(项目与会话|Projects and chats)$/u, exact: true })
      if (!await tree.isVisible()) await t.s.click(toggle, 'open narrow project navigation')
      // The caller may have been inspecting a different project. Expand this
      // input's real parent before locating its child; the wide layout has no
      // visible drawer toggle and must not be treated as a closed drawer.
      const parent = tree.locator(`[data-testid="creative-project-row"][data-project-id="${identity.projectId}"]`)
      await parent.waitFor({ state: 'attached' })
      if (await parent.getAttribute('aria-pressed') !== 'true') await t.s.click(parent, 'expand the recovered input parent project')
      if (!await tree.isVisible()) await t.s.click(toggle, 'reopen narrow navigation after selecting parent')
      const row = tree.locator(`[data-testid="creative-session-row"][data-session-id="${sessionId}"]`)
      await t.s.click(row, 'inspect exact recovered conversation')
      await waitFor(async () => await t.s.page.locator(`.creative-message.assistant[data-message-id="${answer.id}"]`).count() === 1, 'one actual recovered answer in the packaged UI')
      assert(!(await t.s.page.locator('.creative-messages').innerText()).includes('UX_INTERNAL_COMPACTION_SUMMARY'))
      const screenshot = await t.capture('compaction-reconnect-lost-send-current-package'), after = await t.s.snapshot()
      assert.equal(after.tasks.length, before.tasks.length); assert.equal(after.work.length, before.work.length)
      const restoration = await restoreFault(t); installed = false
      const result = { boundary: 'Actual caller-owned packaged App, production Main/preload/SQLite, normal V5 TLS transport, and official runtime. One exact-directory runtime /event EOF and loss of its in-flight original POST response; upstream request continues and all model/tool/GET bytes remain real. No provider replay, gate release, paid provider, OAuth or storage injection.', packageIdentity: t.report.packageIdentity, identity: owned, operationId, inputId: op.inputId, runtimeSessionId: op.runtimeSessionId, warmups, actualInputCount: warmups + 1, transportRequests: t.dualModel.requests.slice(transportStart), compactionRequest: compact.id, summaryId: summary.id, cloneId: clone.id, unfinishedAssistantId: unfinished.id, unfinishedTextLengthAtReconnect: unfinished.parts.filter(part => part.type === 'text').map(part => part.text).join('\n').length, answer, publicAnswerEvents: events.filter(event => event.messageId === unfinished.id), fault, http: fact, gateUnchanged: true, unknownOperationPreserved: true, originalModelAdmissions: holdRequests, restoration, screenshot }
      fs.writeFileSync(path.join(t.output, 'compaction-reconnect-production-state.json'), JSON.stringify(result, null, 2)); return result
    })
  } finally { release(); t.configure({ controlHold: undefined }); if (installed) await restoreFault(t); t.save() }
}
module.exports = { run, installFault, inspectFault, readRuntime, restoreFault }
