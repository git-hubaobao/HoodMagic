'use strict'

// Load this module from the persistent Playwright Electron REPL. Every launch
// uses the actual unpacked EXE and a fresh, owned tmp profile. Existing native
// QA supplies explicit loopback MCP grants and deny-by-default media fixtures.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const native = require('./creative-native-tools-package-qa.cjs')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const root = path.resolve(__dirname, '..')
const evidence = path.join(root, 'output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/validation')
const rx = (zh, en) => new RegExp(`^(${zh}|${en})$`, 'u')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const requestBox = t => t.s.page.getByRole('textbox', { name: rx('创作需求', 'Creative request'), exact: true })
const ready = async t => (await t.api({ type: 'readiness', sessionId: t.r2.sessionId })).result
const nextFrame = p => p.evaluate(async () => { await document.fonts.ready; await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))) })

async function create(electronLauncher, options = {}) {
  const output = path.resolve(options.output ?? path.join(evidence, 'actual-package-' + Date.now()))
  assert(output.startsWith(evidence + path.sep))
  assert(!fs.existsSync(path.join(output, 'report.json')), 'Preserve an earlier attempt; use a new output directory.')
  const t = await native.create(electronLauncher, { ...options, output })
  t.r2 = { unrun: [
    { id: 'V01-physical-Windows-IME', status: 'Unrun', reason: 'Synthetic composition/229 coverage does not constitute operating a physical Windows IME.' },
    { id: 'V08-real-autonomous-model', status: 'Unrun', reason: 'The explicitly authorized loopback model is scripted. No authorized real inference model has been established.' },
    { id: 'V09-real-media-supplier', status: 'Unrun', reason: 'Only local fixture media and deny-by-default synthetic transport are authorized.' },
  ] }
  t.report.r2 = t.r2
  t.report.boundary = 'Actual packaged HoodMagic.exe, production Electron Main/preload/SQLite and official managed OpenCode 1.19.5. Model choices and media provider transport are local deterministic fixtures, not autonomous real-model or supplier proof. Credentials stay in memory and the owned isolated profile; screenshots follow credential dismissal. No upload, OAuth, paid call or user daily process termination.'
  t.save(); return t
}

async function assertInboundReviewIdentity(t, row) {
  assert.equal(await row.count(), 1)
  const identity = await row.evaluate(node => ({ id: node.getAttribute('data-approval-id'), turnId: node.getAttribute('data-turn-id'), sessionId: node.getAttribute('data-session-id'), owner: node.closest('[data-review-id]')?.getAttribute('data-turn-id') }))
  assert(identity.id && identity.sessionId)
  assert.equal(identity.sessionId, t.mcp.binding.sessionId)
  assert.equal(identity.owner, identity.turnId || `unlocated:${identity.id}`, 'Do not fabricate a user turn for an inbound MCP invocation.')
  assert.equal(await t.s.page.locator(`[data-approval-id="${identity.id}"]`).count(), 1)
  const original = (await t.client.callTool({ name: 'mcp_operation_read', arguments: { operationToken: 'package-create-native-chat-01' } })).structuredContent
  assert(original.operationId)
  const expectedId = 'tool-approval-' + require('node:crypto').createHash('sha256').update(JSON.stringify([t.identity.projectId, t.mcp.binding.sessionId, original.operationId])).digest('hex')
  assert.equal(identity.id, expectedId)
  return { identity, original, physicalReviewCount: 1, boundary: 'Inbound MCP has an exact independent session and original operationToken. A missing user turn is represented by its stable unlocated approval wrapper. Built-in runtime original-turn attribution is checked separately.' }
}

async function runNativeIntegration(t, { resumePending = false } = {}) {
  const skippedChecks = new Set(['native-package-initial-window-and-default-closed', 'native-package-explicit-client-and-protocol', 'native-package-mcp-manual-review-in-owning-session'])
  if (resumePending) {
    await t.check('R02-M04-resume-exact-existing-inbound-review-after-driver-assertion', async () => {
      await selectConversation(t, t.mcp.binding.sessionId)
      const row = t.s.page.locator('.creative-tool-approval[data-approval-status=pending]'), identity = await assertInboundReviewIdentity(t, row)
      await t.s.click(button(row, rx('批准此次操作', 'Approve action')), 'approve the existing original native call after correcting only the QA turn assumption')
      const original = await waitFor(async () => { const value = (await t.client.callTool({ name: 'mcp_operation_read', arguments: { operationToken: 'package-create-native-chat-01' } })).structuredContent; return value.state === 'completed' && value.receipt && value }, 'original native create receipt without replay')
      t.report.nativeContractVersion = original.receipt.contractVersion; t.nativeTask = original.receipt.result.workspaceItemId; assert(t.nativeTask)
      return { ...identity, receipt: original.receipt, originalNeverResubmitted: true }
    })
  }
  const click = t.s.click
  const check = t.check
  if (resumePending) t.check = async (id, execute) => skippedChecks.has(id) ? undefined : check(id, execute)
  t.s.click = async (locator, label) => {
    if (label === 'approve this native creation') {
      await t.check('R02-R03-one-review-at-original-turn-before-approval', async () => {
        return assertInboundReviewIdentity(t, t.s.page.locator('.creative-tool-approval[data-approval-status=pending]'))
      })
    }
    return click(locator, label)
  }
  try { await native.runMcp(t) } finally { t.s.click = click; t.check = check }
  await native.runNativeContinuation(t)
  return t
}

async function selectConversation(t, id) {
  const p = t.s.page
  await t.s.click(p.locator('.app-navigation-rail').getByRole('button', { name: rx('创作助手', 'Creative Assistant'), exact: true }), 'open actual assistant conversation')
  const row = p.locator(`[data-testid="creative-session-row"][data-session-id="${id}"]`)
  if (!await row.isVisible()) await t.s.click(button(p, rx('项目与会话', 'Projects and chats')), 'open actual project drawer')
  await t.s.click(row, 'select exact existing conversation')
  await p.locator(`[data-testid="creative-assistant"][data-session-id="${id}"]`).waitFor()
}

async function setupModel(t) {
  const p = t.s.page
  t.configuration = await t.media.prepare(p); t.configure(t.configuration)
  const runtimeBefore = (await ready(t)).runtime
  if (['checking', 'installing'].includes(runtimeBefore.state)) await waitFor(async () => !['checking', 'installing'].includes((await ready(t)).runtime.state), 'initial managed runtime check settles', 60000)
  if ((await ready(t)).runtime.state === 'missing') {
    await t.s.click(button(p, rx('安装助手环境', 'Install assistant environment')).first(), 'install the pinned managed runtime through the actual fresh-profile control')
    await waitFor(async () => (await ready(t)).runtime.state === 'ready', 'actual managed runtime installation from the authorized local archive', 60000)
  }
  assert.equal((await ready(t)).runtime.state, 'ready', 'Model probing requires the actual managed runtime; do not assume an earlier profile installed it.')
  t.r2.runtimeSetup = { before: runtimeBefore, after: (await ready(t)).runtime, boundary: 'Actual visible install control when missing, existing pinned local archive transport; no private configuration, replacement runtime or added network authorization.' }
  await native.openSettings(t, 'assistant')
  await t.s.click(button(p, rx('默认文本模型', 'Default text model')), 'choose exact existing loopback fixture model')
  await t.s.click(p.getByRole('option', { name: /Local acceptance model/u }), 'select local fixture model through actual settings')
  await p.keyboard.press('Escape')
  const save = button(p.locator('.creative-settings'), rx('保存', 'Save'))
  if (await save.isEnabled()) await t.s.click(save, 'save local fixture model')
  await t.s.click(button(p, rx('测试模型工具能力', 'Test model tools')), 'run actual model tool nonce protocol probe')
  await waitFor(async () => (await t.api({ type: 'settings' })).result.agentModelProbe.state === 'passed', 'official runtime loopback model probe', 60000)
  await native.closeSettings(t)
  await waitFor(async () => (await ready(t)).runtime.state === 'ready', 'managed runtime ready', 60000)
}

function geometry(t) {
  return t.s.page.evaluate(() => {
    const rect = selector => { const node = document.querySelector(selector), b = node?.getBoundingClientRect(); return b ? { selector, x: b.x, y: b.y, right: b.right, bottom: b.bottom, width: b.width, height: b.height } : { selector, missing: true } }
    return { width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, regions: ['.creative-conversation', '.creative-messages', '.creative-composer-dock', '.creative-composer'].map(rect) }
  })
}

async function composerSubmitGeometry(t, kind) {
  const name = kind === 'queue' ? rx('加入队列', 'Queue input') : rx('发送', 'Send')
  const action = button(t.s.page.locator('.creative-composer-submit'), name)
  assert.equal(await action.count(), 1, `Exactly one actual ${kind} control must be present.`)
  assert(await action.isVisible(), `The actual ${kind} control must remain visible.`)
  const value = await action.evaluate(node => {
    const box = node.getBoundingClientRect(), style = getComputedStyle(node)
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return { label: node.getAttribute('aria-label') || node.textContent.trim(), disabled: node.disabled, x: box.x, y: box.y, right: box.right, bottom: box.bottom, width: box.width, height: box.height, viewport: { width: innerWidth, height: innerHeight }, display: style.display, visibility: style.visibility, centerReachesButton: !!hit && (hit === node || node.contains(hit)) }
  })
  assert(value.width > 0 && value.height > 0 && value.x >= -1 && value.right <= value.viewport.width + 1 && value.y >= -1 && value.bottom <= value.viewport.height + 1, `Actual ${kind} control clipped: ` + JSON.stringify(value))
  assert(value.centerReachesButton, `Actual ${kind} control center is covered: ` + JSON.stringify(value))
  return value
}

async function eachActualLayout(t, inspect) {
  const p = t.s.page
  for (const theme of ['dark', 'light']) for (const language of ['zh', 'en']) {
    await t.s.setSize(1280, 820)
    await t.s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(1))
    await native.openSettings(t, 'general')
    await t.s.click(button(p, rx('选择界面主题', 'Select appearance theme')), 'choose actual layout theme')
    await t.s.click(p.getByRole('option', { name: theme === 'dark' ? rx('深色', 'Dark') : rx('浅色', 'Light'), exact: true }), 'persist actual theme')
    await p.keyboard.press('Escape')
    await t.s.click(button(p, rx('选择界面语言', 'Select interface language')), 'choose actual layout language')
    await t.s.click(p.getByRole('option', { name: language === 'zh' ? '中文' : 'English', exact: true }), 'persist actual language')
    await p.keyboard.press('Escape'); await native.closeSettings(t)
    for (const [width, height, zoom] of [[1280, 820, 1], [1280, 820, 1.25], [800, 640, 1], [800, 640, 1.25], [420, 740, 1.25]]) {
      await t.s.setSize(width, height)
      await t.s.app.evaluate(({ BrowserWindow }, zoom) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(zoom), zoom)
      await nextFrame(p)
      await inspect({ theme, language, width, height, zoom })
    }
  }
}

