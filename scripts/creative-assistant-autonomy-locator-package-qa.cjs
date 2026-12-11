'use strict'

// Real packaged controls with the already authorized deterministic runtime.
// This driver creates only owned conversations, drafts and queued text inputs.
const assert = require('node:assert/strict')
const native = require('./creative-native-tools-package-qa.cjs')
const recovery = require('./creative-assistant-autonomy-recovery-package-qa.cjs')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const rx = (zh, en) => new RegExp(`^(${zh}|${en})$`, 'u')
const button = (page, name) => page.getByRole('button', { name, exact: true })
const input = t => t.s.page.locator('.creative-composer textarea')
const ready = async (t, owner) => (await t.api({ type: 'readiness', ...owner })).result

async function discussion(t, owner, text) {
  const previous = (await t.s.snapshot()).sessions.find(row => row.id === owner.sessionId).value.messages.filter(row => row.role === 'user').map(row => row.id)
  await input(t).fill(text)
  await t.s.click(button(t.s.page, rx('发送', 'Send')), 'send one genuine owned history input through the actual composer')
  const admitted = await waitFor(async () => (await t.s.snapshot()).sessions.find(row => row.id === owner.sessionId).value.messages.find(row => row.role === 'user' && !previous.includes(row.id)), 'original Main history input identity')
  await waitFor(async () => { const value = await ready(t, owner); if (['failed', 'failed_before_submit', 'reconciliation_required'].includes(value.run.state)) throw Error(JSON.stringify(value.run)); return value.run.turnId === admitted.turnId && value.run.state === 'completed' }, 'official runtime completes original history input')
  return admitted
}

async function prepareConversation({ t, owner }) {
  await t.s.setSize(1280, 820)
  await t.s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(1))
  for (let index = 0; index < 6; index++) await discussion(t, owner, 'UX_TEXT R2_LOCATOR_GENUINE_HISTORY_' + index + ' 请给出可继续编辑的产品脚本文字。')
}

async function beforeReviewDispatch({ t, owner }) {
  for (let index = 0; index < 3; index++) {
    await input(t).fill('UX_TEXT R2_LOCATOR_REAL_FIFO_' + index)
    const queue = button(t.s.page.locator('.creative-composer-submit'), rx('加入队列', 'Queue input'))
    await queue.waitFor({ state: 'visible' })
    await t.s.click(queue, 'admit an actual distinct FIFO input while the original model request is held before review dispatch')
    await waitFor(async () => (await ready(t, owner)).queue.length === index + 1, 'Main persists the exact real FIFO successor')
  }
  await input(t).fill('保留人工长草稿第一行。\nKeep the second human line.\n人工第三行，保留所有引用。\nFourth line remains available for editing.')
}

async function settledTarget(t, card) {
  return card.evaluate(async node => {
    await new Promise(done => setTimeout(done, 400))
    const control = document.activeElement, transcript = node.closest('.creative-messages')
    if (!(control instanceof HTMLElement) || !node.contains(control) || !transcript) return { focusedInside: false }
    const a = control.getBoundingClientRect(), b = transcript.getBoundingClientRect()
    const hit = document.elementFromPoint(a.x + a.width / 2, a.y + a.height / 2)
    const rect = value => ({ x: value.x, y: value.y, width: value.width, height: value.height, right: value.right, bottom: value.bottom })
    const visibleHeight = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
    return { focusedInside: true, control: rect(a), transcript: rect(b), oversizedField: a.height > b.height, visibleHeight, maximalVisibleHeight: Math.min(a.height, b.height), maximallyVisible: visibleHeight >= Math.min(a.height, b.height) - 1 && a.left >= b.left - 1 && a.right <= b.right + 1, fullyVisible: a.top >= b.top - 1 && a.bottom <= b.bottom + 1 && a.left >= b.left - 1 && a.right <= b.right + 1, centerHitsControl: hit === control || control.contains(hit), hitTag: hit?.tagName, hitClass: hit?.getAttribute('class'), text: control.innerText, elapsedMs: 400 }
  })
}

