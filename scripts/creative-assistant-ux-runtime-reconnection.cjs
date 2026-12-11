'use strict'

// The caller owns the one packaged App. This cuts one actual official-runtime
// event response, after forwarding its bytes. It never replaces SDK/model/tool
// responses, reads private settings, or resubmits a prompt.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { stored } = require('./creative-assistant-ux-session-controls.cjs')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const composer = t => t.s.page.getByTestId('creative-composer')
const marker = '__hoodmagicAssistantSseReadFault20261109'
const operation = (t, id) => stored(t, t.report.identity.projectId).operations.find(value => value.id === id)

async function select(t, sessionId) {
  const row = t.s.page.locator(`[data-testid="creative-session-row"][data-session-id="${sessionId}"]`)
  if (!await row.isVisible()) await t.s.click(button(t.s.page, /^(项目与会话|Projects and chats)$/u).first(), 'open session navigation')
  await t.s.click(row, 'select exact runtime-reconnection chat')
  await waitFor(async () => await composer(t).getAttribute('data-session-id') === sessionId, 'selected reconnect session')
}
async function createSession(t) {
  const before = new Set((await t.s.snapshot()).sessions.map(value => value.id))
  await t.s.click(t.s.page.locator('.creative-header').getByRole('button', { name: /^(新会话|New chat)$/u, exact: true }), 'create isolated reconnect chat')
  return waitFor(async () => (await t.s.snapshot()).sessions.find(value => !before.has(value.id) && value.projectId === t.report.identity.projectId && value.value.role === 'primary'), 'new reconnect chat')
}
async function send(t, sessionId, text) {
  await select(t, sessionId)
  await t.s.page.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true }).fill(text)
  await t.s.click(button(composer(t), /^(发送|Send)$/u), 'send held request through actual packaged Main')
  return waitFor(async () => (await t.s.snapshot()).sessions.find(value => value.id === sessionId)?.value.messages.find(value => value.role === 'user' && value.text === text)?.turnId, 'exact original admitted turn')
}
async function events(t, sessionId) {
  const values = []; let afterSequence = 0
  for (;;) {
    const page = (await t.api({ type: 'conversationEvents', sessionId, afterSequence, limit: 200 })).result
    assert(page.events.every(event => event.sessionId === sessionId))
    values.push(...page.events)
    if (page.events.length < 200 || page.lastSequence <= afterSequence) return values
    afterSequence = page.lastSequence
  }
}
async function installFault(t, sessionId) {
  return t.s.app.evaluate((_electron, input) => {
    if (globalThis[input.marker]) throw Error('An event fault injector is already installed')
    const original = globalThis.fetch
    const normalize = value => value.replaceAll('\\', '/').toLowerCase().replace(/\/$/u, '')
    const profile = normalize(input.profile), sessionSegment = '/' + input.sessionId.toLowerCase() + '/'
    const state = { original, wrapper: undefined, origin: undefined, requests: [], cuts: 0, cutAt: undefined, cut: undefined, wrapped: false, directoryScoped: false }
    const wrapper = async (resource, init) => {
      const url = new URL(typeof resource === 'string' || resource instanceof URL ? String(resource) : resource.url)
      const method = (init?.method ?? (typeof resource === 'object' && 'method' in resource ? resource.method : 'GET')).toUpperCase()
      const headers = new Headers(init?.headers ?? (typeof resource === 'object' && 'headers' in resource ? resource.headers : undefined))
      const directory = normalize(url.searchParams.get('directory') ?? decodeURIComponent(headers.get('x-opencode-directory') ?? ''))
      const scoped = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && directory.startsWith(profile + '/') && directory.includes(sessionSegment)
      if (scoped && (url.pathname === '/event' || /^\/session\/[^/]+\/message$/u.test(url.pathname))) {
        state.requests.push({ method, origin: url.origin, pathname: url.pathname, at: Date.now() })
      }
      if (scoped && url.pathname === '/event' && method === 'GET' && !state.origin) { state.origin = url.origin; state.directoryScoped = true }
      const response = await original(resource, init)
      if (!scoped || url.origin !== state.origin || url.pathname !== '/event' || method !== 'GET' || state.wrapped) return response
      if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) throw Error('Expected the real successful official-runtime SSE response')
      state.wrapped = true
      const reader = response.body.getReader(); let closed = false, output
      const stream = new ReadableStream({
        start(controller) {
          output = controller
          void (async () => {
            try {
              while (!closed) {
                const result = await reader.read()
                if (closed) return
                if (result.done) { closed = true; controller.close(); return }
                controller.enqueue(result.value)
              }
            } catch (error) { if (!closed) { closed = true; controller.error(error) } }
          })()
        },
        cancel(reason) { closed = true; return reader.cancel(reason) },
      })
      state.cut = () => {
        if (closed || state.cuts) throw Error('The one selected event stream is no longer available')
        state.cuts++; state.cutAt = Date.now(); closed = true; output.close()
        void reader.cancel('task-owned single read-channel EOF').catch(() => undefined)
        return { cuts: state.cuts, cutAt: state.cutAt }
      }
      return new Response(stream, { status: response.status, statusText: response.statusText, headers: response.headers })
    }
    state.wrapper = wrapper; globalThis[input.marker] = state; globalThis.fetch = wrapper
    return { installed: true, directoryScopedSessionId: input.sessionId, noModelOrToolResponseReplacement: true }
  }, { marker, profile: t.media.profile, sessionId })
}
async function inspectFault(t) {
  return t.s.app.evaluate((_electron, key) => {
    const value = globalThis[key]
    if (!value) return { installed: false }
    return { installed: true, origin: value.origin, requests: value.requests, cuts: value.cuts, cutAt: value.cutAt, wrapped: value.wrapped, directoryScoped: value.directoryScoped }
  }, marker)
}
async function restoreFault(t) {
  return t.s.app.evaluate((_electron, key) => {
    const value = globalThis[key]
    if (!value) return { restored: true, wasInstalled: false }
    if (globalThis.fetch !== value.wrapper) throw Error('Another caller changed fetch; preserve that caller rather than overwriting it')
    globalThis.fetch = value.original; delete globalThis[key]
    return { restored: true, wasInstalled: true }
  }, marker)
}
async function run(t) {
  const gates = new Map(), suffix = randomUUID().slice(0, 8), identity = { ...t.report.identity }
  const add = name => {
    let release; const pending = new Promise(resolve => { release = resolve })
    const value = { token: `SSE_${name}_${suffix}`, entered: false, requests: [], release }; gates.set(value.token, { value, pending }); return value
  }
  const aHold = add('A'), bHold = add('B'); let a, b, aTurn, bTurn, installed = false
  t.configure({ controlHold: async ({ userText, requestIndex }) => {
    const entry = [...gates.values()].find(entry => userText.includes(entry.value.token))
    assert(entry, 'Only the two deliberate local held requests are accepted')
    entry.value.entered = true; entry.value.requests.push(requestIndex); await entry.pending
  } })
  try {
    await t.s.click(t.s.page.locator('.app-navigation-rail').getByRole('button', { name: /^(创作助手|Creative Assistant)$/u, exact: true }), 'return to assistant before runtime reconnection')
    await select(t, identity.sessionId)
    return await t.check('C08-official-runtime-readonly-SSE-reconnect-and-session-turn-calibration', async () => {
      const before = await t.s.snapshot(), initialRequests = await t.s.modelRequestCount()
      a = await createSession(t); await installFault(t, a.id); installed = true
      aTurn = await send(t, a.id, `UX_CONTROL_HOLD ${aHold.token} Keep the original prompt held while its observation reconnects.`)
      await waitFor(() => aHold.entered, 'actual official runtime A reached the local model')
      await waitFor(async () => (await inspectFault(t)).wrapped, 'real directory-scoped official-runtime event body')
      b = await createSession(t); bTurn = await send(t, b.id, `UX_CONTROL_HOLD ${bHold.token} B stays running while only A observation is interrupted.`)
      await waitFor(() => bHold.entered, 'actual official runtime B simultaneously held')
      const opA = operation(t, aTurn), opB = operation(t, bTurn)
      assert.equal(opA.phase, 'running'); assert.equal(opB.phase, 'running'); assert.notEqual(opA.runtimeSessionId, opB.runtimeSessionId); assert.notEqual(opA.runtimeKey, opB.runtimeKey)
      await t.s.app.evaluate((_electron, key) => globalThis[key].cut(), marker)
      const reconnected = await waitFor(async () => {
        const value = await inspectFault(t), after = value.requests.filter(request => request.at >= value.cutAt)
        return value.cuts === 1 && after.some(request => request.method === 'GET' && request.pathname === '/event') && after.some(request => request.method === 'GET' && request.pathname === `/session/${opA.runtimeSessionId}/message`) && value
      }, 'real second event GET and read-only runtime message calibration', 30000)
      await waitFor(async () => (await events(t, a.id)).some(event => event.type === 'tool_summary' && event.tool === 'runtime_connection' && event.state === 'completed'), 'localized restored-observation feedback')
      assert.equal(await composer(t).getAttribute('data-session-id'), b.id, 'Background A reconnect cannot change the selected B chat')
      assert.equal(operation(t, bTurn).phase, 'running')
      assert.equal(operation(t, aTurn).phase, 'running', 'An event EOF cannot complete the original operation')
      const activeGates = (await t.api({ type: 'effectGates', projectId: identity.projectId })).result
      assert(!activeGates.some(gate => [a.id, b.id].includes(gate.value.targetId)), 'A recovered read-channel disconnect cannot create an unknown-effect gate')
      aHold.release(); await waitFor(() => operation(t, aTurn).phase === 'completed', 'the original A prompt completes after its held model returns', 60000)
      assert.equal(operation(t, bTurn).phase, 'running'); assert.equal(bHold.requests.length, 1)
      const aEvents = await events(t, a.id), bEvents = await events(t, b.id)
      assert(aEvents.every(event => event.sessionId === a.id && event.turnId !== bTurn)); assert(bEvents.every(event => event.sessionId === b.id && event.turnId !== aTurn))
      const current = (await t.s.snapshot()).sessions.find(value => value.id === a.id), answer = current.value.messages.find(message => message.role === 'assistant' && message.turnId === aTurn)
      assert(answer?.text); assert.equal(current.value.messages.filter(message => message.id === answer.id).length, 1)
      assert.equal(aEvents.filter(event => event.type === 'assistant_text' && event.messageId === answer.id && event.final).length, 1, 'Final calibration must not duplicate the answer')
      await select(t, a.id); await waitFor(async () => await t.s.page.locator(`.creative-message.assistant[data-message-id="${answer.id}"]`).count() === 1, 'one visible calibrated answer')
      await t.capture('runtime-sse-reconnected-original-turn')
      bHold.release(); await waitFor(() => operation(t, bTurn).phase === 'completed', 'untouched B completes its own original prompt', 60000)
      const fact = await inspectFault(t), promptPosts = fact.requests.filter(request => request.method === 'POST' && request.pathname === `/session/${opA.runtimeSessionId}/message`)
      assert.equal(promptPosts.length, 1); assert.equal(aHold.requests.length, 1); assert.equal(bHold.requests.length, 1)
      assert.equal(await t.s.modelRequestCount(), initialRequests + 2, 'Only the original A and B model requests may exist')
      const final = await t.s.snapshot(); assert.equal(final.tasks.length, before.tasks.length); assert.equal(final.work.length, before.work.length)
      const restoration = await restoreFault(t); installed = false
      const result = { boundary: 'Actual packaged Windows App, production Main/preload/SQLite and actual pinned official OpenCode processes. One directory-scoped loopback /event body EOF/cancel after forwarding original bytes; all subsequent GETs and messages are real runtime HTTP. Local held model only; zero paid model/media/OAuth.', packageIdentity: t.report.packageIdentity, projectId: identity.projectId, sessionA: a.id, sessionB: b.id, turnA: aTurn, turnB: bTurn, originalRuntimeSessionA: opA.runtimeSessionId, originalRuntimeSessionB: opB.runtimeSessionId, http: fact, reconnected, originalPromptPosts: promptPosts.length, modelRequests: { a: aHold.requests, b: bHold.requests }, answerId: answer.id, finalAnswerEvents: aEvents.filter(event => event.messageId === answer.id), sessionSelectionAfterBackgroundReconnect: b.id, restoration, operations: stored(t, identity.projectId).operations.filter(operation => [aTurn, bTurn].includes(operation.id)) }
      fs.writeFileSync(path.join(t.output, 'runtime-sse-production-state.json'), JSON.stringify(result, null, 2)); return result
    })
  } finally {
    aHold.release(); bHold.release(); t.configure({ controlHold: undefined })
    if (installed) await restoreFault(t)
    for (const target of [a, b].filter(Boolean)) {
      const state = await t.api({ type: 'readiness', sessionId: target.id }).catch(() => undefined)
      if (state && ['running', 'stopping'].includes(state.result.run.state)) await t.api({ type: 'control', operationId: randomUUID(), projectId: identity.projectId, sessionId: target.id, scope: 'session', action: 'stop' }).catch(() => undefined)
    }
    await select(t, identity.sessionId).catch(() => undefined); t.save()
  }
}
module.exports = { run }