async function runEmptyDockAndKeys(t) {
  const p = t.s.page
  await t.s.setSize(1280, 820)
  await t.s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(1))
  await selectConversation(t, t.identity.sessionId)
  await t.check('L01-L02-new-conversation-single-bottom-composer', async () => {
    const before = (await t.s.snapshot()).sessions.map(row => row.id)
    await t.s.click(button(p, rx('新会话', 'New chat')).first(), 'create a fresh primary conversation through actual sidebar')
    const session = await waitFor(async () => (await t.s.snapshot()).sessions.find(row => !before.includes(row.id) && row.value.role === 'primary'), 'new primary conversation')
    t.r2.sessionId = session.id; t.r2.projectId = session.projectId
    await p.locator(`[data-testid="creative-assistant"][data-session-id="${session.id}"]`).waitFor(); await nextFrame(p)
    assert.equal(await p.getByTestId('creative-composer').count(), 1)
    const g = await geometry(t), conversation = g.regions[0], dock = g.regions[2]
    assert(!dock.missing && dock.height > 0 && dock.bottom <= g.height + 1)
    assert(Math.abs(dock.bottom - conversation.bottom) <= 2, 'New conversation composer must touch its own lower edge.')
    assert.equal((await t.s.snapshot()).sessions.find(row => row.id === session.id).value.messages.length, 0)
    await t.capture('r2-empty-bottom-composer'); return { geometry: g, sessionId: session.id, composerCount: 1 }
  })
  await setupModel(t)
  await t.check('V01-synthetic-composition-229-and-real-shift-enter-controls', async () => {
    const box = requestBox(t), before = (await t.s.snapshot()).sessions.find(row => row.id === t.r2.sessionId).value.messages.length
    await box.fill('中文候选尚未提交')
    await box.dispatchEvent('compositionstart', { data: '中文' })
    await box.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 229, which: 229, isComposing: true, bubbles: true })
    await nextFrame(p)
    assert.equal((await t.s.snapshot()).sessions.find(row => row.id === t.r2.sessionId).value.messages.length, before)
    assert.equal(await box.inputValue(), '中文候选尚未提交')
    await box.dispatchEvent('compositionend', { data: '中文候选尚未提交' })
    await box.press('Shift+Enter')
    assert((await box.inputValue()).includes('\n'))
    assert.equal((await t.s.snapshot()).sessions.find(row => row.id === t.r2.sessionId).value.messages.length, before)
    await box.fill('')
    return { syntheticComposition229DidNotSend: true, actualShiftEnterInsertedNewline: true, physicalWindowsIme: 'Unrun' }
  })
}

async function sendDiscussion(t, text) {
  const p = t.s.page, previous = (await t.s.snapshot()).sessions.find(row => row.id === t.r2.sessionId).value.messages.filter(row => row.role === 'user').map(row => row.turnId)
  await requestBox(t).fill(text); await t.s.click(button(p, rx('发送', 'Send')), 'send the actual discussion request')
  const input = await waitFor(async () => (await t.s.snapshot()).sessions.find(row => row.id === t.r2.sessionId).value.messages.find(row => row.role === 'user' && !previous.includes(row.turnId)), 'exact admitted discussion')
  await waitFor(async () => { const value = await ready(t); if (['reconciliation_required', 'failed', 'failed_before_submit'].includes(value.run.state)) throw Error(JSON.stringify(value.run)); return value.run.turnId === input.turnId && value.run.state === 'completed' }, 'actual discussion reply ends', 60000)
  return input
}

async function readingAnchor(t) {
  return t.s.page.locator('.creative-messages').evaluate(node => {
    const parent = node.getBoundingClientRect(), rows = [...node.querySelectorAll('[data-message-id]')]
    const first = rows.find(row => row.getBoundingClientRect().bottom > parent.top + 2)
    return { messageId: first?.getAttribute('data-message-id'), offset: first ? first.getBoundingClientRect().top - parent.top : undefined, scrollTop: node.scrollTop, maximum: node.scrollHeight - node.clientHeight }
  })
}

async function settledHumanUpScroll(t, delta = 2400) {
  const p = t.s.page, messages = p.locator('.creative-messages'), inputStart = await readingAnchor(t)
  await messages.hover(); await p.mouse.wheel(0, -delta)
  // Playwright wheel dispatch returns before Chromium has applied the wheel.
  // A pre-existing return shortcut does not prove this new human scroll ended.
  // Observe actual scroll movement and consecutive stable rendered frames.
  const settled = await messages.evaluate(async (node, inputStart) => {
    const started = performance.now(); let previous = node.scrollTop, frames = 0
    for (;;) {
      await new Promise(done => requestAnimationFrame(done))
      const current = node.scrollTop
      frames = Math.abs(current - previous) < 0.25 ? frames + 1 : 0; previous = current
      const moved = inputStart.scrollTop < 2 || current < inputStart.scrollTop - Math.min(64, inputStart.scrollTop)
      if (moved && frames >= 6 && performance.now() - started >= 150) return { scrollTop: current, stableFrames: frames, elapsedMs: performance.now() - started }
      if (performance.now() - started > 5000) throw Error('Actual human wheel did not reach a stable earlier reading position: ' + JSON.stringify({ inputStart, current, frames }))
    }
  }, inputStart)
  await p.locator('.creative-return-bottom').waitFor()
  const anchor = await readingAnchor(t)
  assert(anchor.messageId && anchor.maximum - anchor.scrollTop > 60, 'A settled earlier message is required before testing its reading anchor.')
  return { ...anchor, humanScroll: { inputStart, settled, delta } }
}

async function runReadingAndMotion(t) {
  const p = t.s.page
  await t.check('L02-S01-first-idle-input-single-user-body-without-queue', async () => {
    const input = await sendDiscussion(t, 'UX_TEXT R2_FIRST_IDLE 请提供产品脚本文本。')
    assert.equal(await p.locator(`.creative-message.user[data-turn-id="${input.turnId}"]`).count(), 1)
    assert.equal(await p.locator('.creative-input-queue').count(), 0)
    assert.equal(await p.getByTestId('creative-composer').count(), 1)
    await t.capture('r2-first-idle-turn-bottom-composer')
    return { turnId: input.turnId, userBodyCount: 1, queueCards: 0, geometry: await geometry(t) }
  })
  for (let index = 0; index < 8; index++) await sendDiscussion(t, `UX_TEXT R2_READING_${index} 请继续讨论第${index + 1}个产品脚本细节，暂不保存作品。`)
  await t.check('L04-L05-L06-upscroll-shortcut-anchor-and-session-return', async () => {
    const before = await settledHumanUpScroll(t, 720)
    assert(before.maximum - before.scrollTop > 60)
    const requestsBefore = await t.s.modelRequestCount()
    await selectConversation(t, t.identity.sessionId); await selectConversation(t, t.r2.sessionId); await nextFrame(p)
    const after = await readingAnchor(t)
    assert.equal(after.messageId, before.messageId)
    assert(Math.abs(after.offset - before.offset) < 4, 'Switching sessions must restore the actual reading anchor.')
    assert.equal(await t.s.modelRequestCount(), requestsBefore)
    await t.capture('r2-upscroll-anchor-return-shortcut')
    await t.s.click(p.locator('.creative-return-bottom'), 'return to bottom using the actual shortcut')
    await waitFor(async () => { const anchor = await readingAnchor(t); return anchor.maximum - anchor.scrollTop < 5 }, 'actual follow bottom restored')
    return { before, after, unrelatedModelRequests: 0, requiredOtherSubscenarios: { newTokenWhileUp: 'Unrun', historyPagination: 'Unrun', lateMedia: 'Unrun', reviewInsertion: 'Unrun', queueEditing: 'Unrun' } }
  })
  await t.check('L05-actual-new-runtime-text-keeps-human-reading-anchor', async () => {
    let release
    const held = new Promise(done => { release = done })
    t.configure({ controlHold: async () => held })
    try {
      await requestBox(t).fill('UX_CONTROL_HOLD UX_TEXT R2_READING_STREAM 请等待本地信号后继续讨论产品脚本，不保存作品。')
      await t.s.click(button(p, rx('发送', 'Send')), 'start actual held runtime reply for the reading-token scenario')
      const active = await waitFor(async () => { const value = await ready(t); return value.admission?.state === 'submitted' && value }, 'actual held runtime input before reading upward')
      await p.locator('.creative-messages').hover(); await p.mouse.wheel(0, -700)
      await p.locator('.creative-return-bottom').waitFor(); const before = await readingAnchor(t)
      assert(before.maximum - before.scrollTop > 60)
      release()
      await waitFor(async () => { const value = await ready(t); return value.run.turnId === active.admission.operationId && value.run.state === 'completed' }, 'actual model HTTP delivers its text and completes')
      await nextFrame(p); const after = await readingAnchor(t)
      assert.equal(after.messageId, before.messageId); assert(Math.abs(after.offset - before.offset) < 4)
      await t.capture('r2-real-runtime-text-did-not-steal-reading-anchor')
      await t.s.click(p.locator('.creative-return-bottom'), 'restore actual bottom following after the new runtime text')
      await waitFor(async () => { const value = await readingAnchor(t); return value.maximum - value.scrollTop < 5 }, 'actual explicit bottom following after streamed reply')
      return { before, after, turnId: active.admission.operationId, returnedToFollowBottom: true, boundary: 'An actual local model HTTP response remains held while the user scrolls, then emits real text through official runtime/Main and completes. No synthetic projection event or DOM insertion.' }
    } finally { release(); t.configure({ controlHold: undefined }) }
  })
  await t.check('V03-computed-prefers-reduced-motion', async () => {
    await p.emulateMedia({ reducedMotion: 'reduce' })
    try {
      const computed = await p.locator('.creative-workspace').evaluate(root => ({ matches: matchMedia('(prefers-reduced-motion: reduce)').matches, rows: [...root.querySelectorAll('.creative-turn-activity, .creative-execution-pulse, .creative-return-bottom, .creative-composer')].map(node => { const style = getComputedStyle(node); return { className: node.className, animationDuration: style.animationDuration, animationIterationCount: style.animationIterationCount, transitionDuration: style.transitionDuration, scrollBehavior: style.scrollBehavior } }) }))
      assert(computed.matches); assert(computed.rows.length > 0)
      const seconds = value => value.split(',').map(item => Number.parseFloat(item) * (item.trim().endsWith('ms') ? 0.001 : 1))
      for (const row of computed.rows) assert(seconds(row.animationDuration).every(value => value <= 0.01) && seconds(row.transitionDuration).every(value => value <= 0.01), 'Reduced motion duration remains active: ' + JSON.stringify(row))
      return { computed, boundary: 'Actual computed styles in the packaged Chromium renderer; live execution pulse is separately checked when a running scenario exists.' }
    } finally { await p.emulateMedia({ reducedMotion: 'no-preference' }) }
  })
}

