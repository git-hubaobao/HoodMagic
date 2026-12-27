'use strict'

// In a fresh package with no model configured, only the model should block
// sending. Verify that the built-in agent never enters an installation state.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const root = path.resolve(__dirname, '..')
const labels = {
  assistant: /^(创作助手|Creative Assistant)$/u, close: /^(关闭|Close)$/u,
  request: /^(创作需求|Creative request)$/u, send: /^(发送|Send)$/u,
  install: /^(安装助手环境|Install assistant environment)$/u,
  repair: /^(修复助手环境|Repair assistant environment)$/u,
  cancel: /^(取消安装|Cancel installation)$/u,
}
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const composer = t => t.s.page.getByTestId('creative-composer')
const card = t => t.s.page.locator('.creative-readiness')
const state = async t => (await t.api({ type: 'readiness', ...t.report.identity })).result
const session = async (t, id) => (await t.s.snapshot()).sessions.find(value => value.id === id)
function inside(parent, file) {
  const rel = path.relative(path.resolve(parent), path.resolve(file))
  assert(rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel), 'Fixture must stay inside ' + parent)
}
function owned(t) {
  inside(path.join(root, 'tmp/creative-runtime'), t.media.temporary)
  inside(t.media.temporary, t.media.profile); inside(t.media.temporary, t.media.fixtureFile)
  assert.equal(path.resolve(t.s.profile), path.resolve(t.media.profile))
  const directory = path.join(t.media.profile, 'video-tool/creative/environment')
  inside(t.media.profile, directory)
  return directory
}
async function setLanguage(t, language) {
  const p = t.s.page
  await p.keyboard.press('Escape')
  await t.s.click(p.locator('.app-settings-button'), 'ordinary Settings for readiness ' + language)
  const modal = p.locator('.settings-modal'); await modal.waitFor()
  await t.s.click(button(modal.locator('.settings-nav'), /^(通用|General)$/u), 'General settings')
  const select = button(modal, /^(选择界面语言|Select interface language)$/u)
  if (await select.getAttribute('data-value') !== language) {
    await t.s.click(select, 'actual interface language menu')
    await t.s.click(p.getByRole('option', { name: language === 'zh' ? '中文' : 'English', exact: true }), 'actual interface language ' + language)
    await p.keyboard.press('Escape')
  }
  await waitFor(async () => (await p.evaluate(() => window.videoTool.getSettings())).interfaceLanguage === language, 'persisted readiness language')
  await t.s.click(button(modal, labels.close).first(), 'return to readiness draft')
  await modal.waitFor({ state: 'hidden' }); await p.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
}
async function select(t, id) {
  const p = t.s.page, row = p.locator(`[data-testid="creative-session-row"][data-session-id="${id}"]`)
  if (!await row.isVisible()) await t.s.click(p.locator('.creative-tree-toggle'), 'open projects and chats')
  await t.s.click(row, 'return to exact draft session ' + id)
  await waitFor(async () => await composer(t).getAttribute('data-session-id') === id, 'original session selected')
}
async function assertDraft(t) {
  const expected = t.report.readinessFaults.draft
  assert.equal(await t.s.page.getByRole('textbox', { name: labels.request, exact: true }).inputValue(), expected)
  assert.equal((await session(t, t.report.identity.sessionId)).value.draft, expected)
  assert.equal(await t.s.modelRequestCount(), t.report.readinessFaults.modelRequestsBefore)
}
async function run(t) {
  assert(t?.s?.page && t?.s?.app && !t.report.identity, 'Use a fresh, isolated profile.')
  const environment = owned(t)
  const engines = require('./lib/native-engines.cjs').verifyNativeBuild(root, { resources:path.join(root,'apps/video-tool/release/win-unpacked/resources') })
  const token = randomUUID().slice(0, 8)
  const facts = { status: 'Unrun', startedAt: new Date().toISOString(), token, environment,
    boundary:'Packaged Main with no configured model. No runtime installation or model requests.',
    draft:'保留未配置模型的草稿 ' + token, modelRequestsBefore:await t.s.modelRequestCount(), languages:[], engines,
  }
  t.report.readinessFaults = facts; t.save()
  try {
    await t.check('A01-A02-A04-model-missing-readonly-bilingual-and-durable-draft', async () => {
      assert.equal((await t.s.snapshot()).projects.length, 0, 'Fresh profile must start empty')
      assert.equal(fs.existsSync(environment), false)
      await t.s.click(t.s.page.locator('.app-navigation-rail').getByRole('button', { name: labels.assistant, exact: true }), 'actual assistant in fresh fault profile')
      await t.s.click(button(t.s.page, /^(新建项目|New project)$/u), 'new readiness project')
      await t.s.page.getByRole('textbox', { name: /^(项目名称|Project name)$/u, exact: true }).fill('UX runtime readiness ' + token)
      await t.s.click(button(t.s.page, /^(建立项目|Create project)$/u), 'create readiness project')
      await composer(t).waitFor()
      const snapshot = await t.s.snapshot(), project = snapshot.projects.find(item => item.value.title === 'UX runtime readiness ' + token)
      const primary = snapshot.sessions.find(item => item.projectId === project.id && item.value.role === 'primary')
      assert(primary); t.report.identity = { projectId: project.id, sessionId: primary.id }; facts.identity = { ...t.report.identity }
      await t.s.page.getByRole('textbox', { name: labels.request, exact: true }).fill(facts.draft)
      await t.s.click(button(t.s.page.locator('.creative-header'), /^(新会话|New chat)$/u), 'native navigation save barrier for fault draft')
      await waitFor(async () => (await session(t, primary.id)).value.draft === facts.draft, 'durable offline draft')
      await select(t, primary.id)
      for (const language of ['zh', 'en']) {
        await setLanguage(t, language)
        const readiness = await state(t)
        assert.equal(readiness.runtime.state,'ready')
        assert.equal(readiness.runtime.source,'bundled')
        assert.equal(readiness.runtime.version,engines.version)
        assert.equal(readiness.canSubmit,false)
        assert(readiness.blockers.some(item => item.scope === 'model'))
        for (const label of [labels.install, labels.repair, labels.cancel]) {
          assert.equal(await button(card(t),label).count(),0)
        }
        assert.equal(await button(composer(t),labels.send).isDisabled(),true)
        assert.equal(fs.existsSync(environment), false)
        await assertDraft(t)
        await t.capture('native-agent-no-model-' + language)
        facts.languages.push(language)
      }
      await setLanguage(t,'zh')
      return {engine:engines.version, modelRequests:0, durableDraft:true}
    })
    facts.status = 'Passed'
    return facts
  } catch (error) {
    facts.status = 'Failed'
    facts.error = String(error.message ?? error)
    throw error
  } finally { t.save() }
}
module.exports = { run }