async function wheelToHistory(t) {
  const messages = t.s.page.locator('.creative-messages')
  await messages.hover()
  await t.s.page.mouse.wheel(0, -20000)
  await waitFor(async () => { const value = await messages.evaluate(node => ({ top: node.scrollTop, maximum: node.scrollHeight - node.clientHeight })); return value.top < 2 && value.maximum > 100 }, 'real wheel reaches genuine earlier history')
  await t.s.page.locator('.creative-pending-shortcut').waitFor({ state: 'visible' })
}

async function observePending({ t, owner, original, title, card }) {
  const layouts = [], page = t.s.page
  await t.check('R02-actual-original-review-object-and-verdict-controls', async () => {
    const text = await card.innerText()
    assert(text.includes(title), 'Original review must identify the actual native object or decision')
    if (original.id.startsWith('tool-approval-')) {
      assert(/保存创作文档|Save a creative document/u.test(await card.locator('.creative-review-summary').first().innerText()), 'Review must state the actual native document effect')
      assert(await button(card, rx('批准此次操作', 'Approve action')).isVisible())
      assert(await button(card, rx('拒绝此次操作', 'Reject action')).isVisible())
      assert.equal((await t.s.snapshot()).documents.filter(row => row.value.title === title).length, 0)
    }
    return { owner, original, title, text, actualOriginalControls: true, boundary: 'Actual pending original request before any verdict. Native write has not occurred; verdict and later native execution are separate facts.' }
  })
  for (const theme of ['dark', 'light']) for (const language of ['zh', 'en']) {
    await t.s.setSize(1280, 820)
    await t.s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(1))
    await native.openSettings(t, 'general')
    await t.s.click(button(page, rx('选择界面主题', 'Select appearance theme')), 'choose actual locator verification theme')
    await t.s.click(page.getByRole('option', { name: theme === 'dark' ? rx('深色', 'Dark') : rx('浅色', 'Light'), exact: true }), 'persist actual theme')
    await page.keyboard.press('Escape')
    await t.s.click(button(page, rx('选择界面语言', 'Select interface language')), 'choose actual locator verification language')
    await t.s.click(page.getByRole('option', { name: language === 'zh' ? '中文' : 'English', exact: true }), 'persist actual language')
    await page.keyboard.press('Escape')
    await native.closeSettings(t)
    for (const [width, height, zoom] of [[1280, 820, 1], [800, 640, 1.25]]) {
      await t.s.setSize(width, height)
      await t.s.app.evaluate(({ BrowserWindow }, zoom) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(zoom), zoom)
      for (const entrance of ['dock', 'activity']) {
        await t.check(`R03-actual-control-viewport-stable-${original.id}-${theme}-${language}-${width}-${entrance}`, async () => {
          await wheelToHistory(t)
          const locator = entrance === 'dock' ? page.locator('.creative-pending-shortcut') : page.locator(`.creative-turn-tools[data-turn-id="${original.turnId}"] .creative-execution-attention`)
          // The execution attention can be outside the viewport in long history;
          // Playwright scrolls the real control into view before native click.
          const activity = page.locator('.creative-execution-attention').filter({ hasText: /查看待办|View requests/u })
          await t.s.click(entrance === 'dock' ? locator : activity.last(), 'locate the original pending control through its actual ' + entrance + ' entrance')
          const geometry = await settledTarget(t, card)
          assert(geometry.focusedInside && geometry.maximallyVisible && geometry.centerHitsControl, JSON.stringify(geometry))
          assert.equal(await page.locator(`[data-review-id="${original.id}"]`).count(), 1)
          const current = await ready(t, owner)
          assert.equal(current.queue.length, 3)
          await t.capture(`r2-locator-${original.id.slice(-12)}-${theme}-${language}-${width}-${entrance}`)
          const value = { theme, language, width, height, zoom, entrance, original, geometry, realQueueCount: 3, stableAfterMs: 400 }
          layouts.push(value)
          return value
        })
      }
    }
  }
  t.report.locatorCurrentPackage ??= []
  t.report.locatorCurrentPackage.push({ owner, original, layouts })
  t.save()
}

async function run(t) {
  for (const kind of ['approval', 'decision']) await recovery.runStopPending(t, { kind, prepareConversation, beforeReviewDispatch, observePending })
  return t.report.locatorCurrentPackage
}

module.exports = { run, prepareConversation, beforeReviewDispatch, observePending, settledTarget }