async function runQueueAndStop(t) {
  const p = t.s.page; let release
  const held = new Promise(done => { release = done })
  t.configure({ controlHold: async () => held })
  try {
    await t.check('S01-S03-V04-actual-active-input-FIFO-queue-and-session-stop', async () => {
      await requestBox(t).fill('UX_CONTROL_HOLD R2_FIRST_ACTIVE 请等待本地验收信号。')
      await t.s.click(button(p, rx('发送', 'Send')), 'send first actual held input')
      const active = await waitFor(async () => { const value = await ready(t); return value.admission?.state === 'submitted' && value }, 'authoritative current input identity')
      assert.equal(active.queue.length, 0)
      assert.equal(await p.locator(`.creative-message.user[data-turn-id="${active.admission.operationId}"]`).count(), 1)
      await t.check('S04-V03-live-runtime-folded-motion-and-computed-reduced-motion', async () => {
        const activity = p.locator(`.creative-turn-activity[data-turn-id="${active.admission.operationId}"][data-execution-dynamic=true]`)
        await activity.waitFor()
        if (await activity.evaluate(node => node.open)) await t.s.click(activity.locator(':scope > summary'), 'collapse actual running activity without hiding its execution state')
        const indicator = activity.locator(':scope > summary > .creative-execution-indicator')
        const normal = await indicator.evaluate(async node => { const first = getComputedStyle(node); const before = { animationName: first.animationName, animationDuration: first.animationDuration, transform: first.transform }; await new Promise(done => setTimeout(done, 160)); return { before, afterTransform: getComputedStyle(node).transform } })
        assert.notEqual(normal.before.animationName, 'none'); assert.notEqual(normal.before.transform, normal.afterTransform)
        await p.emulateMedia({ reducedMotion: 'reduce' })
        let reduced
        try { await nextFrame(p); reduced = await indicator.evaluate(node => ({ animationName: getComputedStyle(node).animationName, animationDuration: getComputedStyle(node).animationDuration, text: node.closest('summary').textContent, open: node.closest('details').open })); assert.equal(reduced.animationName, 'none'); assert(reduced.text.trim()); assert.equal(reduced.open, false); await t.capture('r2-held-runtime-real-reduced-motion') }
        finally { await p.emulateMedia({ reducedMotion: 'no-preference' }) }
        return { turnId: active.admission.operationId, normal, reduced, boundary: 'Actual held official-runtime model HTTP, production Main status and packaged computed animation. Motion state comes from the real active input; no DOM or event fixture inserted.' }
      })
      await requestBox(t).fill('UX_TEXT R2_TRUE_FIFO 后续输入只在真实队列显示。')
      await t.s.click(button(p, rx('加入队列', 'Queue input')), 'enqueue actual subsequent input')
      const queued = await waitFor(async () => { const value = await ready(t); return value.queue.length === 1 && value })
      const next = queued.queue[0]
      assert.notEqual(next.operationId, active.admission.operationId)
      assert.equal(await p.locator(`.creative-message.user[data-turn-id="${next.operationId}"]`).count(), 0)
      assert.equal(await p.locator(`.creative-queue-card[data-input-operation="${next.operationId}"]`).count(), 1)
      await requestBox(t).fill(('长草稿同时保持停止可达。\n').repeat(35))
      const state = await geometry(t)
      await t.capture('r2-actual-active-queue-long-draft')
      const stop = button(p, rx('停止此会话', 'Stop this chat'))
      assert(await stop.isVisible() && await stop.isEnabled())
      await t.s.click(stop, 'stop the actual owning conversation')
      release()
      const ended = await waitFor(async () => { const value = await ready(t); return value.run.state === 'paused' && value })
      assert.equal(ended.queue.length, 0)
      assert(ended.withdrawnInputs.some(row => row.operationId === next.operationId))
      const session = (await t.s.snapshot()).sessions.find(row => row.id === t.r2.sessionId)
      assert.equal(session.value.paused, true)
      assert((await requestBox(t).inputValue()).includes('长草稿'))
      return { active, queued, ended, geometry: state, nativeDraftPreserved: true, boundary: 'Actual controls/production Main and official runtime, deterministic held model HTTP; this user session stop intentionally withdraws the successor. Internal known-stop FIFO survival has separate Main tests.' }
    })
  } finally { release(); t.configure({ controlHold: undefined }) }
}

async function runReviewFocusReturn(t) {
  const p = t.s.page, sessionId = await p.locator('.creative-workspace').getAttribute('data-session-id')
  const session = (await t.s.snapshot()).sessions.find(row => row.id === sessionId)
  assert(session, 'Use the actually displayed original conversation; never seed review rows.')
  const locations = (await t.api({ type: 'reviewLocations', projectId: session.projectId, sessionId })).result.items.filter(row => row.pending)
  const result = { status: 'Unrun', sessionId, projectId: session.projectId, actualPendingIds: locations.map(row => row.id), checks: [], boundary: 'Read-only public production Main reviewLocations plus actual packaged controls, native pointer, keyboard and wheel. No review/tool submission, receipt release, seeded rows, second model invocation or permission expansion.' }
  const artifact = path.join(t.output, 'review-focus-return-package-' + Date.now() + '.json')
  const recordUnrun = (id, reason) => { const value = { id, status: 'Unrun', reason }; result.checks.push(value); return value }
  const ownCheck = async (id, execute) => {
    const value = await t.check(id, execute)
    // The shared check writer records the result in report.checks and returns
    // void; retain that exact completed row in this independent artifact.
    const row = [...t.report.checks].reverse().find(row => row.id === id)
    assert(row?.status === 'Passed'); result.checks.push(row); return value
  }
  const messages = p.locator('.creative-messages'), shortcut = p.locator('.creative-pending-shortcut')
  const prepareShortcut = async () => {
    const reading = await messages.evaluate((node, ids) => {
      const box = node.getBoundingClientRect(), original = [...node.querySelectorAll('[data-review-id]')].find(row => ids.includes(row.dataset.reviewId))
      return { maximum: node.scrollHeight - node.clientHeight, scrollTop: node.scrollTop, firstPendingCenter: original ? original.getBoundingClientRect().top - box.top + node.scrollTop + original.getBoundingClientRect().height / 2 : null }
    }, result.actualPendingIds)
    if (reading.maximum < 64) return { available: false, reason: 'This actual conversation has no sufficient scroll range to hide its original review; no artificial history was inserted.', reading }
    const towardsTop = reading.firstPendingCenter > reading.maximum / 2
    await messages.hover(); await p.mouse.wheel(0, towardsTop ? -12000 : 12000)
    await waitFor(async () => messages.evaluate((node, top) => Math.abs(node.scrollTop - (top ? 0 : node.scrollHeight - node.clientHeight)) < 2, towardsTop), 'actual wheel reaches its requested existing history edge', 8000)
    await nextFrame(p)
    const visibility = await messages.evaluate((node, ids) => {
      const viewport = node.getBoundingClientRect()
      return ids.map(id => {
        const row = [...node.querySelectorAll('[data-review-id]')].find(item => item.dataset.reviewId === id), box = row?.getBoundingClientRect()
        return { id, intersection: box?.height ? Math.max(0, Math.min(box.bottom, viewport.bottom) - Math.max(box.top, viewport.top)) / box.height : 0 }
      })
    }, result.actualPendingIds)
    if (visibility.every(row => row.intersection > 0.1)) return { available: false, reason: 'At the actual requested history edge every pending original request still intersects the message viewport; no offscreen locator is required and no artificial history is inserted.', reading, visibility }
    await waitFor(async () => await shortcut.isVisible(), 'actual history scroll exposes the original request locator', 8000)
    await nextFrame(p); return { available: true, reading, after: await readingAnchor(t) }
  }
  const layoutBefore = await t.s.app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html'))
    return { bounds: window.getBounds(), zoom: window.webContents.getZoomFactor() }
  })
  try {
    if (!locations.length) {
      recordUnrun('R03-actual-original-request-locator', 'The displayed production Main conversation has no pending review. This helper does not create one.')
      recordUnrun('R03-actual-detail-single-scroll-and-Escape-focus-return', 'No real pending detail action is available.')
      recordUnrun('R03-actual-multiple-pending-requests-reachable', 'No actual concurrent pending requests are available; no rows are seeded.')
      return result
    }
    for (const item of locations) assert.equal(await p.locator(`[data-review-id="${item.id}"]`).count(), 1, 'Each exact Main review has one physical transcript wrapper.')
    const prepared = await prepareShortcut()
    if (prepared.available) await ownCheck('R03-actual-original-request-shortcut-native-focus', async () => {
      await t.s.click(shortcut, 'locate an actual pending original-turn request using its only bottom shortcut')
      const focused = await p.evaluate(() => { const node = document.activeElement, owner = node?.closest('[data-review-id]'); return { reviewId: owner?.dataset.reviewId, turnId: owner?.dataset.turnId, sessionId: owner?.dataset.sessionId, label: node?.getAttribute('aria-label') || node?.textContent.trim(), tag: node?.tagName } })
      assert(result.actualPendingIds.includes(focused.reviewId)); assert.equal(focused.sessionId, sessionId)
      await t.capture('r2-actual-original-review-native-shortcut-focus-' + Date.now())
      return { prepared, focused, physicalOriginalWrapperCount: 1 }
    })
    else recordUnrun('R03-actual-original-request-shortcut-native-focus', prepared.reason)
    if (locations.length > 1 && prepared.available) await ownCheck('R03-actual-multiple-Main-pending-requests-cyclic-focus', async () => {
      const reached = []
      for (let index = 0; index < locations.length; index++) {
        await prepareShortcut()
        await t.s.click(shortcut, 'cycle through each actual existing pending request without deciding it')
        const id = await p.evaluate(() => document.activeElement?.closest('[data-review-id]')?.getAttribute('data-review-id'))
        assert(result.actualPendingIds.includes(id)); reached.push(id)
      }
      assert.equal(new Set(reached).size, locations.length)
      return { originalPendingIds: result.actualPendingIds, reached, noNewToolOrSeededReview: true, boundary: 'Only actual simultaneous Main pending records are counted; this function does not establish parallel runtime workers.' }
    })
    else recordUnrun('R03-actual-multiple-Main-pending-requests-cyclic-focus', 'Fewer than two actual simultaneous Main pending requests, or no existing offscreen-history locator, are available. No model calls or seeded review records were added.')
    const detail = locations.find(item => item.kind === 'gate')
    if (!detail) {
      recordUnrun('R03-actual-detail-single-scroll-and-Escape-focus-return', 'This actual pending request is an approval/decision without the reconciliation details dialog. Call again while its real original unknown gate is pending.')
      return result
    }
    await ownCheck('R03-actual-original-details-single-scroll-native-Escape-focus-return', async () => {
      await t.s.setSize(800, 640)
      await t.s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(2))
      await nextFrame(p)
      const original = p.locator(`[data-review-id="${detail.id}"]`), opener = original.getByTestId('creative-reconciliation-details')
      await t.s.click(opener, 'open only the actual original unknown-operation details; do not submit its reconciliation')
      const dialog = p.locator('.creative-review-dialog'); await dialog.waitFor()
      assert(await dialog.evaluate(node => node.contains(document.activeElement)))
      await p.keyboard.press('Shift+Tab'); assert(await dialog.evaluate(node => node.contains(document.activeElement)), 'Backward Tab stays within the actual modal.')
      await p.keyboard.press('Tab'); assert(await dialog.evaluate(node => node.contains(document.activeElement)), 'Forward Tab stays within the actual modal.')
      const before = await dialog.evaluate(node => {
        const box = element => { const b = element.getBoundingClientRect(); return { x: b.x, y: b.y, right: b.right, bottom: b.bottom, width: b.width, height: b.height } }, body = node.querySelector('.creative-review-dialog-body'), footer = node.querySelector('.creative-review-dialog-footer'), rows = [node, ...node.querySelectorAll('*')]
        const scrollables = rows.filter(element => ['auto', 'scroll'].includes(getComputedStyle(element).overflowY) && element.scrollHeight > element.clientHeight + 1)
        return { viewport: { width: innerWidth, height: innerHeight }, dialog: box(node), footer: box(footer), body: { scrollTop: body.scrollTop, maximum: body.scrollHeight - body.clientHeight, scrollableCandidates: rows.filter(element => ['auto', 'scroll'].includes(getComputedStyle(element).overflowY)).map(element => element.className) }, actualScrollables: scrollables.map(element => element.className), onlyBodyScrolls: scrollables.length === 1 && scrollables[0] === body, originalIds: [...node.querySelectorAll('.creative-review-original-actions code')].map(element => element.textContent), backgroundMessagesScrollTop: document.querySelector('.creative-messages').scrollTop }
      })
      assert(before.onlyBodyScrolls, 'The actual oversized original details must have exactly one scroll region: ' + JSON.stringify(before))
      assert(before.originalIds.length > 0 && before.originalIds.every(Boolean))
      for (const [name, rect] of [['dialog', before.dialog], ['footer', before.footer]]) assert(rect.x >= -1 && rect.y >= -1 && rect.right <= before.viewport.width + 1 && rect.bottom <= before.viewport.height + 1, name + ' must remain visible at actual 200% zoom.')
      const body = dialog.locator('.creative-review-dialog-body'); await body.hover(); await p.mouse.wheel(0, 600)
      const after = await waitFor(async () => { const current = await dialog.evaluate(node => ({ bodyScrollTop: node.querySelector('.creative-review-dialog-body').scrollTop, backgroundMessagesScrollTop: document.querySelector('.creative-messages').scrollTop, footerBottom: node.querySelector('.creative-review-dialog-footer').getBoundingClientRect().bottom })); return current.bodyScrollTop > before.body.scrollTop + 1 && current }, 'actual wheel scrolls only original details body', 8000)
      assert(Math.abs(after.backgroundMessagesScrollTop - before.backgroundMessagesScrollTop) < 1); assert(Math.abs(after.footerBottom - before.footer.bottom) < 1)
      await t.capture('r2-actual-original-review-details-one-scroll-' + Date.now())
      await p.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' })
      await waitFor(async () => opener.evaluate(node => node === document.activeElement), 'native Escape returns focus to the exact original details opener', 8000)
      assert.equal(await original.count(), 1)
      return { gateId: detail.id, originalTurnId: detail.turnId, actualZoom: 2, before, after, keyboardFocusContained: true, EscapeClosedOnlyDetails: true, focusReturnedToExactOriginalOpener: true, originalRequestUndecided: true, boundary: 'Uses the existing original gate and real window zoom to make its unmodified details overflow. The 200% case supplements the separately measured 100/125% layout matrix.' }
    })
    result.status = result.checks.some(row => row.status === 'Unrun') ? 'Unrun' : 'Passed'; return result
  } catch (error) { result.status = 'Failed'; result.error = String(error.stack || error); throw error }
  finally {
    const dialog = p.locator('.creative-review-dialog'); if (await dialog.isVisible().catch(() => false)) await p.keyboard.press('Escape')
    await t.s.setSize(layoutBefore.bounds.width, layoutBefore.bounds.height)
    await t.s.app.evaluate(({ BrowserWindow }, zoom) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(zoom), layoutBefore.zoom)
    fs.writeFileSync(artifact, JSON.stringify(result, null, 2))
    ;(t.r2.reviewFocusReturn ??= []).push({ artifact, ...result }); t.save()
  }
}

