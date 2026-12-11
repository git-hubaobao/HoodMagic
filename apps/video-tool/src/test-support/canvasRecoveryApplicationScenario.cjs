'use strict'
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
module.exports = async ({ window, config, emit, capture }) => {
  const ev = (fn, ...args) => window.webContents.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')', true)
  const api = (name, ...args) => ev((name, args) => window.videoTool[name](...args), name, args)
  const wait = async (fn, label) => { const begin = Date.now(); while (Date.now() - begin < 30000) { const value = await fn(); if (value) return value; await new Promise(r => setTimeout(r, 50)) } throw Error('Timed out: ' + label + '\n' + await ev(() => document.body.innerText)) }
  const visible = selector => ev(s => [...document.querySelectorAll(s)].some(e => e.getClientRects().length), selector)
  const ready = selector => wait(() => visible(selector), selector)
  const click = async (selector, text) => {
    const point = await wait(() => ev((selector, text) => { const e = [...document.querySelectorAll(selector)].find(e => e.getClientRects().length && !e.disabled && (!text || e.textContent.trim() === text || e.getAttribute('aria-label') === text)); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } }, selector, text), 'click ' + text)
    for (const type of ['mouseDown', 'mouseUp']) window.webContents.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 })
    await ev(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  }
  const set = (selector, value) => ev((selector, value) => { const e = document.querySelector(selector); if (!e) throw Error('Missing input ' + selector); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, value); e.dispatchEvent(new Event('input', { bubbles: true })) }, selector, value)
  const reload = async () => { await new Promise(resolve => { window.webContents.once('did-finish-load', resolve); window.webContents.reload() }); await ready('.nav-list') }
  await ready('.nav-list')
  const settings = await api('getSettings')
  if (settings.interfaceLanguage !== 'zh') { await api('patchUserPreferences', { operationId: crypto.randomUUID(), clientId: 'joint-canvas-audit', sequence: 1, patch: { interfaceLanguage: 'zh' } }); await reload() }
  assert.deepEqual(await ev(() => [...document.querySelectorAll('.nav-list button')].map(e => e.textContent.trim())), ['工作台','导演台','素材库','模板库'])
  window.setSize(1264, 860)
  const read = () => api('getWorkflowForCanvasItem', itemId)
  const assertNoRecovery = async label => { await ready('.canvas-project-menu'); await new Promise(r => setTimeout(r, 350)); assert.equal(await visible('.canvas-recovery-notice'), false, label); assert.equal(await visible('.canvas-recovery-toolbar-button'), false, label + ' recovery toolbar'); }
  const switches = async () => { for (const label of ['素材库','模板库','导演台']) { await click('.nav-list button', label); await click('.nav-list button', '工作台'); await assertNoRecovery('return from ' + label) } }
  let itemId = config.previous?.itemId, templateId = config.previous?.templateId, nodeId = config.previous?.nodeId
  let expectedText = config.previous?.expectedText
  if (config.phase === 'A') {
    await click('button', '新建任务'); await ready('.new-task-dialog')
    await set('.new-task-dialog input:not([type=radio])', '联合恢复验收画板')
    await click('.workspace-kind-card[data-kind=canvas]'); await click('.new-task-dialog button', '创建')
    await ready('.canvas-project-menu')
    const state = await api('getSessionState'); itemId = state.activeWorkspaceItem.id
    let doc = await read()
    const added = { id: 'joint-prompt', type: 'prompt', position: { x: 80, y: 90 }, data: { label: '真实持久化文本', text: 'initial saved content' } }
    const seed = await api('applyCanvasCommand', { commandId: crypto.randomUUID(), workflowId: doc.id, expectedGraphRevision: doc.revision, operations: [{ type: 'add_nodes', nodes: [added] }] })
    assert.equal(seed.ok, true); doc = await read(); nodeId = doc.nodes.find(n => n.type === 'prompt' && n.data.label === added.data.label).id
    await reload(); await ready('.prompt-mention-editor-surface')
    await ev(id => { const e = document.querySelector('.react-flow__node[data-id="' + id + '"] .prompt-mention-editor-surface'); e.focus(); const range = document.createRange(); range.selectNodeContents(e); const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range) }, nodeId)
    expectedText = '已自动保存的中文内容'
    await window.webContents.insertText(expectedText)
    await click('.canvas-toolbar button', '保存模板')
    await ready('.template-editor-dialog'); await set('.template-editor-dialog input', '联合可靠性真实模板')
    await click('.template-editor-dialog button', '冻结当前画板'); await ready('[data-template-save]')
    const operationId = await ev(() => document.querySelector('[data-template-save]').dataset.templateSave)
    assert.equal((await read()).nodes.find(n => n.id === nodeId).data.text, expectedText, 'real editor flush reaches Main before template snapshot')
    await click('[data-template-save] button', '确认保存模板')
    await wait(async () => (await api('getCanvasTemplateSaveStatus', operationId)).state === 'completed', 'durable template completion')
    await click('[data-template-save] button', '关闭'); await wait(async () => !await visible('.template-transfer-dialog'), 'template closed')
    const context = await api('getCanvasTemplateEditContext', itemId); templateId = context.templateId; assert.ok(templateId)
    const detail = await api('getWorkbenchTemplate', templateId); assert.equal(detail.template.title, '联合可靠性真实模板'); assert.ok(detail.template.preview && detail.canvas?.preview, 'frozen preview present')
    await assertNoRecovery('successful template closure'); await switches(); await capture('saved-template-three-pages')
    // Simulate an IPC response/checkpoint arriving after Main accepted the exact command.
    doc = await read(); const updated = structuredClone(doc.nodes.find(n => n.id === nodeId)); expectedText += '，Main 已接收'; updated.data.text = expectedText
    const envelope = { commandId: crypto.randomUUID(), workflowId: doc.id, expectedGraphRevision: doc.revision, operations: [{ type: 'replace_nodes', nodes: [updated] }] }
    const response = await api('applyCanvasCommand', envelope); assert.equal(response.ok, true)
    const saved = await read()
    await api('checkpointCanvasRecovery', { sessionId: 'joint-late-ack', draftRevision: 1, baseRevision: doc.revision, workflow: saved, pendingCommand: { envelope, target: saved } })
    assert.equal((await api('listCanvasRecovery', doc.id)).some(d => d.sessionId === 'joint-late-ack'), true)
    await click('.nav-list button', '素材库'); await click('.nav-list button', '工作台'); await assertNoRecovery('late acknowledged checkpoint')
    assert.equal((await read()).nodes.find(n => n.id === nodeId).data.text, expectedText)
    // Recreate the same already-acknowledged late checkpoint immediately before process shutdown.
    await api('checkpointCanvasRecovery', { sessionId: 'joint-restart-late', draftRevision: 1, baseRevision: doc.revision, workflow: saved, pendingCommand: { envelope, target: saved } })
    emit('real UI auto-save/template completion, 3 page returns and late Main command checkpoint passed')
  } else {
    await ready('.canvas-project-menu'); await assertNoRecovery('independent process restart')
    let doc = await read(); assert.equal(doc.nodes.find(n => n.id === nodeId).data.text, expectedText)
    assert.equal((await api('getWorkbenchTemplate', templateId)).template.title, '联合可靠性真实模板')
    if (config.phase === 'B') {
      const draft = structuredClone(doc); draft.nodes.find(n => n.id === nodeId).data.text = '旧恢复副本不得替换当前画板'
      await api('checkpointCanvasRecovery', { sessionId: 'joint-real-unsaved', draftRevision: 1, baseRevision: doc.revision, workflow: draft })
      await api('checkpointCanvasRecovery', { sessionId: 'joint-template-unfinished', draftRevision: 1, baseRevision: doc.revision, workflow: doc,
        templateDraft: { operationId: crypto.randomUUID(), metadata: { title: '未完成模板', description: '', tags: [], favorite: false, folderId: null } } })
      await reload(); await assertNoRecovery('unsaved and unfinished template copies')
      assert.deepEqual(await read(), doc, 'opening must not apply or alter recovery content')
      await switches()
      const copies = await api('listCanvasRecovery', doc.id)
      assert.ok(copies.some(copy => copy.sessionId === 'joint-real-unsaved'), 'old draft was not deleted')
      assert.ok(copies.some(copy => copy.sessionId === 'joint-template-unfinished'), 'template draft was not deleted')
      await click('.canvas-project-menu>button'); await ready('.project-command-menu')
      assert.equal(await ev(() => [...document.querySelectorAll('.project-command-menu button')].some(button => /未保存内容|恢复|Unsaved content|Recovery/i.test(button.textContent))), false)
      await click('.canvas-project-menu>button')
      await capture('current-canvas-with-pending-copies')
    }
    await capture('restart-' + config.phase.toLowerCase() + '-saved-canvas')
    emit('independent process restart ' + config.phase + ' retained exact Canvas/template and correct recovery state')
  }
  const summary = (await api('queryGenerationHistory', { timezone: 'UTC', limit: 1 })).summary
  assert.equal(summary.totalAttempts, 0)
  return { itemId, templateId, nodeId, expectedText, phase: config.phase, actualMain: true, paidCalls: 0, currentSavedCanvas: true }
}
