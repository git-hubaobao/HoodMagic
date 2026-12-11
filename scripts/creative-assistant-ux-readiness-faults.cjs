'use strict'

// The root caller creates and owns the sole packaged App. Faults are limited to
// the exact managed archive route and this fresh task-owned profile. No product
// API is replaced: visible controls and public Main calls run the installation.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const root = path.resolve(__dirname, '..')
const version = '1.19.5'
const archivePath = '/anomalyco/opencode/releases/download/v1.19.5/opencode-windows-x64.zip'
const archiveSha256 = '09a6e693157f0887e504f2cf4357a8cbddc5ead5d0dffb9a269dcc47c48640f5'
const executableSha256 = 'd7b473388cb62555970e400ce54cdfb6d6573608beea6f8fdf382cd1a698a3fa'
const labels = {
  assistant: /^(创作助手|Creative Assistant)$/u, close: /^(关闭|Close)$/u,
  request: /^(创作需求|Creative request)$/u, send: /^(发送|Send)$/u,
  install: /^(安装助手环境|Install assistant environment)$/u,
  repair: /^(修复助手环境|Repair assistant environment)$/u,
  cancel: /^(取消安装|Cancel installation)$/u,
}
const messages = {
  runtime_missing: ['请先安装助手环境，草稿已保留。', 'Install the assistant environment first. Your draft is preserved.'],
  runtime_corrupt: ['助手环境校验失败，请修复安装。', 'Assistant environment verification failed. Repair the installation.'],
  runtime_network_failed: ['下载连接失败，请检查网络后重试安装。', 'The download connection failed. Check the network and retry installation.'],
  runtime_install_cancelled: ['已取消安装，草稿已保留。', 'Installation cancelled. Your draft is preserved.'],
}
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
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
function archiveRoutes() {
  const route = (requestIndex, value) => ({ host: 'github.com', path: archivePath, method: 'GET', requestIndex, ...value })
  const badArchive = { contentType: 'application/zip', base64: Buffer.from('HoodMagic owned readiness fixture: invalid archive bytes').toString('base64') }
  return [
    route(1, { status: 503, json: { fixture: 'managed-runtime-download-unavailable' } }),
    route(2, { status: 503, json: { fixture: 'managed-runtime-download-unavailable' } }),
    route(3, badArchive), route(4, badArchive),
    route(5, { ...badArchive, delayMs: 10000 }),
    route(6, { ...badArchive, delayMs: 10000 }),
  ]
}
function archiveRequests(t) {
  const fixture = JSON.parse(fs.readFileSync(t.media.fixtureFile, 'utf8'))
  inside(path.join(root, 'output/creative-assistant-ux-2026-11-09'), fixture.logPath)
  if (!fs.existsSync(fixture.logPath)) return []
  return fs.readFileSync(fixture.logPath, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(row => row.host === 'github.com' && row.path === archivePath && row.method === 'GET')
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
async function assertClassification(t, code, language, expectedState, { alert = false } = {}) {
  const readiness = await waitFor(async () => { const value = await state(t); return value.runtime.state === expectedState && value.blockers.some(item => item.code === code) && value }, code + ' production readiness')
  const detail = readiness.blockers.find(item => item.code === code)
  assert.equal(detail.scope, 'runtime'); assert.equal(detail.action, 'install_runtime')
  assert.equal(detail.messageZh, messages[code][0]); assert.equal(detail.messageEn, messages[code][1])
  assert(!readiness.blockers.some(item => item.scope === 'model' && /runtime|download|archive/u.test(item.code)))
  await waitFor(async () => await card(t).getAttribute('data-runtime-state') === expectedState, code + ' visible state')
  const expected = messages[code][language === 'zh' ? 0 : 1]
  await card(t).getByText(expected, { exact: true }).waitFor()
  if (alert) await waitFor(async () => await t.s.page.locator('.creative-error').count() && (await t.s.page.locator('.creative-error').innerText()).includes(expected), code + ' readable error alert')
  const visible = await t.s.page.locator('.creative-conversation').innerText()
  assert(!/Error invoking remote method|opencode_archive_hash_mismatch|opencode_download_failed:|ipcRenderer|Error:.*hoodmagic:/u.test(visible), 'Raw IPC/runtime errors must not enter the conversation')
  await assertDraft(t)
  return { runtime: readiness.runtime, blocker: detail, visibleMessage: expected }
}
async function install(t, expectedIndex) {
  const before = archiveRequests(t).length
  assert.equal(before, expectedIndex - 1)
  const current = await state(t)
  await t.s.click(button(card(t), current.runtime.state === 'missing' ? labels.install : labels.repair), 'explicit actual managed runtime install attempt ' + expectedIndex)
  await waitFor(() => archiveRequests(t).length === expectedIndex, 'archive request ' + expectedIndex)
  return before
}
async function run(t) {
  assert(t?.s?.page && t?.s?.app && !t.report.identity, 'Use a fresh fault context, not the normal acceptance profile.')
  const environment = owned(t), transport = JSON.parse(fs.readFileSync(t.media.fixtureFile, 'utf8'))
  assert.equal(transport.opencodeArchiveFile, undefined)
  assert.deepEqual(transport.routes.filter(row => row.host === 'github.com'), archiveRoutes())
  const token = randomUUID().slice(0, 8)
  const facts = { status: 'Unrun', startedAt: new Date().toISOString(), token, environment,
    boundary: 'Actual packaged UI, public production Main/preload/SQLite/managed installer. Download 503, invalid archive bytes and abort-aware delay are exact-URL providerChain transport fixtures; not real external network failures. Damaged installation is a deliberately partial installation in this fresh task-owned profile. Zero model, paid media, OAuth or private tool configuration calls.',
    draft: '保留安装故障草稿 ' + token + '：先写脚本，再制作分镜。', modelRequestsBefore: await t.s.modelRequestCount(), classifications: [],
    realNetworkFailure: 'Unrun', physicalOperatingSystemDownload: 'Unrun', restartedRecovery: 'Unrun',
  }
  t.report.readinessFaults = facts; t.save()
  try {
    await t.check('A01-A02-A04-runtime-missing-readonly-bilingual-and-durable-draft', async () => {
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
      await waitFor(async () => (await session(t, primary.id)).value.draft === facts.draft, 'durable pre-install draft')
      await select(t, primary.id)
      for (const language of ['zh', 'en']) {
        await setLanguage(t, language)
        const result = await assertClassification(t, 'runtime_missing', language, 'missing')
        assert.equal(await button(composer(t), labels.send).isDisabled(), true)
        assert.equal(await button(card(t), labels.install).count(), 1)
        assert.equal(archiveRequests(t).length, 0); assert.equal(fs.existsSync(environment), false)
        facts.classifications.push({ scenario: 'missing', language, ...result })
        await t.capture('readiness-missing-' + language)
      }
      return { identity: facts.identity, passiveArchiveRequests: 0, passiveModelRequests: 0, draft: facts.draft, languages: ['zh', 'en'] }
    })
    await t.check('A02-damaged-managed-installation-bilingual-distinct-from-model', async () => {
      const target = path.join(environment, version); inside(environment, target)
      assert.equal(fs.existsSync(target), false); fs.mkdirSync(target, { recursive: true })
      fs.writeFileSync(path.join(target, 'installation.json'), JSON.stringify({ version, executableSha256 }))
      fs.writeFileSync(path.join(target, 'opencode.exe'), 'owned damaged runtime fixture ' + token)
      facts.damagedFixture = { target, manifestSha256: hash(path.join(target, 'installation.json')), executableSha256: hash(path.join(target, 'opencode.exe')) }; t.save()
      for (const language of ['zh', 'en']) {
        await setLanguage(t, language)
        const result = await assertClassification(t, 'runtime_corrupt', language, 'corrupt')
        assert.equal(await button(card(t), labels.repair).count(), 1)
        facts.classifications.push({ scenario: 'damaged-installation', language, ...result })
        await t.capture('readiness-damaged-' + language)
      }
      assert.equal(archiveRequests(t).length, 0)
      return { damagedFixture: facts.damagedFixture, classification: 'runtime_corrupt', languages: ['zh', 'en'], automaticDownloads: 0 }
    })
    for (const [language, index] of [['zh', 1], ['en', 2]]) await t.check('A02-download-503-runtime-network-classification-' + language, async () => {
      await setLanguage(t, language); await install(t, index)
      const result = await assertClassification(t, 'runtime_network_failed', language, 'failed', { alert: true })
      facts.classifications.push({ scenario: 'download-503-fixture', language, ...result })
      await t.capture('readiness-download-failed-' + language)
      return { ...result, fixtureHttpStatus: 503, requestIndex: index, preservedDraft: facts.draft, realNetwork: 'Unrun' }
    })
    for (const [language, index] of [['zh', 3], ['en', 4]]) await t.check('A02-download-hash-verification-classification-' + language, async () => {
      await setLanguage(t, language); await install(t, index)
      const result = await assertClassification(t, 'runtime_corrupt', language, 'corrupt', { alert: true })
      facts.classifications.push({ scenario: 'download-hash-fixture', language, ...result })
      await t.capture('readiness-hash-failed-' + language)
      return { ...result, requestIndex: index, nativeInstallerHashRejected: true, preservedDraft: facts.draft }
    })
    await t.check('A03-single-managed-installation-duplicate-public-request-and-ui-cancel', async () => {
      await setLanguage(t, 'zh'); await install(t, 5)
      await waitFor(async () => { const value = await state(t); return value.runtime.state === 'installing' && value.runtime.phase === 'downloading' }, 'real held downloading installation')
      // Start a second genuine public Main request while the visible first one
      // awaits download. Neither the API nor its response is replaced.
      await t.s.page.evaluate(() => {
        window.__hoodmagicReadinessDuplicate = { settled: false }
        void window.videoTool.creative({ type: 'runtimeCheck', install: true }).then(response => { window.__hoodmagicReadinessDuplicate = { settled: true, response } }, error => {
          // contextBridge preserves the product envelope in Error.message.
          const prefix = 'hoodmagic_creative_error:'
          let detail = error.assistantError
          if (!detail && typeof error.message === 'string' && error.message.startsWith(prefix)) { try { detail = JSON.parse(error.message.slice(prefix.length)) } catch {} }
          window.__hoodmagicReadinessDuplicate = { settled: true, error: detail ?? { message: String(error) } }
        })
      })
      const orderedRead = (await t.api({ type: 'runtimeCheck' })).result
      assert.equal(orderedRead.state, 'installing', 'A following read-only Main request observes the shared in-flight installation')
      await t.s.page.locator('.creative-readiness[data-runtime-state="installing"]').waitFor()
      assert.equal(archiveRequests(t).length, 5)
      assert.equal(await t.s.page.evaluate(() => window.__hoodmagicReadinessDuplicate.settled), false)
      await t.capture('readiness-one-install-two-callers')
      await t.s.click(button(card(t), labels.cancel), 'actual UI cancellation of shared managed install')
      await waitFor(() => t.s.page.evaluate(() => window.__hoodmagicReadinessDuplicate.settled), 'duplicate genuine request settles after cancel')
      const duplicate = await t.s.page.evaluate(() => { const value = window.__hoodmagicReadinessDuplicate; delete window.__hoodmagicReadinessDuplicate; return value })
      assert.equal(duplicate.error.code, 'runtime_install_cancelled'); assert.equal(duplicate.error.scope, 'runtime')
      assert.equal(archiveRequests(t).length, 5, 'Duplicate calls must share a single download')
      const classifications = []
      for (const language of ['zh', 'en']) {
        await setLanguage(t, language)
        classifications.push(await assertClassification(t, 'runtime_install_cancelled', language, 'failed'))
        await t.capture('readiness-cancelled-' + language)
      }
      const staging = fs.readdirSync(environment).filter(name => name.startsWith('.install-'))
      assert.equal(staging.length, 0, 'Cancelled own staging must be removed')
      facts.cancel = { duplicatePublicRequest: duplicate, orderedRead, archiveRequests: 1, classifications, stagingAfterCancel: staging }
      return facts.cancel
    })
    facts.status = 'Passed'; facts.finishedAt = new Date().toISOString(); t.save(); return facts
  } catch (error) { facts.status = 'Failed'; facts.error = String(error.stack ?? error); t.save(); throw error }
}

// Root supplies the lifecycle callback and remains the sole owner of App close /
// launch. The existing abort-aware fixture hold is 10s, so this function invokes
// the callback immediately after observing downloading, without a tool roundtrip.
async function interruptAndVerify(t, restart) {
  assert.equal(typeof restart, 'function', 'Root must supply its own close/launch callback')
  const facts = t.report.readinessFaults; assert.equal(facts?.status, 'Passed')
  owned(t)
  const before = await t.s.modelRequestCount()
  await t.check('A03-interrupted-install-restart-and-official-managed-repair', async () => {
    await setLanguage(t, 'zh'); await assertDraft(t)
    const source = path.join(root, 'tmp/creative-runtime/opencode-windows-x64.zip')
    assert.equal(hash(source), archiveSha256, 'Repair source must be the exact official pinned archive')
    await install(t, 6)
    await waitFor(async () => { const value = await state(t); return value.runtime.state === 'installing' && value.runtime.phase === 'downloading' }, 'installation is active before root restart')
    const interrupted = { at: new Date().toISOString(), readiness: await state(t), requests: archiveRequests(t), directories: fs.readdirSync(facts.environment) }
    assert(interrupted.directories.some(name => name.startsWith('.install-' + version + '-')))
    // Captured in-memory routes keep the current attempt held. Only the next
    // launch reads this exact own fixture and preverified archive special case.
    const fixture = JSON.parse(fs.readFileSync(t.media.fixtureFile, 'utf8'))
    fixture.routes = fixture.routes.filter(row => !(row.host === 'github.com' && row.path === archivePath))
    // The production test transport resolves only hosts declared by an exact
    // route before its pinned-archive special fetch runs. Keep that declaration
    // without serving a generic download or permitting any other network URL.
    fixture.routes.push({ host: 'github.com', path: archivePath, method: 'GET', requestIndex: 9999, status: 503, json: { fixture: 'pinned-archive-dns-declaration-only' } })
    fixture.opencodeArchiveFile = source
    fs.writeFileSync(t.media.fixtureFile, JSON.stringify(fixture, null, 2))
    facts.interrupted = interrupted; t.save()
    await restart()
    const p = t.s.page
    await t.s.click(p.locator('.app-navigation-rail').getByRole('button', { name: labels.assistant, exact: true }), 'root-restarted assistant with original fault profile')
    await p.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
    await select(t, facts.identity.sessionId)
    const recovered = await state(t)
    assert.equal(recovered.runtime.state, 'corrupt', 'Restart must inspect the existing partial installation; it must not imply success')
    assert.equal(archiveRequests(t).length, 6, 'Restart must not automatically resume a download')
    assert.equal(await t.s.modelRequestCount(), before); await assertDraft(t)
    await t.capture('readiness-restart-preserved-draft')
    await t.s.click(button(card(t), labels.repair), 'explicit managed repair after interrupted installation')
    await waitFor(async () => (await state(t)).runtime.state === 'ready', 'official pinned managed repair', 60000)
    const repairedReadiness = await state(t)
    if (repairedReadiness.model.state === 'ready' && !repairedReadiness.blockers.some(item => item.scope === 'runtime' || item.scope === 'model')) {
      await waitFor(async () => await card(t).count() === 0, 'completed setup removes its readiness card')
    } else {
      await waitFor(async () => await card(t).getAttribute('data-runtime-state') === 'ready', 'visible repaired runtime while model setup remains')
    }
    const target = path.join(facts.environment, version)
    assert.equal(hash(path.join(target, 'opencode.exe')), executableSha256)
    const manifest = JSON.parse(fs.readFileSync(path.join(target, 'installation.json'), 'utf8'))
    assert.equal(manifest.version, version); assert.equal(manifest.executableSha256, executableSha256)
    assert.equal(fs.readdirSync(facts.environment).filter(name => name === version).length, 1)
    const requests = archiveRequests(t), repairs = requests.filter(row => row.pinnedRuntimeArchive)
    assert.equal(requests.length, 7); assert.equal(repairs.length, 1); assert.equal(repairs[0].sha256, archiveSha256)
    await assertDraft(t); await t.capture('readiness-official-repair-draft-preserved')
    facts.restartedRecovery = 'Passed'; facts.restart = { interrupted, recovered, repaired: await state(t), manifest, archiveRequests: requests, executableSha256, oldInterruptedStaging: fs.readdirSync(facts.environment).filter(name => name.startsWith('.install-')),
      boundary: 'Root-controlled packaged App restart; explicit production managed repair using the preverified official archive through local transport. Retained stale staging is isolated and is not an installed runtime.' }
    t.save(); return facts.restart
  })
  return facts
}

module.exports = { archiveRoutes, run, interruptAndVerify }