async function measurePendingLayouts(t) {
  const p = t.s.page
  await selectConversation(t, t.r2.sessionId)
  const initial = await ready(t), queued = initial.queue.find(row => row.text.includes('R2_LAYOUT_FIFO'))
  assert(queued && initial.queue.length === 1, 'Measure only the already admitted original layout successor.')
  const approval = p.locator('.creative-tool-approval[data-approval-status=pending]')
  assert.equal(await approval.count(), 1)
  const original = await approval.evaluate(node => ({ approvalId: node.dataset.approvalId, turnId: node.dataset.turnId, sessionId: node.dataset.sessionId, owner: node.closest('[data-review-id]')?.getAttribute('data-turn-id') }))
  assert.equal(original.owner, original.turnId)
  const draft = await requestBox(t).inputValue()
    const measurements = []
    await eachActualLayout(t, async ({ theme, language, width, height, zoom }) => {
        await t.check(`L03-R03-builtin-review-FIFO-long-draft-${theme}-${language}-${width}-${Math.round(zoom * 100)}`, async () => {
          await p.locator('.creative-messages').hover(); await p.mouse.wheel(0, -3000)
          const shortcut = p.locator('.creative-pending-shortcut'); await shortcut.waitFor()
          const geometry = await p.evaluate(() => {
            const rect = node => { const b = node.getBoundingClientRect(); return { x: b.x, y: b.y, right: b.right, bottom: b.bottom, width: b.width, height: b.height } }
            const editor = document.querySelector('.creative-composer textarea'), stop = document.querySelector('.creative-composer [aria-label="停止此会话"], .creative-composer [aria-label="Stop this chat"]'), model = document.querySelector('.creative-composer-model'), queue = document.querySelector('.creative-queue-card'), shortcut = document.querySelector('.creative-pending-shortcut'), messages = document.querySelector('.creative-messages')
            return { width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, editor: rect(editor), stop: rect(stop), model: rect(model), queue: rect(queue), shortcut: rect(shortcut), messages: rect(messages) }
          })
          assert(geometry.scrollWidth <= geometry.width + 1)
          for (const key of ['editor', 'stop', 'model', 'shortcut']) { const box = geometry[key]; assert(box.x >= -1 && box.right <= geometry.width + 1 && box.y >= -1 && box.bottom <= geometry.height + 1, key + ' clipped: ' + JSON.stringify(box)) }
          assert(geometry.queue.y >= -1 && geometry.queue.y < geometry.height); assert(geometry.messages.height >= 48)
          assert.equal(await requestBox(t).inputValue(), draft)
          assert(await button(p, rx('停止此会话', 'Stop this chat')).isEnabled())
          const submitScope = p.locator('.creative-composer-submit')
          // The public Renderer readiness poll can lag the Main review event.
          // Observe the actual controls settle before measuring their geometry.
          const synchronized = await waitFor(async () => {
            const readiness = await ready(t), sendCount = await button(submitScope, rx('发送', 'Send')).count(), queueCount = await button(submitScope, rx('加入队列', 'Queue input')).count()
            return (readiness.controls.canQueue ? queueCount === 1 : queueCount === 0) && (!readiness.controls.canStart || sendCount === 1) && { readiness, sendCount, queueCount }
          }, 'actual Renderer submission controls catch up to current Main review authority', 15000)
          const { readiness, sendCount, queueCount } = synchronized
          let submission
          if (readiness.controls.canQueue) submission = { status: 'Passed', kind: 'queue', ...await composerSubmitGeometry(t, 'queue') }
          else if (sendCount) { submission = { status: 'Passed', kind: 'send', ...await composerSubmitGeometry(t, 'send') }; if (!readiness.controls.canStart) assert(submission.disabled, 'An actual blocked Send must remain disabled.') }
          else { assert(!readiness.controls.canStart && !readiness.controls.canQueue && !sendCount && !queueCount); submission = { status: 'Unrun', reason: 'Main waiting-review controls authorize neither a new input nor queue admission; the actual Composer displays Stop only. Idle Send and active Queue geometry are measured separately.', controls: readiness.controls } }
          await t.s.click(shortcut, 'locate the exact single original-turn review from the real bottom shortcut')
          assert(await approval.evaluate(node => node.closest('[data-review-id]').contains(document.activeElement)))
          assert.equal(await p.locator(`[data-approval-id="${original.approvalId}"]`).count(), 1)
          await t.capture(`r2-combined-${theme}-${language}-${width}-${Math.round(zoom * 100)}`)
          const value = { theme, language, windowSize: { width, height }, zoom, geometry, submission, original, queueOperationId: queued.operationId, sameDraft: true, physicalReviewCount: 1 }; measurements.push(value); return value
        })
    })
  t.r2.combinedLayouts = measurements; t.save(); return measurements
}

