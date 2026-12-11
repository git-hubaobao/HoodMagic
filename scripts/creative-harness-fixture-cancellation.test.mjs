/** Actual loopback HTTP only; this suite never launches HoodMagic or a runtime. */
import assert from 'node:assert/strict'
import http from 'node:http'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { startCreativeHarnessFixture } from './creative-harness-fixture.mjs'
import { creativeScenarioReplies } from './creative-harness-e2e-scenario.mjs'

const require = createRequire(import.meta.url)
const { createScopedModelRouter, createScopedGate } = require('./creative-assistant-ux-scoped-media.cjs')
const tool = { type: 'function', function: { name: 'fixture_capture', parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] } } }
const marker = 'WORKER_HTTP_CANCELLATION'
const payload = (messages = []) => ({ model: 'fixture-agent', messages: [{ role: 'user', content: 'Work item ' + marker }, ...messages], tools: [tool] })
const replied = (call, result = { ok: true }) => payload([{ role: 'assistant', tool_calls: [call] }, { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ operationId: 'actual-test-receipt', phase: 'completed', result }) }])
async function until(predicate) {
  const deadline = Date.now() + 4000
  while (!predicate()) { assert(Date.now() < deadline, 'The local HTTP test did not reach its expected event.'); await delay(5) }
}
const post = async (fixture, body = payload()) => {
  const response = await fetch(fixture.origin + '/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: response.status, value: await response.json() }
}
function cancellablePost(fixture) {
  const request = http.request(fixture.origin + '/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' } })
  request.on('error', () => {})
  request.end(JSON.stringify(payload()))
  return request
}
function router(createIterator, options = {}) {
  return createScopedModelRouter({ markers: { worker: marker }, gates: { worker: options.gate ?? createScopedGate('worker') }, createIterator,
    readReplies: creativeScenarioReplies, fallback: () => { throw new Error('Unexpected fixture input') }, ...options })
}

test('a client cancelled after its complete POST leaves the scope gate without advancing its worker', { timeout: 10000 }, async () => {
  const gate = createScopedGate('worker'); let advances = 0, receipts = 0
  const selectCalls = router(function* () {
    advances++
    const replies = yield [{ name: 'fixture_capture', args: { value: 'retained delivery' } }]
    assert.equal(replies[0].result.ok, true); receipts++
  }, { gate })
  const fixture = await startCreativeHarnessFixture({ delayMs: 1, scenario: { selectCalls } })
  let request
  try {
    request = cancellablePost(fixture)
    await until(() => gate.entered === 1)
    request.destroy()
    await until(() => fixture.evidence[0].state === 'aborted')
    assert.deepEqual(gate.cancelledRequests, [1]); assert.equal(advances, 0)
    assert.equal(fixture.evidence[0].clientAbort.source, 'response_closed')
    assert.equal(fixture.evidence[0].clientAbort.requestComplete, true)
    assert.equal(fixture.evidence[0].clientAbort.requestAborted, false)
    assert.equal(fixture.evidence[0].clientAbort.responseDestroyed, true)
    const live = post(fixture)
    await until(() => gate.entered === 2); gate.release()
    const answer = await live
    assert.equal(answer.status, 200)
    const call = answer.value.choices[0].message.tool_calls[0]
    assert.match(call.id, /^call_fixture_2_/u); assert.equal(advances, 1)
    assert.equal((await post(fixture, replied(call))).status, 200); assert.equal(receipts, 1)
    assert.deepEqual(fixture.evidence[0].emittedCallIds, []); assert.equal(fixture.diagnostics.firstError, null)
    assert.equal((await fetch(fixture.origin + '/health').then(response => response.json())).active, 0)
  } finally { request?.destroy(); gate.release(); await fixture.close() }
})

test('overlapping live HTTP requests of one kind share the exact pending call until its real receipt arrives', { timeout: 10000 }, async () => {
  let release, starts = 0, deliveries = 0
  const pending = new Promise(resolve => { release = resolve }), gate = createScopedGate('worker'); gate.release()
  const selectCalls = router(async function* () {
    starts++; await pending
    const replies = yield [{ name: 'fixture_capture', args: { value: 'one native edit' } }]
    assert.equal(replies[0].result.ok, true); deliveries++
  }, { gate })
  const fixture = await startCreativeHarnessFixture({ delayMs: 1, scenario: { selectCalls } })
  try {
    const first = post(fixture), second = post(fixture)
    await until(() => fixture.evidence.length === 2 && starts === 1); release()
    const responses = await Promise.all([first, second])
    assert(responses.every(response => response.status === 200))
    const calls = responses.map(response => response.value.choices[0].message.tool_calls[0])
    assert.deepEqual(calls[0], calls[1]); assert.equal(starts, 1); assert.equal(deliveries, 0)
    const final = await post(fixture, replied(calls[0]))
    assert.equal(final.status, 200); assert.equal(final.value.choices[0].message.tool_calls, undefined); assert.equal(deliveries, 1)
    assert.equal(fixture.diagnostics.firstError, null)
  } finally { release(); await fixture.close() }
})

test('cancellation during an already-started async step retains its yielded call for the next live request', { timeout: 10000 }, async () => {
  let release, starts = 0, deliveries = 0
  const pending = new Promise(resolve => { release = resolve }), gate = createScopedGate('worker'); gate.release()
  const selectCalls = router(async function* () {
    starts++; await pending
    const replies = yield [{ name: 'fixture_capture', args: { value: 'delivery after continued HTTP' } }]
    assert.equal(replies[0].result.ok, true); deliveries++
  }, { gate })
  const fixture = await startCreativeHarnessFixture({ delayMs: 1, scenario: { selectCalls } })
  let request
  try {
    request = cancellablePost(fixture); await until(() => starts === 1); request.destroy()
    await until(() => fixture.evidence[0].state === 'aborted')
    const live = post(fixture); await until(() => fixture.evidence.length === 2); release()
    const answer = await live; assert.equal(answer.status, 200)
    const call = answer.value.choices[0].message.tool_calls[0]
    assert.match(call.id, /^call_fixture_1_/u); assert.deepEqual(fixture.evidence[0].emittedCallIds, [])
    assert.equal((await post(fixture, replied(call))).status, 200); assert.equal(starts, 1); assert.equal(deliveries, 1)
  } finally { request?.destroy(); release(); await fixture.close() }
})

test('a rejected native receipt remains a fixture failure after its generator throws', { timeout: 10000 }, async () => {
  const gate = createScopedGate('worker'); gate.release()
  const selectCalls = router(function* () {
    const replies = yield [{ name: 'fixture_capture', args: { value: 'must be accepted' } }]
    assert.equal(replies[0].result.ok, true, 'The actual native receipt rejected the edit.')
  }, { gate })
  const fixture = await startCreativeHarnessFixture({ delayMs: 1, scenario: { selectCalls } })
  try {
    const first = await post(fixture), call = first.value.choices[0].message.tool_calls[0]
    for (let index = 0; index < 2; index++) {
      const failed = await post(fixture, replied(call, { ok: false }))
      assert.equal(failed.status, 400); assert.match(failed.value.error, /actual native receipt rejected/u)
    }
    assert.deepEqual(fixture.evidence.map(request => request.state), ['completed', 'failed', 'failed'])
  } finally { await fixture.close() }
})
