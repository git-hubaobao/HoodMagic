'use strict'

// Reuse the caller's only packaged App. New isolated project/session records and
// long history are created through the public Main API and actual local runtime.
// This file exports helpers only; importing it never starts Electron or a model.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { sendAssistantUxScenario } = require('./creative-assistant-ux-packaged-acceptance.cjs')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const nativeDocumentEditButtonName = /^(打开编辑|Open to edit)(?: · .+ · r\d+)?$/u

async function verifyInternalSummary(t, facts, requests) {
  assert(t?.s?.page && t?.s?.snapshot && t?.api && facts?.identity)
  assert(Array.isArray(requests), 'This regression requires the ordinary V5 production transport, not a fixture-agent binding.')
  const compactions = requests.filter(request => request.requestPurpose === 'compaction')
  assert(compactions.length > 0, 'The same long-history sequence must actually cross the context boundary.')
  assert(compactions.every(request => request.state === 'completed' && request.statusCode === 200))
  const owned = facts.identity, expected = facts.expectedPrimaryInputs ?? facts.actualLocalRuntimeInputs - 1
  assert(Number.isInteger(expected) && expected >= 53 && expected <= 82)
  assert.equal(facts.actualLocalRuntimeInputs, expected + 1, 'Only the separate B input is outside this primary transcript.')
  const session = (await t.s.snapshot()).sessions.find(item => item.id === owned.sessionId)
  assert(session && session.projectId === owned.projectId)
  const completeMessages = [], seenIds = new Set(), messagePages = []
  let beforeId, total, revision
  for (let page = 0; page < 30; page++) {
    const result = (await t.api({ type: 'sessionMessages', sessionId: owned.sessionId, ...(beforeId ? { beforeId } : {}), limit: 100 })).result
    assert(Array.isArray(result.items) && result.items.length <= 100)
    assert(Number.isInteger(result.total) && result.total >= 0 && Number.isInteger(result.revision))
    assert.equal(typeof result.hasMore, 'boolean')
    if (page === 0) {
      total = result.total; revision = result.revision
      assert.equal(total, expected * 2, 'The complete public message count must retain every explicit input and answer.')
      assert.equal(revision, session.revision, 'Session revision changed before paged inspection.')
      assert.equal(session.value.messageCount, total)
      assert.deepEqual(result.items.map(message => message.id), session.value.messages.map(message => message.id), 'Snapshot owns only the same recent public page.')
    } else {
      assert.equal(result.total, total, 'Session total changed during paged inspection.')
      assert.equal(result.revision, revision, 'Session revision changed during paged inspection.')
    }
    for (const message of result.items) {
      assert(typeof message.id === 'string' && message.id.length > 0)
      assert(!seenIds.has(message.id), 'Duplicate public message ID across history pages: ' + message.id)
      assert.notEqual(message.id, beforeId, 'The beforeId cursor must be exclusive.')
      seenIds.add(message.id)
    }
    completeMessages.unshift(...result.items)
    messagePages.push({ ...(beforeId ? { beforeId } : {}), count: result.items.length, total: result.total, revision: result.revision, hasMore: result.hasMore, firstId: result.items[0]?.id, lastId: result.items.at(-1)?.id })
    assert(completeMessages.length <= total, 'Public history exceeded its stable total.')
    if (!result.hasMore) break
    assert(result.items.length > 0, 'A history page with more records must advance its cursor.')
    beforeId = result.items[0].id
    assert(page < 29, 'Explicit message inspection ceiling reached')
  }
  assert.equal(completeMessages.length, total, 'Public history pagination must reach every persisted message.')
  assert.equal(completeMessages.filter(message => message.role === 'user').length, expected)
  assert.equal(completeMessages.filter(message => message.role === 'assistant').length, expected)
  const after = (await t.s.snapshot()).sessions.find(item => item.id === owned.sessionId)
  assert(after && after.projectId === owned.projectId)
  assert.equal(after.revision, revision, 'Session changed after paged inspection.')
  assert.equal(after.value.messageCount, total)
  const events = []; let afterSequence = 0
  for (let page = 0; page < 30; page++) {
    const result = (await t.api({ type: 'conversationEvents', sessionId: owned.sessionId, afterSequence, limit: 200 })).result
    events.push(...result.events)
    if (result.events.length < 200) break
    assert(result.lastSequence > afterSequence); afterSequence = result.lastSequence
    assert(page < 29, 'Explicit event inspection ceiling reached')
  }
  const marker = 'UX_INTERNAL_COMPACTION_SUMMARY'
  assert(completeMessages.every(message => !message.text.includes(marker)))
  assert(events.every(event => !String(event.text ?? '').includes(marker)))
  assert(!(await t.s.page.locator('.creative-messages').innerText()).includes(marker))
  return { identity: owned, normalV5: true, explicitUserInputs: expected, finalAnswers: expected, completePublicMessages: completeMessages.length, sessionRevision: revision, messagePages, uniquePublicMessageIds: seenIds.size, stableHistoryTotalAndRevision: true,
    compactionRequests: compactions.length, publicEventsInspected: events.length, internalFixtureSummaryInMessages: false, internalFixtureSummaryInPublicEvents: false, internalFixtureSummaryInUi: false, metadataBoundary: 'Production filter uses runtime summary/mode/agent metadata. This marker is only a local-model verification fixture, never a product text filter.' }
}