async function runLayouts(t) {
  const p = t.s.page, priorScenario = t.ux.selectCalls, states = new Map(), trace = [], title = 'R2 runtime original-turn layout document'
  let releaseForReview
  const reviewHold = new Promise(done => { releaseForReview = done })
  const { creativeScenarioReplies } = await import(require('node:url').pathToFileURL(path.join(__dirname, 'creative-harness-e2e-scenario.mjs')).href)
  t.ux.selectCalls = async context => {
    const envelopeLine = context.userText.split('\n').find(line => line.startsWith('{"fullManifest":'))
    const objective = envelopeLine ? JSON.parse(envelopeLine).context.admission.executionObjective.text : context.userText
    if (!objective.includes('UX_R2_LAYOUT_APPROVAL')) return priorScenario(context)
    let state = states.get(objective)
    if (!state) { state = { stage: 0 }; states.set(objective, state) }
    if (state.pending) {
      const receipt = creativeScenarioReplies(context.body).get(state.pending.id)
      if (!receipt) return [state.pending]
      assert(!receipt.error && !receipt.isError && !['failed', 'reconciliation_required', 'outcome_unknown'].includes(receipt.phase ?? receipt.state), 'Actual original runtime tool rejected: ' + JSON.stringify(receipt))
      trace.push({ tool: state.pending.function.name, callId: state.pending.id, receipt })
      if (state.stage === 2) state.loaded = receipt.result ?? receipt
      if (state.stage === 3) { const schema = receipt.result ?? receipt; assert.equal(schema.hasMore, false); JSON.parse(schema.text) }
      state.pending = undefined
    }
    const actions = [
      ['native_modules', { query: 'document', limit: 50 }],
      ['native_load_modules', { modules: [], toolNames: ['project_document'] }],
      ['native_schema_read', () => ({ toolName: 'project_document', schemaType: 'input', expectedSchemaHash: state.loaded.tools.find(tool => tool.name === 'project_document').schemaHash, offset: 0, limit: 8000 })],
      ['project_document', { title, text: 'Actual original-turn document created by the official runtime after its one owning manual approval. No media generation or upload.', expectedRevision: 0 }],
    ]
    const action = actions[state.stage++]
    if (!action) return []
    // Hold the actual model transport before its write tool call. Queue the
    // human successor while Main still grants canQueue; waiting review does
    // not grant queue admission and this QA must not enlarge that authority.
    if (action[0] === 'project_document') await reviewHold
    state.pending = context.call(action[0], typeof action[1] === 'function' ? action[1]() : action[1]); return [state.pending]
  }
  try {
    await t.s.setSize(1280, 820)
    await t.s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(1))
    await selectConversation(t, t.r2.sessionId || t.identity.sessionId)
    const before = (await t.s.snapshot()).sessions.map(row => row.id)
    await t.s.click(button(p, rx('新会话', 'New chat')).first(), 'create owned actual runtime layout conversation')
    const session = await waitFor(async () => (await t.s.snapshot()).sessions.find(row => !before.includes(row.id) && row.value.role === 'primary'), 'new actual layout session')
    t.r2.sessionId = session.id; t.r2.projectId = session.projectId
    await selectConversation(t, session.id)
    await native.policy(t, 'automatic')
    const draft = '布局验收长草稿：保留人工输入，不发送。\n'.repeat(24), idleSendLayouts = []
    await requestBox(t).fill(draft)
    await eachActualLayout(t, async ({ theme, language, width, height, zoom }) => {
      await t.check(`L03-idle-long-draft-Send-reachable-${theme}-${language}-${width}-${Math.round(zoom * 100)}`, async () => {
        const readiness = await ready(t)
        assert(readiness.controls.canStart && !readiness.controls.canQueue, 'Measure Send in a real idle Main state, before starting the original review invocation.')
        const submit = await composerSubmitGeometry(t, 'send')
        assert.equal(submit.disabled, false)
        assert.equal(await requestBox(t).inputValue(), draft)
        const value = { theme, language, requestedWindowSize: { width, height }, zoom, actualViewport: submit.viewport, submit, sameDraft: true, noSubmissionPerformed: true }
        idleSendLayouts.push(value); await t.capture(`r2-idle-send-${theme}-${language}-${width}-${Math.round(zoom * 100)}`); return value
      })
    })
    t.r2.idleSendLayouts = idleSendLayouts
    await t.s.setSize(1280, 820)
    await t.s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(1))
    await requestBox(t).fill('')
    for (let index = 0; index < 6; index++) await sendDiscussion(t, `UX_TEXT R2_LAYOUT_HISTORY_${index} 请讨论这项产品脚本的第${index + 1}项细节，暂不保存。`)
    await native.policy(t, 'manual')
    await requestBox(t).fill('UX_R2_LAYOUT_APPROVAL 请保存一份可人工续改的项目文档；使用原生工具并等待本次人工审核，不生成媒体。')
    await t.s.click(button(p, rx('发送', 'Send')), 'start actual built-in runtime native edit requiring its original-turn approval')
    await waitFor(async () => { const value = await ready(t); return value.admission?.state === 'submitted' && value.controls.canQueue }, 'actual current input grants successor queue admission before its review')
    await requestBox(t).fill('UX_TEXT R2_LAYOUT_FIFO 请在当前审核完成后继续讨论，不创建作品。')
    await t.check('L03-active-real-Queue-control-reachable-before-admission', async () => {
      const readiness = await ready(t); assert(readiness.controls.canQueue)
      return { submit: await composerSubmitGeometry(t, 'queue'), controls: readiness.controls, noExtraSubmissionPerformed: true }
    })
    await t.s.click(button(p, rx('加入队列', 'Queue input')), 'queue the real human successor while current execution permits it')
    const queued = await waitFor(async () => { const value = await ready(t); return value.queue.length === 1 && value.queue[0] })
    releaseForReview()
    const approval = p.locator('.creative-tool-approval[data-approval-status=pending]')
    await approval.waitFor()
    const original = await approval.evaluate(node => ({ approvalId: node.dataset.approvalId, turnId: node.dataset.turnId, sessionId: node.dataset.sessionId, owner: node.closest('[data-review-id]')?.getAttribute('data-turn-id') }))
    assert(original.turnId && original.sessionId === session.id); assert.equal(original.owner, original.turnId)
    assert.equal(await p.locator(`.creative-message.user[data-turn-id="${original.turnId}"]`).count(), 1)
    await requestBox(t).fill(draft)
    const measurements = await measurePendingLayouts(t)
    await t.check('L06-actual-reading-anchor-across-queued-input-edit', async () => {
      await t.s.setSize(1280, 820)
      await t.s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(1))
      const before = await settledHumanUpScroll(t)
      const queue = p.locator(`.creative-queue-card[data-input-operation="${queued.operationId}"]`)
      await t.s.click(button(queue, rx('编辑', 'Edit')), 'open actual queued input editor while reading older messages')
      await queue.getByRole('textbox', { name: rx('编辑排队输入', 'Edit queued input'), exact: true }).fill('UX_TEXT R2_LAYOUT_FIFO_EDIT 保留同一真实队列身份，继续讨论。')
      await nextFrame(p); const editing = await readingAnchor(t)
      assert.equal(editing.messageId, before.messageId); assert(Math.abs(editing.offset - before.offset) < 4)
      await t.s.click(button(queue, rx('保存排队输入', 'Save queued input')), 'save actual same-identity queued edit')
      await waitFor(async () => (await ready(t)).queue.some(row => row.operationId === queued.operationId && row.text.includes('R2_LAYOUT_FIFO_EDIT')), 'actual queued edit CAS receipt')
      await nextFrame(p); const after = await readingAnchor(t)
      assert.equal(after.messageId, before.messageId); assert(Math.abs(after.offset - before.offset) < 4)
      return { before, editing, after, sameOriginalQueueOperationId: queued.operationId, remaining: { historyPagination: 'Unrun', lateMedia: 'Unrun' } }
    })
    await t.check('R02-original-builtin-approval-automatically-resumes-live-call-and-FIFO', async () => {
      await runReviewFocusReturn(t)
      const shortcut = p.locator('.creative-pending-shortcut'); if (await shortcut.isVisible()) await t.s.click(shortcut, 'locate the original built-in approval for its one confirmation')
      await t.s.click(button(approval, rx('批准此次操作', 'Approve action')), 'approve the exact original runtime invocation once')
      const completed = await waitFor(async () => { const state = await t.s.snapshot(), document = state.documents.find(row => row.value.title === title), value = await ready(t); return document && value.queue.length === 0 && value.run.state === 'completed' && value.run.turnId === queued.operationId && { document, readiness: value } }, 'original native document and queued successor finish without a continue click', 90000)
      assert.equal(trace.filter(row => row.tool === 'project_document').length, 1)
      assert.equal(await requestBox(t).inputValue(), draft)
      return { original, queueOperationId: queued.operationId, ...completed, trace, noContinueQueueClick: true, boundary: 'Scripted model chooses discovery, explicit bounded host tool selection, complete schema read and native document write. The actual official runtime invocation waits for its own user turn, Main records one approval, and both that native write and existing real FIFO successor continue. Not autonomous real-model evidence.' }
    })
    await native.policy(t, 'automatic')
    t.r2.combinedLayouts = measurements; return measurements
  } finally { releaseForReview(); t.ux.selectCalls = priorScenario; t.save() }
}

async function resumePendingLayouts(t) {
  const p = t.s.page, title = 'R2 runtime original-turn layout document', previousScenario = t.ux.selectCalls, recoveredReplies = []
  const { creativeScenarioReplies } = await import(require('node:url').pathToFileURL(path.join(__dirname, 'creative-harness-e2e-scenario.mjs')).href)
  // The original invocation is already alive inside Main. Complete its model
  // response with text only after its existing tool receipt; never issue a
  // second project_document or replace the input identity to recover QA.
  t.ux.selectCalls = async context => {
    const line = context.userText.split('\n').find(value => value.startsWith('{"fullManifest":'))
    const objective = line ? JSON.parse(line).context.admission.executionObjective.text : context.userText
    if (!objective.includes('UX_R2_LAYOUT_APPROVAL')) return previousScenario(context)
    for (const [callId, receipt] of creativeScenarioReplies(context.body)) {
      if (!recoveredReplies.some(value => value.callId === callId)) recoveredReplies.push({ callId, receipt })
      assert(!receipt.error && !receipt.isError && !['failed', 'reconciliation_required', 'outcome_unknown'].includes(receipt.phase ?? receipt.state), 'The original pending invocation returned a failure: ' + JSON.stringify(receipt))
    }
    return []
  }
  try {
    await selectConversation(t, t.r2.sessionId)
    const initial = await ready(t), queued = initial.queue.find(row => row.text.includes('R2_LAYOUT_FIFO'))
    assert(queued && initial.queue.length === 1, 'Resume only the one already admitted layout successor.')
    const approval = p.locator('.creative-tool-approval[data-approval-status=pending]')
    assert.equal(await approval.count(), 1)
    const original = await approval.evaluate(node => ({ approvalId: node.dataset.approvalId, turnId: node.dataset.turnId, sessionId: node.dataset.sessionId, owner: node.closest('[data-review-id]')?.getAttribute('data-turn-id') }))
    assert(original.turnId && original.sessionId === t.r2.sessionId); assert.equal(original.turnId, original.owner)
    assert.equal(await p.locator(`.creative-message.user[data-turn-id="${original.turnId}"]`).count(), 1)
    const draft = await requestBox(t).inputValue(), beforeSnapshot = await t.s.snapshot(), originalDocuments = beforeSnapshot.documents.filter(row => row.value.title === title)
    assert.equal(originalDocuments.length, 0, 'The pending original write must not have created its document yet.')
    await t.check('L06-actual-reading-anchor-across-queued-input-edit-settled-recovery', async () => {
      await t.s.setSize(1280, 820)
      await t.s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(1))
      const queue = p.locator(`.creative-queue-card[data-input-operation="${queued.operationId}"]`)
      const editor = queue.getByRole('textbox', { name: rx('编辑排队输入', 'Edit queued input'), exact: true })
      // Preserve a local editor left open by the original failed assertion.
      // Record this starting state; close it with the real Cancel control so
      // the new attempt can measure opening and typing from settled reading.
      const retainedEditor = await editor.isVisible() ? { text: await editor.inputValue() } : undefined
      if (retainedEditor) await t.s.click(button(queue, rx('取消编辑', 'Cancel edit')), 'preserve original failed-attempt editor text in evidence and close its unsaved edit')
      const before = await settledHumanUpScroll(t)
      await t.s.click(button(queue, rx('编辑', 'Edit')), 'open the same existing queued input after human scrolling settles')
      const editedText = retainedEditor?.text || 'UX_TEXT R2_LAYOUT_FIFO_EDIT 保留同一真实队列身份，继续讨论。'
      await editor.fill(editedText)
      await nextFrame(p); const editing = await readingAnchor(t)
      assert.equal(editing.messageId, before.messageId); assert(Math.abs(editing.offset - before.offset) < 4)
      await t.s.click(button(queue, rx('保存排队输入', 'Save queued input')), 'save the original same-identity queued edit after the settled reading check')
      const acknowledged = await waitFor(async () => (await ready(t)).queue.find(row => row.operationId === queued.operationId && row.revision > queued.revision && row.text === editedText), 'actual original queued edit CAS receipt')
      await nextFrame(p); const after = await readingAnchor(t)
      assert.equal(after.messageId, before.messageId); assert(Math.abs(after.offset - before.offset) < 4)
      assert.equal(await requestBox(t).inputValue(), draft)
      await t.capture('r2-settled-human-reading-queue-edit-recovery')
      return { before, editing, after, retainedEditor, acknowledged, sameOriginalQueueOperationId: queued.operationId, originalFailedCheckPreserved: true, remaining: { historyPagination: 'Unrun', lateMedia: 'Unrun' } }
    })
    await t.check('R02-original-builtin-approval-automatically-resumes-live-call-and-FIFO-recovered-attempt', async () => {
      const shortcut = p.locator('.creative-pending-shortcut'); if (await shortcut.isVisible()) await t.s.click(shortcut, 'locate the original built-in invocation after driver-only recovery')
      await t.s.click(button(approval, rx('批准此次操作', 'Approve action')), 'approve the existing original runtime invocation exactly once')
      const completed = await waitFor(async () => { const state = await t.s.snapshot(), documents = state.documents.filter(row => row.value.title === title), value = await ready(t); return documents.length === 1 && value.queue.length === 0 && value.run.state === 'completed' && value.run.turnId === queued.operationId && { document: documents[0], readiness: value } }, 'original live native document and same admitted FIFO finish without a continue click', 90000)
      assert.equal(await requestBox(t).inputValue(), draft)
      const approvalReceipt = (await t.api({ type: 'toolApprovals', projectId: t.r2.projectId, sessionId: t.r2.sessionId, includeResolved: true })).result.find(row => row.id === original.approvalId)
      assert.equal(approvalReceipt.status, 'approved')
      return { original, queueOperationId: queued.operationId, ...completed, approvalReceipt, recoveredReplies, noNewNativeToolCall: true, noContinueQueueClick: true, boundary: 'Continues the exact pending live invocation from the earlier failed driver assertion. The recovery model hook emits no calls; production Main applies the one already-present approval, creates its one document and runs the original FIFO successor. The earlier failure remains preserved. Not real-model autonomy evidence.' }
    })
    await native.policy(t, 'automatic')
    return t
  } finally { t.ux.selectCalls = previousScenario; t.save() }
}

