'use strict'

// The caller owns the only packaged App. This module never launches Electron.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { sendAssistantUxScenario } = require('./creative-assistant-ux-packaged-acceptance.cjs')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { readWindowGeometry } = require('./creative-assistant-ux-window-geometry.cjs')

const CHECK_ID = 'G04-G05-C07-final-package-conversation-roles-and-turn-ownership'
const closeName = /^(关闭|Close)$/u
async function run(t, { modelId = 'fixture-agent' } = {}) {
  assert(t?.s?.page && t?.api && t?.report?.identity && t?.report?.packageIdentity)
  const p = t.s.page, token = randomUUID().slice(0, 8), protectedIdentity = { ...t.report.identity }
  const original = await p.evaluate(() => ({ theme: document.documentElement.dataset.theme, language: document.documentElement.lang.startsWith('en') ? 'en' : 'zh' }))
  const windowState = await t.s.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')); return { bounds: w.getBounds(), zoom: w.webContents.getZoomFactor() } })
  const facts = t.report.conversationRoles = { status: 'Unrun', token, startedAt: new Date().toISOString(), packageIdentity: t.report.packageIdentity, protectedIdentity, modelId, measurements: [],
    boundary: 'Caller packaged Windows App and current ASAR, production Main/preload/SQLite and official runtime, local scripted model. New public-API owned project only. Real preferences/window geometry and native pointer actions. No paid provider, media generation, OAuth or private storage mutation.',
    rendererStreamEvidence: 'frontend-roles-final-focused.log and assistant-conversation-role-geometry Renderer evidence cover partial-body-to-durable-body ownership. This package check observes completed real runtime turns and does not claim a partial-frame observation.' }
  const click = (locator, label) => t.s.click(locator, 'conversation roles: ' + label)
  const settle = () => p.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))) })
  const setWindow = async (width, height, zoom) => { await t.s.setSize(width, height); await t.s.app.evaluate(({ BrowserWindow }, zoom) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(zoom), zoom); await settle(); return readWindowGeometry(t, { width, height, zoom }) }
  const preferences = async (theme, language) => {
    await click(p.locator('.app-settings-button'), 'open ordinary settings')
    const modal = p.locator('.settings-modal'); await modal.waitFor({ state: 'visible' })
    assert.equal(await modal.locator('.settings-nav [aria-pressed="true"]').getAttribute('data-settings-section'), 'general')
    await click(modal.getByRole('button', { name: /^(选择界面主题|Select appearance theme)$/u, exact: true }), 'choose theme')
    await click(p.getByRole('option').filter({ hasText: theme === 'dark' ? /^(深色|Dark)$/u : /^(浅色|Light)$/u }), 'actual theme preference')
    await p.keyboard.press('Escape')
    await click(modal.getByRole('button', { name: /^(选择界面语言|Select interface language)$/u, exact: true }), 'choose language')
    await click(p.getByRole('option', { name: language === 'zh' ? '中文' : 'English', exact: true }), 'actual language preference')
    await p.keyboard.press('Escape')
    await waitFor(() => p.evaluate(({ theme, language }) => document.documentElement.dataset.theme === theme && document.documentElement.lang.startsWith(language), { theme, language }), 'role preferences rendered')
    await click(modal.getByRole('button', { name: closeName, exact: true }).first(), 'close settings'); await modal.waitFor({ state: 'hidden' }); await settle()
  }
  const select = async identity => {
    if (!await p.locator('.creative-tree').isVisible()) await click(p.locator('.creative-tree-toggle'), 'open projects')
    const search = p.locator('.creative-tree input[aria-label]').first(); if (await search.inputValue()) await search.fill('')
    await click(p.locator(`.creative-tree [data-project-id="${identity.projectId}"]`), 'select owned project')
    if (!await p.locator('.creative-tree').isVisible()) await click(p.locator('.creative-tree-toggle'), 'open sessions')
    await click(p.locator(`.creative-tree [data-session-id="${identity.sessionId}"]`), 'select owned session')
    await waitFor(async () => await p.getByTestId('creative-assistant').getAttribute('data-session-id') === identity.sessionId, 'owned role conversation selected'); await settle()
  }
  try {
    await t.check(CHECK_ID, async () => {
      await setWindow(1280, 920, 1)
      const context = p.locator('.creative-context'); if (await context.count()) await click(context.getByRole('button', { name: closeName, exact: true }).first(), 'close context')
      await click(p.locator('.app-navigation-rail').getByRole('button', { name: /^(创作助手|Creative Assistant)$/u, exact: true }), 'open assistant')
      const created = (await t.api({ type: 'createProject', operationId: randomUUID(), title: 'UX 对话角色 ' + token, creationMode: 'mixed' })).result
      const identity = facts.identity = { projectId: created.projectId, sessionId: created.sessionId }, snapshot = await t.s.snapshot(), project = snapshot.projects.find(item => item.id === identity.projectId)
      assert(project)
      await t.api({ type: 'updateProject', operationId: randomUUID(), projectId: project.id, expectedRevision: project.revision, modelId })
      const owned = { ...t, report: { ...t.report, identity } }
      const documentTurn = await sendAssistantUxScenario(owned, 'UX_DOCUMENT Save a readable role-layout script ' + token, { viaUi: false })
      const document = documentTurn.state.documents.find(item => item.projectId === identity.projectId && typeof item.value.text === 'string'); assert(document)
      const shortTurn = await sendAssistantUxScenario(owned, 'UX_TEXT 好', { viaUi: false })
      const reference = (await t.api({ type: 'inputReferences', projectId: identity.projectId })).result.find(ref => ref.kind === 'object' && ref.objectKind === 'document' && ref.id === document.id && ref.revision === document.revision)
      assert(reference, 'Main lists the exact document as a real versioned input reference.')
      const operationId = randomUUID(), text = 'UX_TEXT 保留完整长需求和项目引用。\n' + 'UnbrokenCreativeDirection0123456789'.repeat(30)
      await t.api({ type: 'send', operationId, sessionId: identity.sessionId, text, context: [reference] })
      const longTurn = await waitFor(async () => {
        const state = await t.s.snapshot(), session = state.sessions.find(item => item.id === identity.sessionId), readiness = (await t.api({ type: 'readiness', sessionId: identity.sessionId })).result
        if (['interrupted', 'reconciliation_required', 'failed_before_submit'].includes(readiness.run.state)) throw Error('Role long input requires review: ' + JSON.stringify(readiness))
        const answer = session.value.messages.find(message => message.turnId === operationId && message.role === 'assistant')
        return answer && ['completed', 'idle'].includes(readiness.run.state) ? { state, answer } : false
      }, 'actual referenced long turn completed', 120000)
      facts.actualLocalRuntimeInputs = 3
      const session = longTurn.state.sessions.find(item => item.id === identity.sessionId)
      const shortUser = session.value.messages.find(message => message.turnId === shortTurn.answer.turnId && message.role === 'user'), longUser = session.value.messages.find(message => message.turnId === operationId && message.role === 'user')
      assert(shortUser && longUser && longUser.refs.some(ref => ref.id === document.id && ref.revision === document.revision))
      const event = (await t.api({ type: 'conversationEvents', sessionId: identity.sessionId, limit: 200 })).result.events.find(event => event.type === 'tool_summary' && event.turnId === documentTurn.answer.turnId && event.targetRefs?.some(ref => ref.kind === 'document' && ref.id === document.id && ref.revision === document.revision))
      assert(event)
      const exactTarget = { kind: 'document', id: document.id, revision: document.revision }
      assert(documentTurn.answer.refs.some(ref => ref.kind === exactTarget.kind && ref.id === exactTarget.id && ref.revision === exactTarget.revision), 'Final Main message carries the same exact tool target tuple')
      facts.turns = { document: documentTurn.answer.turnId, short: shortTurn.answer.turnId, long: operationId }; facts.messageIds = { shortUser: shortUser.id, longUser: longUser.id, documentAnswer: documentTurn.answer.id }; facts.document = { id: document.id, revision: document.revision }; t.save()
      await select(identity)
      const summary = p.locator(`.creative-activity[data-turn-id="${event.turnId}"][data-part-id="${event.partId ?? event.sequence}"]`)
      await summary.waitFor({ state: 'visible' }); if (!await summary.evaluate(element => element.open)) await click(summary.locator('summary'), 'expand exact document tool')
      const exactLocator = summary.locator(`.creative-artifact-locator[data-object-kind="${exactTarget.kind}"][data-object-id="${document.id}"][data-object-revision="${document.revision}"]`)
      await waitFor(async () => await exactLocator.getAttribute('data-artifact-state') === 'available', 'actual compact tool document available')
      for (const theme of ['dark', 'light']) for (const language of ['zh', 'en']) {
        await setWindow(1280, 920, 1); await preferences(theme, language)
        for (const [width, height, zoom] of [[1280, 920, 1], [1024, 850, 1.25], [800, 850, 1], [800, 850, 1.25]]) {
          const windowGeometry = await setWindow(width, height, zoom)
          const measurement = await p.evaluate(({ shortId, longId, answerId, turnId, partId, documentId, documentKind, documentRevision }) => {
            const byId = id => document.querySelector(`[data-message-id="${id}"]`), scroller = document.querySelector('.creative-messages'), bounds = scroller.getBoundingClientRect(), style = getComputedStyle(scroller), left = bounds.left + scroller.clientLeft + parseFloat(style.paddingLeft), right = bounds.left + scroller.clientLeft + scroller.clientWidth - parseFloat(style.paddingRight)
            const short = byId(shortId), long = byId(longId), answer = byId(answerId), bubble = short.querySelector('.creative-user-text'), longText = long.querySelector('.creative-user-text'), summary = document.querySelector(`.creative-activity[data-turn-id="${turnId}"][data-part-id="${partId}"]`)
            const box = element => { const rect = element.getBoundingClientRect(); return { left: rect.left, right: rect.right, width: rect.width } }
            const probe = document.body.appendChild(document.createElement('span')); probe.style.background = 'var(--surface-control)'; const neutral = getComputedStyle(probe).backgroundColor; probe.remove()
            const target = `[data-object-kind="${documentKind}"][data-object-id="${documentId}"][data-object-revision="${documentRevision}"]`
            return { column: { left, right, width: right - left }, short: box(short), long: box(long), assistant: box(answer), bubbleSurface: getComputedStyle(bubble).backgroundColor, neutralSurface: neutral, assistantSurface: getComputedStyle(answer).backgroundColor, longTextWraps: longText.scrollWidth <= longText.clientWidth + 1, noRoleLabels: !document.querySelector('.creative-message>small'), toolOwner: summary.closest('.creative-message')?.dataset.messageId, toolHasExactLocator: !!summary.querySelector('.creative-artifact-locator' + target), toolFullCardCount: summary.querySelectorAll('.creative-artifact-card' + target).length, resultFullCardCount: answer.querySelectorAll('.creative-artifact-card' + target).length, inputReferenceOwned: !!long.querySelector(':scope>.creative-artifact-card' + target), resultOwned: !!answer.querySelector(':scope>.creative-artifact-card' + target), noConversationOverflow: scroller.scrollWidth <= scroller.clientWidth + 1, noWindowOverflow: document.documentElement.scrollWidth <= innerWidth + 1 }
          }, { shortId: shortUser.id, longId: longUser.id, answerId: documentTurn.answer.id, turnId: event.turnId, partId: String(event.partId ?? event.sequence), documentId: document.id, documentKind: exactTarget.kind, documentRevision: exactTarget.revision })
          assert(Math.abs(measurement.short.right - measurement.column.right) < 2); assert(measurement.short.width < measurement.column.width * .55)
          assert(measurement.long.width <= measurement.column.width * .8 + 1); assert(Math.abs(measurement.assistant.left - measurement.column.left) < 2); assert(Math.abs(measurement.assistant.width - measurement.column.width) < 2)
          assert.equal(measurement.bubbleSurface, measurement.neutralSurface); assert.equal(measurement.assistantSurface, 'rgba(0, 0, 0, 0)'); assert.equal(measurement.toolOwner, documentTurn.answer.id)
          assert.equal(measurement.toolFullCardCount, 0, 'Expanded receipt must not repeat the same exact final card')
          assert.equal(measurement.resultFullCardCount, 1, 'The owning answer must retain exactly one full exact result card')
          for (const key of ['longTextWraps', 'noRoleLabels', 'toolHasExactLocator', 'inputReferenceOwned', 'resultOwned', 'noConversationOverflow', 'noWindowOverflow']) assert(measurement[key], key)
          await p.locator(`[data-message-id="${documentTurn.answer.id}"]`).scrollIntoViewIfNeeded(); await settle()
          const evidence = await t.capture(`conversation-roles-${token}-${theme}-${language}-${width}-${Math.round(zoom * 100)}`)
          facts.measurements.push({ theme, language, width, height, zoom, windowGeometry, ...measurement, evidence }); t.save()
        }
      }
      await setWindow(1280, 920, 1)
      await t.check('C07-tool-summary-exact-native-target', async () => {
        const before = (await t.s.snapshot()).documents.find(value => value.id === exactTarget.id)
        assert.equal(before?.revision, exactTarget.revision)
        await click(exactLocator.getByRole('button', { name: /^(打开编辑|Open to edit) · /u }), 'open exact turn document from compact tool target')
        await p.locator(`[data-document-id="${document.id}"]`).waitFor({ state: 'visible' })
        const after = (await t.s.snapshot()).documents.find(value => value.id === exactTarget.id)
        assert.equal(after?.revision, before.revision, 'Opening an exact native target must not mutate its Main revision')
        facts.exactNativeDocumentOpened = true; facts.nativeOpenEvidence = await t.capture('conversation-roles-exact-document-' + token)
        return { target: exactTarget, projectId: identity.projectId, sessionId: identity.sessionId, turnId: event.turnId, beforeRevision: before.revision, afterRevision: after.revision, evidence: facts.nativeOpenEvidence, boundary: 'Real native action from the exact expanded tool locator into its original project document; production Main revision remains unchanged. This is not the long-history reading scenario.' }
      })
      assert.deepEqual(t.report.identity, protectedIdentity)
      facts.status = 'Passed'
      return facts
    })
  } catch (error) { facts.status = 'Failed'; facts.error = String(error.stack ?? error); throw error }
  finally {
    const context = p.locator('.creative-context'); if (await context.count()) await click(context.getByRole('button', { name: closeName, exact: true }).first(), 'close document context').catch(() => {})
    await setWindow(1280, 920, 1); await preferences(original.theme || 'dark', original.language).catch(error => { facts.restorePreferencesError = String(error) })
    await setWindow(windowState.bounds.width, windowState.bounds.height, windowState.zoom)
    facts.finishedAt = new Date().toISOString(); t.save()
  }
  return facts
}

module.exports = { run, CHECK_ID }
