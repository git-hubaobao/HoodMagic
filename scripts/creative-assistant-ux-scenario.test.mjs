import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { createAssistantUxScenario, isAssistantUxCompactionRequest } from './creative-assistant-ux-scenario.mjs'
import { startCreativeHarnessFixture } from './creative-harness-fixture.mjs'

test('text discussion emits no tools; saving is a separate explicit next input', async () => {
  const scenario = createAssistantUxScenario()
  const calls = []
  const call = (name, args) => { const result = { id: 'tool-' + calls.length, function: { name, arguments: JSON.stringify(args) } }; calls.push(result); return result }
  assert.deepEqual(await scenario.selectCalls({ body: { input: [] }, userText: 'UX_TEXT write a script', call }), [])
  assert.equal(calls.length, 0)
  const tools = [{ type: 'function', name: 'project_document' }]
  const save = await scenario.selectCalls({ body: { input: [], tools }, userText: 'UX_DOCUMENT save that script', call })
  assert.equal(save.length, 1)
  assert.equal(save[0].function.name, 'project_document')
  assert.equal(calls.length, 1)
  const body = { tools, input: [{ type: 'function_call_output', call_id: save[0].id, output: JSON.stringify({ operationId: 'original', phase: 'completed', result: { id: 'document-real', revision: 1 } }) }] }
  assert.deepEqual(await scenario.selectCalls({ body, userText: 'UX_DOCUMENT save that script', call }), [])
  assert.deepEqual(await scenario.selectCalls({ body, userText: 'UX_DOCUMENT save that script', call }), [])
  assert.equal(calls.length, 1, 'replayed model request cannot produce a replacement write')
})

test('Main rejection is terminal; original receipt identity cannot trigger automatic resubmission', async () => {
  const scenario = createAssistantUxScenario()
  let count = 0
  const call = (name, args) => ({ id: 'call-' + ++count, function: { name, arguments: JSON.stringify(args) } })
  const context = { userText: 'UX_DOCUMENT loss', call, body: { messages: [], tools: [{ type: 'function', name: 'project_document' }] } }
  const first = await scenario.selectCalls(context)
  context.body.messages.push({ role: 'tool', tool_call_id: first[0].id, content: JSON.stringify({ operationId: 'uncertain-original', phase: 'outcome_unknown', error: { code: 'receipt_lost' } }) })
  await assert.rejects(scenario.selectCalls(context), /tool_rejected:project_document/)
  await assert.rejects(scenario.selectCalls(context), /tool_rejected:project_document/)
  assert.equal(count, 1)
})

test('official compaction receives a summary without consuming the native-write scenario or treating title generation as compaction', async () => {
  const scenario = createAssistantUxScenario()
  const body = { messages: [{ role: 'system', content: 'You are a context summarization agent.' }, { role: 'user', content: 'UX_DOCUMENT retained request' }], tools: [] }
  assert.equal(isAssistantUxCompactionRequest(body), true)
  assert.deepEqual(await scenario.selectCalls({ body, userText: 'UX_DOCUMENT retained request', call: () => { throw Error('Compaction cannot invoke a native write') } }), [])
  assert.deepEqual(scenario.snapshot(), [])
  assert.match(scenario.finalText({ body, context: 'UX_DOCUMENT retained request' }), /Conversation summary/u)
  assert.match(scenario.finalText({ body, context: 'UX_DOCUMENT retained request' }), /UX_INTERNAL_COMPACTION_SUMMARY/u)
  assert.equal(isAssistantUxCompactionRequest({ messages: [{ role: 'system', content: 'Generate a session title.' }], tools: [] }), false)
  assert.equal(isAssistantUxCompactionRequest({ ...body, tools: [{ type: 'function', name: 'project_document' }] }), false)
})

for (const protocol of ['responses', 'chat/completions']) test('real loopback fixture returns readable pure text over ' + protocol, async () => {
  await mkdir(path.resolve('tmp/creative-assistant-ux'), { recursive: true })
  const temporary = await mkdtemp(path.resolve('tmp/creative-assistant-ux/scenario-'))
  const fixture = await startCreativeHarnessFixture({ outputDirectory: temporary, delayMs: 0, scenario: createAssistantUxScenario() })
  try {
    const body = { model: 'local-model', ...(protocol === 'responses' ? { input: [{ role: 'user', content: 'UX_TEXT' }] } : { messages: [{ role: 'user', content: 'UX_TEXT' }] }), tools: [] }
    const response = await fetch(`${fixture.origin}/v1/${protocol}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    assert.equal(response.status, 200)
    const result = await response.json()
    const text = protocol === 'responses' ? result.output.filter(item => item.type === 'message').flatMap(item => item.content).map(part => part.text).join('') : result.choices[0].message.content
    assert.match(text, /20 秒产品脚本/u)
    assert.match(text, /可以继续细化/u)
    assert.equal(fixture.evidence[0].emittedToolNames.length, 0)
  } finally { await fixture.close() }
})