async function verifyCompletedLayouts(t, { sessionId = t.r2.sessionId, afterOwnedRestart = false } = {}) {
  await t.check('R02-original-builtin-approval-and-FIFO-completed-readonly-verification', async () => {
    const title = 'R2 runtime original-turn layout document', state = await t.s.snapshot(), session = state.sessions.find(row => row.id === sessionId)
    assert(session && session.projectId)
    const originalInputs = session.value.messages.filter(row => row.role === 'user' && row.text.includes('UX_R2_LAYOUT_APPROVAL'))
    const successors = session.value.messages.filter(row => row.role === 'user' && row.text.includes('R2_LAYOUT_FIFO_EDIT'))
    assert.equal(originalInputs.length, 1); assert.equal(successors.length, 1)
    const originalInput = originalInputs[0], successor = successors[0], value = (await t.api({ type: 'readiness', sessionId: session.id })).result
    assert(originalInput.turnId && successor.turnId && originalInput.turnId !== successor.turnId)
    const approvals = (await t.api({ type: 'toolApprovals', projectId: session.projectId, sessionId: session.id, includeResolved: true })).result.filter(row => row.turnId === originalInput.turnId && row.toolName === 'project_document')
    assert.equal(approvals.length, 1); assert.equal(approvals[0].status, 'approved')
    const documents = state.documents.filter(row => row.projectId === session.projectId && row.value.title === title)
    assert.equal(documents.length, 1)
    assert(documents[0].value.text.includes('Actual original-turn document created by the official runtime'))
    assert.equal(value.queue.length, 0); assert.equal(value.run.state, 'completed'); assert.equal(value.run.turnId, successor.turnId)
    const expectedDraft = '布局验收长草稿：保留人工输入，不发送。\n'.repeat(24)
    const displayedSessionId = await t.s.page.getByTestId('creative-assistant').getAttribute('data-session-id')
    const currentUiDraft = await requestBox(t).inputValue(), originalSessionDraft = session.value.draft
    const draftVerification = { status: 'Unrun', afterOwnedRestart, displayedSessionId, originalSessionId: session.id, currentUiDraftLength: currentUiDraft.length, originalSessionDraftLength: typeof originalSessionDraft === 'string' ? originalSessionDraft.length : null, reason: afterOwnedRestart ? 'This read-only check follows the owned App restart. It makes no claim about draft persistence across processes; the earlier pre-restart draft assertion retains its original scope.' : 'The current Composer belongs to another session. This read-only completion check does not navigate, fill or infer the original UI draft.' }
    if (!afterOwnedRestart && displayedSessionId === session.id) {
      assert.equal(currentUiDraft, expectedDraft); assert.equal(originalSessionDraft, expectedDraft)
      draftVerification.status = 'Passed'; draftVerification.reason = 'Exact original session draft and displayed Composer matched before an owned App restart.'
    }
    const events = (await t.api({ type: 'conversationEvents', sessionId: session.id, afterSequence: 0, limit: 200 })).result.events
    const calls = events.filter(row => row.turnId === originalInput.turnId && row.type === 'tool_summary' && row.tool === 'project_document')
    const callIds = [...new Set(calls.map(row => row.partId))]; assert.equal(callIds.length, 1)
    assert(calls.some(row => row.state === 'completed'))
    await t.capture('r2-completed-original-approval-document-and-FIFO-readonly')
    return { originalInput, successor, approvalReceipt: approvals[0], document: documents[0], readiness: value, originalNativeCallIds: callIds, originalNativeEvents: calls, draftVerification, verificationIssuedNoMutation: true, noRepeatApprovalOrNativeCall: true, originalFailedChecksPreserved: true, boundary: 'Read-only completion evidence after the earlier driver failed to request resolved approvals. Uses the explicitly selected original Main session, includeResolved approval, original tool event identity and completed FIFO. Current Composer ownership and draft lengths are observed separately. Does not navigate, fill a draft, send a prompt, approve again, resume, or reissue a tool.' }
  })
  return t
}

