'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { verifyInternalSummary, nativeDocumentEditButtonName } = require('./creative-assistant-ux-reading-targets.cjs')

const marker = 'UX_INTERNAL_COMPACTION_SUMMARY'
function fixture({ mutatePage, oldMessageText, eventText = 'Public answer', uiText = 'Visible public conversation', missingUser = false } = {}) {
  const messages = Array.from({ length: 110 }, (_, index) => ({ id: 'message-' + index, role: index % 2 ? 'assistant' : 'user', text: index === 0 && oldMessageText ? oldMessageText : 'Public message ' + index }))
  if (missingUser) messages[0].role = 'assistant'
  const session = { id: 'owned-session', projectId: 'owned-project', revision: 77, value: { messages: messages.slice(-100), messageCount: 110 } }
  const calls = [], events = Array.from({ length: 201 }, (_, index) => ({ sequence: index + 1, text: index === 200 ? eventText : 'Public event' }))
  const t = {
    s: { snapshot: async () => ({ sessions: [session] }), page: { locator: selector => { assert.equal(selector, '.creative-messages'); return { innerText: async () => uiText } } } },
    api: async request => {
      calls.push(request)
      assert.equal(request.sessionId, session.id)
      if (request.type === 'sessionMessages') {
        assert.equal(request.limit, 100)
        const end = request.beforeId ? messages.findIndex(message => message.id === request.beforeId) : messages.length
        assert(end >= 0)
        const start = Math.max(0, end - request.limit)
        const result = { items: messages.slice(start, end), revision: 77, total: messages.length, hasMore: start > 0 }
        if (mutatePage) mutatePage(result, request)
        return { result }
      }
      assert.equal(request.type, 'conversationEvents', 'Verifier must only use public read requests.')
      assert.equal(request.limit, 200)
      const page = events.filter(event => event.sequence > request.afterSequence).slice(0, request.limit)
      return { result: { events: page, lastSequence: page.at(-1)?.sequence ?? request.afterSequence } }
    },
  }
  const facts = { identity: { projectId: session.projectId, sessionId: session.id }, actualLocalRuntimeInputs: 56 }
  const requests = [{ requestPurpose: 'compaction', state: 'completed', statusCode: 200 }, { requestPurpose: 'model', state: 'completed', statusCode: 200 }]
  return { t, facts, requests, calls }
}

test('reads all 110 public messages in exclusive beforeId pages while snapshot retains 100, preserving 55 inputs and answers', async () => {
  const f = fixture(), result = await verifyInternalSummary(f.t, f.facts, f.requests)
  assert.equal(result.explicitUserInputs, 55)
  assert.equal(result.finalAnswers, 55)
  assert.equal(result.completePublicMessages, 110)
  assert.equal(result.uniquePublicMessageIds, 110)
  assert.equal(result.sessionRevision, 77)
  assert.equal(result.stableHistoryTotalAndRevision, true)
  assert.equal(result.publicEventsInspected, 201)
  assert.deepEqual(f.calls.filter(call => call.type === 'sessionMessages'), [
    { type: 'sessionMessages', sessionId: 'owned-session', limit: 100 },
    { type: 'sessionMessages', sessionId: 'owned-session', beforeId: 'message-10', limit: 100 },
  ])
  assert.deepEqual(result.messagePages.map(page => page.count), [100, 10])
})

test('rejects duplicate messages across otherwise complete history pages', async () => {
  const f = fixture({ mutatePage: (result, request) => { if (request.beforeId) result.items[0] = { ...result.items[0], id: 'message-109' } } })
  await assert.rejects(verifyInternalSummary(f.t, f.facts, f.requests), /Duplicate public message ID/u)
})

for (const field of ['revision', 'total']) test('rejects ' + field + ' changing during public pagination', async () => {
  const f = fixture({ mutatePage: (result, request) => { if (request.beforeId) result[field]++ } })
  await assert.rejects(verifyInternalSummary(f.t, f.facts, f.requests), /changed during paged inspection/u)
})

test('rejects an early end instead of treating a bounded recent page as complete history', async () => {
  const f = fixture({ mutatePage: result => { result.hasMore = false } })
  await assert.rejects(verifyInternalSummary(f.t, f.facts, f.requests), /pagination must reach every persisted message/u)
})

test('rejects loss of an older user message outside the recent snapshot', async () => {
  const f = fixture({ missingUser: true })
  await assert.rejects(verifyInternalSummary(f.t, f.facts, f.requests), /54 !== 55/u)
})

test('rejects an internal summary marker in older public messages outside the recent 100', async () => {
  const f = fixture({ oldMessageText: marker })
  await assert.rejects(verifyInternalSummary(f.t, f.facts, f.requests))
})

test('retains the independent public event and visible UI marker assertions', async () => {
  for (const options of [{ eventText: marker }, { uiText: marker }]) {
    const f = fixture(options)
    await assert.rejects(verifyInternalSummary(f.t, f.facts, f.requests))
  }
})

test('requires an actual completed compaction request even when all public messages are clean', async () => {
  const f = fixture()
  await assert.rejects(verifyInternalSummary(f.t, f.facts, []), /must actually cross the context boundary/u)
  await assert.rejects(verifyInternalSummary(f.t, f.facts, [{ requestPurpose: 'compaction', state: 'failed', statusCode: 500 }]))
})

test('recognizes the original and compact native document edit labels without matching other actions', () => {
  for (const label of ['打开编辑', 'Open to edit', '打开编辑 · 20 秒产品脚本 · r1', 'Open to edit · Saved document · r12']) assert(nativeDocumentEditButtonName.test(label), label)
  for (const label of ['打开查看 · 20 秒产品脚本 · r1', 'Open to view · Saved document · r1', 'Open to edit copy', 'Open to edit · Saved document', 'Open to edit · Saved document · runknown', 'Other Open to edit']) assert(!nativeDocumentEditButtonName.test(label), label)
})