async function run(t, { textTurns = 53 } = {}) {
  assert(t?.s?.page && t?.api && t?.check && t?.report?.identity)
  assert(Number.isInteger(textTurns) && textTurns >= 51 && textTurns <= 80)
  const p = t.s.page, token = randomUUID().slice(0, 8), protectedIdentity = { ...t.report.identity }
  const facts = t.report.readingTargets = { status: 'Unrun', startedAt: new Date().toISOString(), token, protectedIdentity, packageIdentity: t.report.packageIdentity,
    boundary: 'Caller packaged Windows App, production Main/preload/SQLite, actual visible UI, pinned official runtime and local scripted model. New owned public-API records only. No SQLite injection, existing history mutation, paid provider, media generation or OAuth calls.',
    historySetup: 'Public createProject/createSession plus real local-runtime text inputs; no private storage writes.', expectedPrimaryInputs: textTurns + 2 }
  t.save()
  const click = (locator, label) => t.s.click(locator, 'reading/targets: ' + label)
  const showTree = async () => { if (!await p.locator('.creative-tree').isVisible()) await click(p.locator('.creative-tree-toggle'), 'show projects') }
  const select = async (projectId, sessionId) => {
    await showTree()
    const project = p.locator(`.creative-tree [data-project-id="${projectId}"]`)
    await project.waitFor({ state: 'visible', timeout: 20000 }); await click(project, 'select owned project')
    await showTree(); await click(p.locator(`.creative-tree [data-session-id="${sessionId}"]`), 'select exact conversation')
    await waitFor(async () => await p.getByTestId('creative-assistant').getAttribute('data-session-id') === sessionId, 'selected exact owned session')
  }
  const anchor = messageId => p.locator('.creative-messages').evaluate((element, messageId) => {
    const bounds = element.getBoundingClientRect(), rows = [...element.querySelectorAll('.creative-message')], first = rows.find(item => item.getBoundingClientRect().bottom > bounds.top + 1)
    const matches = messageId ? rows.filter(item => item.dataset.messageId === messageId) : [], row = messageId ? matches[0] : first
    return { id: row?.dataset.messageId, offset: row ? row.getBoundingClientRect().top - bounds.top : 0, scrollTop: element.scrollTop, rows: element.querySelectorAll('.creative-message').length,
      matchedRows: matches.length, firstVisibleId: first?.dataset.messageId,
      endDistance: element.scrollHeight - element.scrollTop - element.clientHeight, activeSession: document.querySelector('[data-testid=creative-assistant]')?.dataset.sessionId }
  }, messageId)
  const equalAnchor = (before, after) => { assert(before.id && before.id === after.id); assert(Math.abs(before.offset - after.offset) < 2, JSON.stringify({ before, after })) }
  const messages = () => p.locator('.creative-messages')
  const transportStart = t.dualModel?.requests.length ?? 0
  try {
    await click(p.locator('.app-navigation-rail').getByRole('button', { name: /^(创作助手|Creative Assistant)$/u, exact: true }), 'open assistant')
    const created = (await t.api({ type: 'createProject', operationId: randomUUID(), title: 'UX 独立阅读回归 ' + token, creationMode: 'mixed' })).result
    const second = (await t.api({ type: 'createSession', operationId: randomUUID(), projectId: created.projectId, title: 'UX 阅读 B ' + token })).result
    const owned = { projectId: created.projectId, sessionId: created.sessionId }, forSession = sessionId => ({ ...t, report: { ...t.report, identity: { projectId: created.projectId, sessionId } } })
    facts.identity = owned; facts.secondSessionId = second.sessionId; t.save()
    const documentResult = await sendAssistantUxScenario(forSession(owned.sessionId), 'UX_DOCUMENT reading-target-' + token, { viaUi: false })
    for (let index = 0; index < textTurns; index++) await sendAssistantUxScenario(forSession(owned.sessionId), `UX_TEXT history-${token}-${index}`, { viaUi: false })
    await sendAssistantUxScenario(forSession(second.sessionId), 'UX_TEXT second-reader-' + token, { viaUi: false })
    facts.actualLocalRuntimeInputs = textTurns + 2
    await select(owned.projectId, owned.sessionId)
    await t.check('C09-per-session-reading-pages-anchor-and-background', async () => {
      await waitFor(async () => (await anchor()).rows === 100, 'recent history is bounded to 100 actual persisted messages')
      const load = messages().getByRole('button', { name: /^(加载更早消息|Load earlier messages)$/u, exact: true })
      await load.scrollIntoViewIfNeeded(); const beforePrepend = await anchor(); await click(load, 'load actual earlier Main page')
      await waitFor(async () => (await anchor()).rows > 100, 'older persisted messages rendered')
      // A newly loaded preceding row may become partly visible. Compare the
      // original stable ID, including its asynchronously verified result card.
      await waitFor(async () => await messages().locator('.creative-artifact-card[data-artifact-state="available"]').count() > 0, 'older document card verified by Main')
      await messages().evaluate(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); await new Promise(resolve => requestAnimationFrame(resolve)) })
      const afterPrepend = await anchor(beforePrepend.id)
      facts.pagination = { beforePrepend, afterPrepend }; t.save()
      assert.equal(afterPrepend.matchedRows, 1); assert.equal(afterPrepend.activeSession, beforePrepend.activeSession); assert(afterPrepend.rows > beforePrepend.rows)
      equalAnchor(beforePrepend, afterPrepend)
      await messages().hover(); await p.mouse.wheel(0, 900)
      await messages().evaluate(async element => {
        let previous = element.scrollTop, stable = 0
        for (let frame = 0; frame < 120 && stable < 5; frame++) {
          await new Promise(resolve => requestAnimationFrame(resolve))
          const current = element.scrollTop
          stable = Math.abs(current - previous) < .5 ? stable + 1 : 0
          previous = current
        }
      })
      const savedA = await anchor(); assert(savedA.endDistance > 64)
      await select(owned.projectId, second.sessionId); const initialB = await anchor(); assert(initialB.endDistance < 3, 'New B follows its own end.')
      await select(owned.projectId, owned.sessionId); const returnedA = await anchor(); equalAnchor(savedA, returnedA); assert.equal(returnedA.rows, savedA.rows)
      await select(owned.projectId, second.sessionId); const beforeBackground = await anchor()
      await sendAssistantUxScenario(forSession(owned.sessionId), 'UX_TEXT background-preserves-reader-' + token, { viaUi: false })
      facts.actualLocalRuntimeInputs++
      const afterBackground = await anchor(); assert.equal(afterBackground.activeSession, second.sessionId); equalAnchor(beforeBackground, afterBackground)
      assert.equal(await p.locator('.creative-new-activity').count(), 0, 'A background activity is not a B unread notification.')
      await select(owned.projectId, owned.sessionId); equalAnchor(savedA, await anchor())
      const evidence = await t.capture('reading-targets-per-session-anchor-' + token)
      return { identity: owned, secondSessionId: second.sessionId, beforePrepend, afterPrepend, savedA, returnedA, beforeBackground, afterBackground, loadedRowsRetained: true, newSessionFollowsEnd: true, backgroundSelectionPreserved: true, evidence }
    })
    await t.check('C07-tool-summary-exact-native-target', async () => {
      const snapshot = await t.s.snapshot(), document = snapshot.documents.find(item => item.projectId === owned.projectId && typeof item.value.text === 'string')
      assert(document); assert(documentResult.answer.turnId)
      const events = (await t.api({ type: 'conversationEvents', sessionId: owned.sessionId, limit: 200 })).result.events
      const event = events.find(item => item.type === 'tool_summary' && item.turnId === documentResult.answer.turnId && item.targetRefs?.some(ref => ref.kind === 'document' && ref.id === document.id && ref.revision === document.revision))
      assert(event && event.sessionId === owned.sessionId && event.projectId === owned.projectId)
      const summary = p.locator(`.creative-activity[data-turn-id="${event.turnId}"][data-part-id="${event.partId ?? event.sequence}"]`)
      await summary.scrollIntoViewIfNeeded(); if (!await summary.evaluate(element => element.open)) await click(summary.locator('summary'), 'expand actual tool receipt targets')
      const card = summary.locator(`[data-object-id="${document.id}"]`); await card.waitFor({ state: 'visible' })
      await waitFor(async () => await card.getAttribute('data-artifact-state') === 'available', 'Main verifies exact saved document target')
      await click(card.getByRole('button', { name: nativeDocumentEditButtonName, exact: true }), 'open exact native document')
      const editor = p.locator(`[data-document-id="${document.id}"]`); await editor.waitFor({ state: 'visible' })
      assert((await editor.innerText()).includes(document.value.title))
      assert.equal((await t.s.snapshot()).documents.find(item => item.id === document.id).revision, document.revision)
      const evidence = await t.capture('reading-targets-real-document-open-' + token)
      return { identity: owned, turnId: event.turnId, toolPartId: event.partId, target: event.targetRefs.find(ref => ref.id === document.id), documentRevision: document.revision, exactNativeDocumentOpened: true, projectionBoundary: 'Public structured tool summary and Main-verified native card. Raw-payload filtering is covered separately by projection/Renderer tests.', evidence }
    })
    await t.check('C07-C09-internal-runtime-compaction-not-in-product-transcript', async () => {
      const requests = t.dualModel?.requests.slice(transportStart)
      return verifyInternalSummary(t, facts, requests)
    })
    facts.status = 'Passed'
  } catch (error) { facts.status = 'Failed'; facts.error = String(error.stack ?? error); throw error }
  finally {
    const requests = t.dualModel?.requests.slice(transportStart)
    if (requests) facts.normalTransport = { requests: requests.length, compactionRequests: requests.filter(request => request.requestPurpose === 'compaction').length, allCompleted: requests.every(request => request.state === 'completed'), observedMaximumRequestBytes: Math.max(0, ...requests.map(request => request.requestBytes ?? 0)), records: requests }
    facts.finishedAt = new Date().toISOString(); t.save()
  }
  return facts
}

module.exports = { run, verifyInternalSummary, nativeDocumentEditButtonName }