async function runRejectedActionIdentity(t) {
  const p = t.s.page, prior = t.ux.selectCalls, states = new Map(), trace = []
  const title = 'R2 explicit new user authority document'
  const text = 'Created once only after a new explicit user input and its own live manual approval. The earlier rejected same-turn action stayed unexecuted.'
  const markers = { rejected: 'UX_R2_REJECT_ORIGINAL', fresh: 'UX_R2_REJECT_NEW_AUTHORITY' }
  const { creativeScenarioReplies } = await import(require('node:url').pathToFileURL(path.join(__dirname, 'creative-harness-e2e-scenario.mjs')).href)
  const result = { status: 'Unrun', startedAt: new Date().toISOString(), trace, realAutonomousModel: 'Unrun', realMediaSupplier: 'Unrun' }
  const save = () => { t.r2.rejectedActionIdentity = result; t.save(); fs.writeFileSync(path.join(t.output, 'rejected-action-identity-package.json'), JSON.stringify(result, null, 2) + '\n') }
  const noError = receipt => !receipt.error && !receipt.isError && !['failed', 'rejected', 'reconciliation_required', 'outcome_unknown'].includes(receipt.phase ?? receipt.state)
  const objective = context => { const line = context.userText.split('\n').find(value => value.startsWith('{"fullManifest":')); return line ? JSON.parse(line).context.admission.executionObjective.text : context.userText }
  t.ux.selectCalls = async context => {
    if (!Array.isArray(context.body.tools) || context.body.tools.length === 0) return prior(context)
    const goal = objective(context), mode = goal.includes(markers.fresh) ? 'fresh' : goal.includes(markers.rejected) ? 'rejected' : undefined
    if (!mode) return prior(context)
    let state = states.get(mode)
    if (!state) { state = { stage: 0, done: false }; states.set(mode, state) }
    if (state.done) return []
    if (state.pending) {
      const pending = state.pending, receipt = creativeScenarioReplies(context.body).get(pending.id)
      assert(receipt, 'The model scenario requires the actual prior tool result; it must never resend a missing or unknown call.')
      trace.push({ mode, tool: pending.function.name, callId: pending.id, arguments: JSON.parse(pending.function.arguments), receipt })
      if (pending.function.name === 'project_document' && mode === 'rejected') {
        assert(JSON.stringify(receipt).includes('tool_approval_rejected'), 'Only the exact authoritative rejection is expected: ' + JSON.stringify(receipt))
        state.rejections = (state.rejections ?? 0) + 1
      } else {
        assert(noError(receipt), 'Original runtime tool unexpectedly rejected: ' + JSON.stringify(receipt))
        if (pending.function.name === 'native_modules') assert(JSON.stringify(receipt).includes('project_document'), 'Discovery must actually expose the selected native document capability.')
        if (pending.function.name === 'native_load_modules') {
          state.loaded = receipt.result ?? receipt
          assert(state.loaded.tools.some(tool => tool.name === 'project_document' && tool.schemaHash), 'Load must return this actual selected tool and its pinned schema hash.')
        }
        if (pending.function.name === 'native_schema_read') {
          const schema = receipt.result ?? receipt
          assert.equal(schema.hasMore, false); const parsed = JSON.parse(schema.text)
          assert(parsed.properties?.title && parsed.properties?.text && parsed.properties?.expectedRevision, 'Read the complete actual document input schema before emitting its call.')
        }
      }
      state.pending = undefined; save()
    }
    const actions = [
      ['native_modules', { query: 'document', limit: 50 }],
      ['native_load_modules', { modules: [], toolNames: ['project_document'] }],
      ['native_schema_read', () => ({ toolName: 'project_document', schemaType: 'input', expectedSchemaHash: state.loaded.tools.find(tool => tool.name === 'project_document').schemaHash, offset: 0, limit: 8000 })],
      ['project_document', { title, text, expectedRevision: 0 }],
      ...(mode === 'rejected' ? [['project_document', { expectedRevision: 0, text, title }]] : []),
    ]
    const step = actions[state.stage++]
    if (!step) { state.done = true; save(); return [] }
    const pending = context.call(step[0], typeof step[1] === 'function' ? step[1]() : step[1])
    if (mode === 'rejected' && step[0] === 'project_document') {
      if (!state.originalCall) state.originalCall = structuredClone(pending)
      else {
        // The public fixture's schema default builder orders keys consistently.
        // Reverse only existing JSON properties in the original actual payload
        // so this negative case really reaches Main with equivalent business
        // arguments, a new model call ID and different property order.
        const args = JSON.parse(state.originalCall.function.arguments)
        const reversed = Object.fromEntries(Object.entries(args.input ?? args).reverse())
        pending.function.arguments = JSON.stringify(args.input ? { input: reversed } : reversed)
        assert.notEqual(pending.id, state.originalCall.id)
        assert.notEqual(pending.function.arguments, state.originalCall.function.arguments)
        assert.deepEqual(JSON.parse(pending.function.arguments), JSON.parse(state.originalCall.function.arguments))
        result.changedCallId = { original: state.originalCall.id, replacement: pending.id, sameBusinessArguments: true, changedPropertyOrder: true }
      }
    }
    state.pending = pending; save(); return [pending]
  }
  try {
    await t.s.setSize(1280, 820)
    await t.s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(1))
    await selectConversation(t, t.r2.sessionId || t.identity.sessionId)
    const beforeIds = (await t.s.snapshot()).sessions.map(row => row.id)
    await t.s.click(button(p, rx('新会话', 'New chat')).first(), 'create an isolated actual conversation for original-turn rejected business identity')
    const session = await waitFor(async () => (await t.s.snapshot()).sessions.find(row => !beforeIds.includes(row.id) && row.value.role === 'primary'), 'new actual rejection-identity conversation')
    t.r2.sessionId = session.id; t.r2.projectId = session.projectId; result.sessionId = session.id; result.projectId = session.projectId
    await selectConversation(t, session.id)
    if ((await ready(t)).model.state !== 'ready' || (await ready(t)).runtime.state !== 'ready') await setupModel(t)
    await native.policy(t, 'manual')
    await t.check('R04-actual-runtime-rejected-action-cannot-reprompt-under-new-call-id', async () => {
      // UX_TEXT selects the fixture's ordinary final text rather than claiming
      // that an unexecuted rejected operation delivered a native artifact.
      const input = 'UX_TEXT ' + markers.rejected + ' 请保存一份可人工续改的项目文档；本次我会明确拒绝这项修改，拒绝后不得换调用身份再次请求批准。'
      await requestBox(t).fill(input); await t.s.click(button(p, rx('发送', 'Send')), 'start the actual original user input before its manual rejection')
      const card = p.locator('.creative-tool-approval[data-approval-status=pending]'); await card.waitFor()
      const original = await card.evaluate(node => ({ approvalId: node.dataset.approvalId, turnId: node.dataset.turnId, sessionId: node.dataset.sessionId, ownerTurnId: node.closest('[data-review-id]')?.getAttribute('data-turn-id') }))
      assert(original.turnId && original.sessionId === session.id); assert.equal(original.ownerTurnId, original.turnId)
      assert.equal((await t.s.snapshot()).documents.filter(row => row.projectId === session.projectId && row.value.title === title).length, 0)
      await t.capture('r2-original-action-before-explicit-reject')
      await t.s.click(button(card, rx('拒绝此次操作', 'Reject action')), 'reject this exact live original action once through its actual owning-turn control')
      await waitFor(async () => {
        const pending = (await t.api({ type: 'toolApprovals', projectId: session.projectId, sessionId: session.id })).result
        assert.equal(pending.filter(row => row.id !== original.approvalId).length, 0, 'A replacement model call must not create a second human review after the original rejection.')
        const value = await ready(t)
        if (['reconciliation_required', 'failed', 'failed_before_submit'].includes(value.run.state)) throw Error('Original known refusal became an unexpected execution state: ' + JSON.stringify(value.run))
        return states.get('rejected')?.done && value.run.turnId === original.turnId && value.run.state === 'completed'
      }, 'two authoritative original/same-business rejections return into the actual model request and finish as text', 90000)
      const rejectionState = states.get('rejected'), all = (await t.api({ type: 'toolApprovals', projectId: session.projectId, sessionId: session.id, includeResolved: true })).result
      assert.equal(rejectionState.rejections, 2); assert.equal(all.length, 1); assert.equal(all[0].id, original.approvalId); assert.equal(all[0].status, 'rejected')
      const after = await t.s.snapshot(), documents = after.documents.filter(row => row.projectId === session.projectId && row.value.title === title)
      assert.equal(documents.length, 0); assert.equal(await p.locator('.creative-tool-approval[data-approval-status=pending]').count(), 0)
      assert.equal(after.sessions.find(row => row.id === session.id).value.messages.filter(row => row.role === 'user' && row.turnId === original.turnId && row.text === input).length, 1)
      result.original = original; result.rejected = { status: 'Passed', allApprovals: all, documentCount: documents.length, sameTurnRejections: rejectionState.rejections, changedCallId: result.changedCallId }
      await t.capture('r2-rejected-same-action-new-call-id-no-second-review-no-document'); save()
      return { ...result.rejected, original, trace: trace.filter(row => row.mode === 'rejected'), boundary: 'Actual visible Reject, production Main refusal fingerprint and official runtime. Local deterministic model sees each real tool rejection before trying one same-business action with new call ID/property order, receives authoritative rejection, then returns ordinary text. No second review, native document, retry of an unknown request or model-autonomy claim.' }
    })
    await t.check('R04-R02-new-explicit-user-turn-can-freshly-approve-the-same-native-action-once', async () => {
      const input = 'UX_TEXT ' + markers.fresh + ' 我现在明确重新要求保存相同的项目文档，请为这个新的用户轮次进行一次新的人工审核；批准后执行原调用。'
      await requestBox(t).fill(input); await t.s.click(button(p, rx('发送', 'Send')), 'submit a new explicit actual user input with fresh authority for the same business action')
      const card = p.locator('.creative-tool-approval[data-approval-status=pending]'); await card.waitFor()
      const fresh = await card.evaluate(node => ({ approvalId: node.dataset.approvalId, turnId: node.dataset.turnId, sessionId: node.dataset.sessionId, ownerTurnId: node.closest('[data-review-id]')?.getAttribute('data-turn-id') }))
      assert.equal(fresh.sessionId, session.id); assert.equal(fresh.ownerTurnId, fresh.turnId); assert.notEqual(fresh.turnId, result.original.turnId); assert.notEqual(fresh.approvalId, result.original.approvalId)
      assert.equal((await t.s.snapshot()).documents.filter(row => row.projectId === session.projectId && row.value.title === title).length, 0)
      await t.capture('r2-new-user-turn-same-action-own-fresh-manual-review')
      await t.s.click(button(card, rx('批准此次操作', 'Approve action')), 'approve only this new user turn exact live original call')
      const completed = await waitFor(async () => { const state = await t.s.snapshot(), documents = state.documents.filter(row => row.projectId === session.projectId && row.value.title === title), readiness = await ready(t); return states.get('fresh')?.done && documents.length === 1 && readiness.run.turnId === fresh.turnId && readiness.run.state === 'completed' && { document: documents[0], readiness } }, 'one new-turn approved native document automatically completes without clicking continue', 90000)
      assert.equal(completed.document.value.text, text)
      const all = (await t.api({ type: 'toolApprovals', projectId: session.projectId, sessionId: session.id, includeResolved: true })).result
      assert.equal(all.length, 2); assert.equal(all.find(row => row.id === result.original.approvalId).status, 'rejected'); assert.equal(all.find(row => row.id === fresh.approvalId).status, 'approved')
      assert.equal(trace.filter(row => row.mode === 'fresh' && row.tool === 'project_document').length, 1)
      result.fresh = { status: 'Passed', fresh, document: completed.document, approvals: all, readiness: completed.readiness, originalInvocationAutomaticallyContinued: true, oneNativeDocument: true }
      result.status = 'Passed'; result.finishedAt = new Date().toISOString(); await t.capture('r2-fresh-explicit-authority-one-document-original-rejection-retained'); save()
      return { ...result.fresh, trace: trace.filter(row => row.mode === 'fresh'), boundary: 'Only a new explicit user input supplies a fresh Main turn. The same business arguments receive their own live manual review, one visible approval resumes that original official-runtime invocation and creates one exact native document. Prior rejected approval remains rejected. No continue-queue/model retry or paid provider call.' }
    })
    await native.policy(t, 'automatic'); return result
  } catch (error) { result.status = 'Failed'; result.error = String(error.stack ?? error); save(); throw error }
  finally { t.ux.selectCalls = prior; save() }
}

