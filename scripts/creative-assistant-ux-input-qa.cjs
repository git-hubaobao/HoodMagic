'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const field = t => t.s.page.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true })
const selected = t => t.s.page.getByTestId('creative-composer').getAttribute('data-session-id')
const session = async (t, id) => (await t.s.snapshot()).sessions.find(value => value.id === id)
async function select(t, id) {
  const item = await session(t, id), p = t.s.page
  const project = p.locator(`[data-testid="creative-project-row"][data-project-id="${item.projectId}"]`)
  if (await project.getAttribute('aria-pressed') !== 'true') await project.click()
  await p.locator(`[data-testid="creative-session-row"][data-session-id="${id}"]`).click()
  await waitFor(async () => await selected(t) === id, 'exact input QA session')
}
async function run(t, { sessionId, realWindowsIme, navigation = true, clipboard = true }) {
  const p = t.s.page, facts = { ...t.report.inputQa, sessionId, ...(realWindowsIme ? { realWindowsIme } : {}), paths: [], submissions: [] }
  await select(t, sessionId)
  if (realWindowsIme) await t.check('B04-C02-real-Windows-IME-candidate-and-session-save-barrier', async () => {
    assert(realWindowsIme.events.some(e => e.type === 'compositionstart' && e.trusted))
    assert(realWindowsIme.events.some(e => e.type === 'input' && e.isComposing && e.trusted))
    assert.equal(realWindowsIme.candidateSpaceValue, '你')
    assert.equal(realWindowsIme.enterValue, 'UX_TEXT IME ni')
    assert.equal(realWindowsIme.requestsBefore, realWindowsIme.requestsAfter)
    assert.equal((await session(t, sessionId)).value.draft, 'UX_TEXT IME nin')
    assert.equal(await field(t).inputValue(), 'UX_TEXT IME nin')
    await t.capture('final2-real-Windows-IME-durable-draft')
    return { ...realWindowsIme, persistedAfterCandidateNavigation: 'UX_TEXT IME nin', boundary: 'Windows Computer Use SendInput with actual Microsoft Chinese candidate UI and trusted composition/input events. No dispatchEvent composition was used for this check.' }
  })
  if (navigation) await t.check('B04-packaged-draft-project-session-settings-and-panel-navigation', async () => {
    const text = '保留草稿：项目／会话／设置／关闭面板。\nSecond line remains exact.'
    const restored = path => waitFor(async () => await field(t).inputValue() === text, 'exact visible draft restored after ' + path, 3000)
    await field(t).fill(text)
    await select(t, t.report.identity.sessionId)
    await select(t, sessionId)
    await restored('session'); facts.paths.push('session')
    const other = (await t.s.snapshot()).projects.find(item => item.id !== t.report.identity.projectId && item.value.lifecycle === 'active')
    assert(other)
    await p.locator(`[data-testid="creative-project-row"][data-project-id="${other.id}"]`).click()
    await waitFor(async () => (await session(t, sessionId)).value.draft === text, 'project navigation durable draft')
    await select(t, sessionId); await restored('project'); facts.paths.push('project')
    await p.locator('.app-settings-button').click(); await p.locator('.settings-modal').waitFor()
    await p.locator('.settings-modal').getByRole('button', { name: /^(关闭|Close)$/u, exact: true }).first().click()
    await p.locator('.settings-modal').waitFor({ state: 'hidden' })
    await restored('settings-return'); facts.paths.push('settings-return')
    await p.locator('.app-navigation-rail').getByRole('button', { name: /^(工作台|Workbench)$/u, exact: true }).click()
    await p.locator('.app-navigation-rail').getByRole('button', { name: /^(创作助手|Creative Assistant)$/u, exact: true }).click()
    await select(t, sessionId); await restored('workspace-panel-leave-return'); facts.paths.push('workspace-panel-leave-return')
    await p.locator('.creative-header').getByRole('button', { name: /^(查看成果|成果|View results|Results)$/u }).click()
    const context = p.locator('.creative-context'); await context.waitFor()
    await context.getByRole('button', { name: /^(关闭|Close)$/u, exact: true }).first().click()
    await restored('context-close'); facts.paths.push('context-close')
    return { exactDraft: text, paths: facts.paths, boundary: 'Actual packaged navigation and Main draft persistence. Active Windows composition plus session navigation is the preceding check; remaining IME leave paths have independent Renderer barrier tests.' }
  })
  if (clipboard) await t.check('C02-packaged-real-clipboard-multiline-and-send-shortcuts', async () => {
    const text = 'UX_TEXT Clipboard first line\n第二行：保留换行与中文。', before = await t.s.modelRequestCount()
    const oldClipboard = await t.s.app.evaluate(({ clipboard }) => clipboard.readText())
    try {
      await field(t).fill('')
      await t.s.app.evaluate(({ clipboard }, value) => clipboard.writeText(value), text)
      await field(t).focus(); await p.keyboard.press('Control+V')
      await waitFor(async () => await field(t).inputValue() === text, 'real OS clipboard multiline paste')
      assert.equal(await t.s.modelRequestCount(), before)
      await p.keyboard.press('Shift+Enter')
      assert.equal(await field(t).inputValue(), text + '\n')
      assert.equal(await t.s.modelRequestCount(), before)
      for (const [key, input] of [['Control+Enter', text + '\n'], ['Enter', 'UX_TEXT Ordinary Enter submits exactly once.']]) {
        if (key === 'Enter') await field(t).fill(input)
        const count = (await session(t, sessionId)).value.messages.filter(message => message.role === 'user').length
        await field(t).press(key)
        const user = await waitFor(async () => {
          const values = (await session(t, sessionId)).value.messages.filter(message => message.role === 'user')
          return values.length === count + 1 && values.at(-1)
        }, 'one admitted keyboard input')
        assert.equal(user.text, input)
        await waitFor(async () => (await t.api({ type: 'readiness', sessionId })).result.run.state === 'completed', 'official runtime keyboard reply', 60000)
        const current = await session(t, sessionId)
        assert.equal(current.value.messages.filter(message => message.role === 'user').length, count + 1)
        assert.equal(current.value.messages.filter(message => message.role === 'assistant' && message.turnId === user.turnId).length, 1)
        assert.equal(await field(t).inputValue(), '')
        facts.submissions.push({ key, turnId: user.turnId, userText: user.text, oneUserMessage: true, oneFinal: true })
      }
      return { pastedText: text, shiftEnter: 'newline-only', submissions: facts.submissions, requestsBefore: before, requestsAfter: await t.s.modelRequestCount(), paidRequests: 0, clipboardRestored: true }
    } finally { await t.s.app.evaluate(({ clipboard }, value) => clipboard.writeText(value), oldClipboard) }
  })
  t.report.inputQa = facts; t.save()
  fs.writeFileSync(path.join(t.output, 'input-ime-and-clipboard-' + t.report.packageIdentity.asarSha256.slice(0, 12) + '.json'), JSON.stringify(facts, null, 2))
  return facts
}
module.exports = { run }