async function runUnknown(t, { observeNativeDialog, observeUnknownGate, resumeObservedOperation = false } = {}) {
  assert.equal(typeof observeNativeDialog, 'function', 'Observe the actual new native folder dialog before interrupting only this QA-owned App.')
  await native.policy(t, 'automatic')
  await t.check('R06-M04-actual-main-interruption-original-identity-and-r2-reconciliation-dialog', async () => {
    const token = 'package-interrupted-native-inspect-01', beforeRequests = await t.s.modelRequestCount(), before = await t.s.snapshot()
    const originalInput = { name: 'project_canvas_import_inspect', arguments: { format: 'folder' }, _meta: { 'hoodmagic/operationToken': token } }
    let settled = false, transportOutcome
    const pending = resumeObservedOperation ? Promise.resolve() : t.client.callTool(originalInput).then(value => { settled = true; transportOutcome = { isError: !!value.isError, state: value.structuredContent?.state, phase: value.structuredContent?.phase } }, error => { settled = true; transportOutcome = { connectionEnded: true, message: String(error.message ?? error) } })
    const executing = await waitFor(async () => {
      if (settled) throw Error('The original inspect ended before the native pending operation was observed: ' + JSON.stringify(transportOutcome))
      const value = (await t.client.callTool({ name: 'mcp_operation_read', arguments: { operationToken: token } })).structuredContent
      return value.state === 'executing' && value
    }, 'actual Main journal awaiting native folder selection')
    const nativeDialog = await observeNativeDialog({ title: '导入画板工程 / Import Canvas project', executable: t.report.packageIdentity.executable, operationId: executing.operationId })
    assert.equal(nativeDialog.status, 'Passed'); assert.equal(nativeDialog.noInputPerformed, true); assert.equal(settled, false)
    const child = t.s.app.process(), main = await t.s.app.evaluate(() => ({ pid: process.pid, executable: process.execPath, argv: process.argv }))
    assert(child && main.pid > 0)
    assert.equal(path.resolve(main.executable).toLowerCase(), path.resolve(t.report.packageIdentity.executable).toLowerCase())
    assert(main.argv.some(arg => String(arg).toLowerCase() === ('--user-data-dir=' + t.s.profile).toLowerCase()), 'Interrupt only this exact isolated QA profile.')
    const launchCommand = child.spawnargs.join(' ').toLowerCase()
    assert(launchCommand.includes(t.report.packageIdentity.executable.toLowerCase()) && launchCommand.includes(('--user-data-dir=' + t.s.profile).toLowerCase()), 'The launcher must own the same executable/profile.')
    const interruptedPid = main.pid
    const exited = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('The owned QA process did not exit after interruption.')), 10000)
      t.s.app.once('close', () => { clearTimeout(timer); resolve() })
    })
    process.kill(interruptedPid, 'SIGKILL')
    await exited; await pending
    t.s.app = undefined; t.s.page = undefined
    await t.client.close(); await t.s.launch()
    t.mcp.endpoint = (await t.api({ type: 'localMcpStatus' })).result.endpoint; await native.connect(t)
    const readOriginal = async () => (await t.client.callTool({ name: 'mcp_operation_read', arguments: { operationToken: token } })).structuredContent
    const unknown = await readOriginal()
    assert.equal(unknown.operationId, executing.operationId); assert.equal(unknown.state, 'reconciliation_required'); assert.equal(unknown.receipt, null)
    const gates = (await t.api({ type: 'effectGates', projectId: t.identity.projectId, sessionId: t.mcp.binding.sessionId, includeResolved: true })).result
    const gate = gates.find(row => row.value.active && row.value.unknownEffects.some(effect => effect.operationId === executing.operationId))
    assert(gate); assert.equal(gate.value.level, 'session'); assert.equal(gate.value.targetId, t.mcp.binding.sessionId)
    const effect = gate.value.unknownEffects.find(effect => effect.operationId === executing.operationId)
    assert.equal(effect.tool, originalInput.name); assert.equal(effect.reason, 'runtime_interrupted')
    assert.equal((await t.api({ type: 'effectGates', projectId: t.identity.projectId, sessionId: t.identity.sessionId })).result.length, 0)
    assert.equal((await t.s.snapshot()).tasks.length, before.tasks.length)
    await selectConversation(t, t.mcp.binding.sessionId)
    const p = t.s.page, card = p.locator(`.creative-reconciliation-item[data-gate-id="${gate.id}"]`)
    await card.waitFor()
    if (observeUnknownGate) await observeUnknownGate({ t, gate, operationToken: token, operationId: executing.operationId })
    await runReviewFocusReturn(t)
    await t.s.click(card.getByTestId('creative-reconciliation-details'), 'open actual original-operation details in the R2 dialog')
    const dialog = p.getByRole('dialog', { name: rx('核对原执行', 'Check original execution'), exact: true })
    await dialog.waitFor()
    assert((await dialog.textContent()).includes(executing.operationId))
    await dialog.getByRole('textbox', { name: rx('核对结论（可选）', 'Reconciliation finding \\(optional\\)'), exact: true }).fill('QA interrupted only its isolated App before choosing a folder. No directory was selected or imported. The original outcome remains unknown; allow subsequent work only.')
    await t.capture('r2-real-main-unknown-original-detail-dialog')
    await t.s.click(dialog.getByTestId('creative-reconciliation-confirm'), 'record the explicit human finding without replaying the original operation')
    const released = await waitFor(async () => (await t.api({ type: 'effectGates', projectId: t.identity.projectId, sessionId: t.mcp.binding.sessionId, includeResolved: true })).result.find(row => row.id === gate.id && row.value.active === false), 'actual persisted human reconciliation receipt')
    assert(released.value.lastRelease.effectOperationIds.includes(executing.operationId))
    await card.waitFor({ state: 'hidden' }); await dialog.waitFor({ state: 'hidden' })
    const subsequent = await t.client.callTool({ name: 'project_create_task', arguments: { kind: 'chat', title: 'Intentional work after reconciliation' }, _meta: { 'hoodmagic/operationToken': 'package-post-reconciliation-chat-01' } })
    assert.notEqual(subsequent.isError, true); assert(subsequent.structuredContent.result.workspaceItemId)
    const retained = await readOriginal(), after = await t.s.snapshot()
    assert.equal(retained.operationId, executing.operationId); assert.equal(retained.state, 'reconciliation_required'); assert.equal(retained.receipt, null)
    assert.equal(after.events.filter(row => row.type === 'effect_reconciliation_required' && row.operationId === executing.operationId).length, 1)
    assert.equal(after.tasks.length, before.tasks.length + 1); assert.equal(await t.s.modelRequestCount(), beforeRequests)
    await t.capture('r2-real-main-original-unknown-retained-after-human-finding')
    t.report.mainUnknownGate = { status: 'Passed', operationId: executing.operationId, operationToken: token, gateId: gate.id,
      boundary: 'Actual pending native Canvas folder preparation, production Main interruption/restart journal and original SDK identity, R2 portal details dialog and explicit human release. No selected directory or imported object; not supplier submission-unknown or real-media proof.',
      noDirectorySelected: true, importedTasks: 0, originalToolCalls: resumeObservedOperation ? 'prior_owned_attempt' : 1, originalOperationNeverResubmitted: true, originalStillUnknown: true, modelRequests: 0, paidRequests: 0 }
    return { ...t.report.mainUnknownGate, nativeDialog, interruptedOwnPid: interruptedPid, executing, originalAfterRestart: unknown, transportOutcome, activeGate: gate, releasedGate: released, subsequentWork: subsequent.structuredContent, retainedOriginal: retained }
  })
  return t
}
async function revoke(t) { return native.runRevocation(t) }
async function readAllProjectEvents(t, projectId) {
  const events = []; let afterSequence = 0
  for (let page = 0; page < 100; page++) {
    const snapshot = (await t.api({ type: 'snapshot', projectId, afterSequence })).snapshot
    if (!snapshot.events.length) return events
    const next = Math.max(...snapshot.events.map(row => row.sequence))
    assert(next > afterSequence, 'The real public Main event cursor must advance.')
    events.push(...snapshot.events); afterSequence = next
  }
  throw Error('Actual public Main event pagination exceeded the explicit QA bound.')
}
async function verifyReconciledUnknown(t) {
  await t.check('R06-M04-existing-original-unknown-final-readonly-postconditions', async () => {
    const token = 'package-interrupted-native-inspect-01', read = async operationToken => (await t.client.callTool({ name: 'mcp_operation_read', arguments: { operationToken } })).structuredContent
    const beforeRequests = await t.s.modelRequestCount(), original = await read(token), subsequent = await read('package-post-reconciliation-chat-01')
    assert.equal(original.state, 'reconciliation_required'); assert.equal(original.receipt, null)
    assert.equal(subsequent.state, 'completed'); assert.equal(subsequent.receipt.tool, 'project_create_task')
    const gates = (await t.api({ type: 'effectGates', projectId: t.identity.projectId, sessionId: t.mcp.binding.sessionId, includeResolved: true })).result
    const gate = gates.find(row => row.value.lastRelease?.effectOperationIds.includes(original.operationId))
    assert(gate && !gate.value.active && gate.value.lastRelease.effectOperationIds.includes(original.operationId))
    const events = await readAllProjectEvents(t, t.identity.projectId), originalEvents = events.filter(row => row.type === 'effect_reconciliation_required' && row.operationId === original.operationId)
    assert.equal(originalEvents.length, 1)
    const snapshot = await t.s.snapshot(), nativeTask = snapshot.tasks.filter(row => row.id === subsequent.receipt.result.taskId)
    assert.equal(nativeTask.length, 1)
    const observation = JSON.parse(fs.readFileSync(path.join(t.output, 'native-dialog-observation.json'), 'utf8'))
    assert.equal(observation.operationId, original.operationId); assert.equal(observation.noInputPerformed, true)
    assert.equal(await t.s.modelRequestCount(), beforeRequests)
    await t.capture('r2-original-unknown-final-readonly-postconditions')
    t.report.mainUnknownGate = { status: 'Passed', operationId: original.operationId, operationToken: token, gateId: gate.id, originalStillUnknown: true, originalOperationNeverResubmitted: true, noDirectorySelected: true, modelRequests: 0, paidRequests: 0, boundary: 'Final read-only verification after the retained actual owned Main interruption, human original-gate finding and one distinct subsequent native Chat operation. Uses all1458+ actual event rows through public pagination; no restarted invocation, second release or native write occurs in this verification. Earlier driver failures are retained.' }
    return { ...t.report.mainUnknownGate, observation, original, subsequent, gate, originalEvents, totalPaginatedEvents: events.length, nativeTask }
  })
  return t
}
async function resumeUnknownAfterRestart(t) {
  await t.check('R06-M04-actual-existing-unknown-human-finding-original-retained-recovered-attempt', async () => {
    const token = 'package-interrupted-native-inspect-01', read = async () => (await t.client.callTool({ name: 'mcp_operation_read', arguments: { operationToken: token } })).structuredContent
    const original = await read(), before = await t.s.snapshot(), requests = await t.s.modelRequestCount()
    const observation = JSON.parse(fs.readFileSync(path.join(t.output, 'native-dialog-observation.json'), 'utf8'))
    assert.equal(observation.operationId, original.operationId); assert.equal(observation.noInputPerformed, true)
    assert.equal(original.state, 'reconciliation_required'); assert.equal(original.receipt, null)
    const gates = (await t.api({ type: 'effectGates', projectId: t.identity.projectId, sessionId: t.mcp.binding.sessionId, includeResolved: true })).result
    const gate = gates.find(row => row.value.active && row.value.unknownEffects.some(effect => effect.operationId === original.operationId))
    assert(gate, 'Only the exact still-active original unknown may be reconciled.')
    await selectConversation(t, t.mcp.binding.sessionId)
    const card = t.s.page.locator(`.creative-reconciliation-item[data-gate-id="${gate.id}"]`)
    await t.s.click(card.getByTestId('creative-reconciliation-details'), 'open the existing original unknown after read-only focus-driver recovery')
    const dialog = t.s.page.locator('.creative-review-dialog'); await dialog.waitFor()
    assert((await dialog.textContent()).includes(original.operationId))
    await dialog.getByRole('textbox', { name: rx('核对结论（可选）', 'Reconciliation finding \\(optional\\)'), exact: true }).fill('QA interrupted only its isolated App before any folder selection. No directory was selected or imported. Keep the original unknown; permit only subsequent deliberate work.')
    await t.capture('r2-existing-unknown-explicit-human-finding-recovered')
    await t.s.click(dialog.getByTestId('creative-reconciliation-confirm'), 'record one human finding for the existing original gate; never replay it')
    const released = await waitFor(async () => (await t.api({ type: 'effectGates', projectId: t.identity.projectId, sessionId: t.mcp.binding.sessionId, includeResolved: true })).result.find(row => row.id === gate.id && !row.value.active), 'same existing gate release receipt')
    assert(released.value.lastRelease.effectOperationIds.includes(original.operationId))
    await dialog.waitFor({ state: 'hidden' }); await card.waitFor({ state: 'hidden' })
    const subsequent = await t.client.callTool({ name: 'project_create_task', arguments: { kind: 'chat', title: 'Intentional work after original unknown reconciliation' }, _meta: { 'hoodmagic/operationToken': 'package-post-reconciliation-chat-01' } })
    assert.notEqual(subsequent.isError, true); assert(subsequent.structuredContent.result.workspaceItemId)
    const retained = await read(), after = await t.s.snapshot()
    assert.equal(retained.operationId, original.operationId); assert.equal(retained.state, 'reconciliation_required'); assert.equal(retained.receipt, null)
    assert.equal((await readAllProjectEvents(t, t.identity.projectId)).filter(row => row.type === 'effect_reconciliation_required' && row.operationId === original.operationId).length, 1)
    assert.equal(after.tasks.length, before.tasks.length + 1); assert.equal(await t.s.modelRequestCount(), requests)
    await t.capture('r2-existing-original-unknown-retained-after-finding-recovered')
    t.report.mainUnknownGate = { status: 'Passed', operationId: original.operationId, operationToken: token, gateId: gate.id, noDirectorySelected: true, importedTasks: 0, originalToolCalls: 'one prior owned attempt; zero recovery invocations', originalOperationNeverResubmitted: true, originalStillUnknown: true, modelRequests: 0, paidRequests: 0, boundary: 'Actual native dialog and owned packaged Main interruption were observed in the retained failed driver attempt. This recovery only reads/reconciles that same original unknown and performs one new deliberate distinct Chat operation. It does not repeat the interrupted invocation or establish supplier behavior.' }
    return { ...t.report.mainUnknownGate, observation, original, released, subsequent: subsequent.structuredContent, retained }
  })
  return t
}
async function finish(t) {
  const failed = t.report.checks.some(row => row.status === 'Failed')
  t.report.status = failed ? 'Failed' : 'Passed'; t.report.finishedAt = new Date().toISOString()
  t.report.r2.packageChecksStatus = t.report.status
  t.report.r2.overall48Acceptance = 'Unrun'
  t.report.r2.overallExplanation = 'Package check results apply only to the named, actually exercised subscenarios. Real-model/media and every unexercised mandatory subscenario remain explicit in the final layered matrix. Windows IME status is governed only by its separately performed original-system-input evidence.'
  t.s.report.status = t.report.status; t.s.save(); t.save()
  return t.report
}

module.exports = { create, runNativeIntegration, runEmptyDockAndKeys, runReadingAndMotion, runQueueAndStop, runLayouts, measurePendingLayouts, runReviewFocusReturn, resumePendingLayouts, verifyCompletedLayouts, runRejectedActionIdentity, runUnknown, resumeUnknownAfterRestart, verifyReconciledUnknown, revoke, finish, selectConversation }
