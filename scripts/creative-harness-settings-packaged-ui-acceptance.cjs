'use strict'

// Reuses the caller's unique packaged App and fresh isolated profile. Settings
// mutations only use visible UI controls. Main/API/file probes below are reads.
// The caller prepares the hash-pinned official ZIP test transport before launch.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { captureNativeWindow } = require('./creative-harness-native-window-capture.cjs')
const root = path.resolve(__dirname, '..')
const pinned = {
  version: '1.19.5', commit: '810c0eba1a7348036f8bdf61e6632d0c36c6876c',
  zipSha256: '09a6e693157f0887e504f2cf4357a8cbddc5ead5d0dffb9a269dcc47c48640f5',
  exeSha256: 'd7b473388cb62555970e400ce54cdfb6d6573608beea6f8fdf382cd1a698a3fa',
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const sha256 = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const labels = {
  assistant: /^(创作助手|Creative Assistant)$/u, animation: /^(动画环境|Animation environment)$/u,
  general: /^(通用|General)$/u, save: /^(保存|Save)$/u,
  checkRuntime: /^(检查 OpenCode 运行时|Check OpenCode runtime)$/u,
  install: /^(安装固定版本 1\.19\.5|Install pinned 1\.19\.5)$/u,
  testModel: /^(测试模型工具能力|Test model tools)$/u,
  checkAnimation: /^(检查动画环境|Check animation environment)$/u,
  repair: /^(修复内置动画环境|Repair bundled environment)$/u,
  logs: /^(查看环境日志|View environment logs)$/u,
}
function requireWithin(parent, file, label) {
  const relative = path.relative(path.resolve(parent), path.resolve(file))
  assert(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), label + ' must remain inside ' + parent)
}
async function waitFor(read, label, timeout = 90000) {
  const until = Date.now() + timeout
  while (Date.now() < until) { const value = await read(); if (value) return value; await delay(80) }
  throw Error('Timeout: ' + label)
}

async function runCreativeHarnessSettingsPackagedAcceptance({ s, modelId, output = path.join(s.output, 'settings') }) {
  assert(s?.app && s?.page && s?.profile, 'Reuse the caller unique packaged App and isolated profile.')
  requireWithin(path.join(root, 'output/creative-harness'), output, 'Settings evidence')
  fs.mkdirSync(output, { recursive: true })
  const report = { status: 'Running', startedAt: new Date().toISOString(), modelId, pinned,
    evidenceClass: 'Caller unique packaged Windows App / actual Settings UI / production Main, preload and persistence / official OpenCode ZIP via explicit local test transport',
    businessPublicApiWrites: 0, paidRequests: 0, realExternalModel: 'Unrun', realMediaSupplier: 'Unrun',
    checks: [], actions: [], captures: [], modelToolsButtonClicks: 0 }
  const reportFile = path.join(output, 'settings-ui-report.json')
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const step = async (id, run) => {
    const row = { id, status: 'Running', startedAt: new Date().toISOString() }; report.checks.push(row); save()
    try { Object.assign(row, await run()); row.status = 'Passed' }
    catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); report.failedStep = id; throw error }
    finally { row.finishedAt = new Date().toISOString(); save() }
  }
  const click = async (locator, label) => {
    await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded(); await locator.click()
    report.actions.push({ via: 'actual UI pointer', label, at: new Date().toISOString() }); save()
  }
  const panel = () => s.page.locator('.settings-retained-section:not([hidden]) .creative-settings')
  const nav = name => s.page.locator('.settings-nav').getByRole('button', { name, exact: true })
  const button = name => panel().getByRole('button', { name, exact: true })
  const settings = async () => (await s.page.evaluate(() => window.videoTool.creative({ type: 'settings' }))).result
  const runtimeCheck = async () => (await s.page.evaluate(() => window.videoTool.creative({ type: 'runtimeCheck' }))).result
  const requestCount = () => s.modelRequestCount()
  const capture = async name => { const facts = await captureNativeWindow({ application: s.app, page: s.page, file: path.join(output, name + '.png') }); report.captures.push(facts); save(); return facts }
  const readOutput = async predicate => waitFor(async () => {
    const text = await panel().locator('output').innerText().catch(() => '')
    let value; try { value = JSON.parse(text) } catch { return false }
    return predicate(value) ? value : false
  }, 'Settings UI output for ' + report.checks.at(-1)?.id)
  const openSection = async name => { await click(nav(name), 'settings section ' + name); await panel().getByRole('heading', { name, exact: true }).waitFor() }
  const changeLanguage = async language => {
    await click(nav(labels.general), 'General settings for language ' + language)
    const control = s.page.getByRole('button', { name: /^(选择界面语言|Select interface language)$/u, exact: true })
    await control.waitFor()
    if (await control.getAttribute('data-value') !== language) {
      await click(control, 'interface language menu')
      await click(s.page.getByRole('option', { name: language === 'zh' ? '中文' : 'English', exact: true }), 'interface language ' + language)
      await s.page.keyboard.press('Escape')
    }
    await waitFor(async () => (await s.page.evaluate(() => window.videoTool.getSettings())).interfaceLanguage === language, 'language persisted by native settings UI')
  }
  let fixture, originalLanguage, opened = false, runtime, transportBefore = 0
  try {
    await step('caller-unique-package-isolation-and-official-archive-preflight', async () => {
      assert.equal(typeof modelId, 'string'); assert(modelId)
      assert.equal(typeof s.modelRequestCount, 'function', 'A local fixture request counter is required.')
      const origin = new URL(s.env?.HOODMAGIC_CREATIVE_FIXTURE_URL)
      assert(['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname), 'Only the explicit caller local model fixture is authorized.')
      requireWithin(path.join(root, 'tmp'), s.profile, 'Isolated settings profile')
      const fixtureFile = s.env?.HOODMAGIC_PROVIDER_CHAIN_FIXTURE
      assert(fixtureFile, 'Prepare explicit pinned ZIP transport before launching App.')
      requireWithin(path.join(root, 'tmp'), fixtureFile, 'Test transport fixture')
      fixture = JSON.parse(fs.readFileSync(fixtureFile, 'utf8'))
      assert(fixture.opencodeArchiveFile, 'Missing official ZIP fixture: refusing accidental external download.')
      requireWithin(path.join(root, 'tmp'), fixture.opencodeArchiveFile, 'Official ZIP test fixture')
      assert.equal(sha256(fixture.opencodeArchiveFile), pinned.zipSha256)
      transportBefore = fs.existsSync(fixture.logPath) ? fs.readFileSync(fixture.logPath, 'utf8').split(/\r?\n/u).filter(Boolean).length : 0
      const caller = await s.app.browserWindow(s.page)
      const senderId = await caller.evaluate(window => window.webContents.id)
      runtime = await s.app.evaluate(({ app, BrowserWindow }, senderId) => {
        const windows = BrowserWindow.getAllWindows().filter(window => window.webContents.getURL().includes('/renderer/index.html'))
        if (windows.length !== 1 || windows[0].webContents.id !== senderId) throw Error('Settings acceptance requires the caller sole App renderer.')
        return { packaged: app.isPackaged, executable: process.execPath, profile: app.getPath('userData'), asar: app.getAppPath(), senderId,
          explicitTestMode: process.argv.includes('--provider-chain-test'), runtimeExecutableOverride: process.env.HOODMAGIC_OPENCODE_EXE || null }
      }, senderId)
      assert(runtime.packaged && runtime.explicitTestMode)
      assert.equal(path.resolve(runtime.executable).toLowerCase(), path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe').toLowerCase())
      assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(s.profile).toLowerCase())
      assert.equal(runtime.runtimeExecutableOverride, null, 'Omit HOODMAGIC_OPENCODE_EXE so capability testing uses the newly UI-installed private binary.')
      report.runtime = { ...runtime, executableSha256: sha256(runtime.executable), asarSha256: sha256(runtime.asar) }
      originalLanguage = (await s.page.evaluate(() => window.videoTool.getSettings())).interfaceLanguage
      assert(['zh', 'en'].includes(originalLanguage))
      const catalog = await s.page.evaluate(() => window.videoTool.listProviderRuntimeCatalog())
      const selected = catalog.models.find(model => model.modelConfigId === modelId)
      assert(selected?.mediaKind === 'text' && selected.readiness === 'ready', 'The supplied local Agent model must be ready in the production catalog.')
      report.modelLabel = `${selected.display.groupLabel} · ${selected.display.modelLabel}`
      report.modelRequestsBefore = await requestCount()
      assert.equal(await s.page.locator('.settings-modal:visible').count(), 0, 'Caller must close any existing settings draft before this helper.')
      return { package: report.runtime, modelLabel: report.modelLabel, archiveSha256: pinned.zipSha256, setupOnly: true }
    })
    await step('native-global-agent-model-and-mixed-default-save-readback', async () => {
      const before = await settings(); report.settingsBefore = before
      await click(s.page.locator('.app-settings-button'), 'open Settings'); opened = true
      await openSection(labels.assistant)
      const modelControl = panel().locator('label').filter({ hasText: /^(Agent 模型|Agent model)/u }).getByRole('button')
      await click(modelControl, 'Agent model menu')
      await click(s.page.getByRole('option', { name: report.modelLabel, exact: true }), 'select supplied local Agent model')
      await s.page.keyboard.press('Escape')
      const modeControl = panel().locator('label').filter({ hasText: /^(默认创作方式|Default creation mode)/u }).getByRole('button')
      await click(modeControl, 'default creation mode menu')
      await click(s.page.getByRole('option', { name: /^(混合|Mixed)$/u, exact: true }), 'choose Mixed default')
      await s.page.keyboard.press('Escape')
      assert(await button(labels.save).isEnabled(), 'This fresh acceptance must actually change and save global settings.')
      await click(button(labels.save), 'save global Agent model and Mixed default')
      const after = await waitFor(async () => { const value = await settings(); return value.revision === before.revision + 1 && value.settings.modelId === modelId && value.settings.creationMode === 'mixed' ? value : false }, 'global settings persisted exactly one revision')
      await waitFor(async () => !await button(labels.save).isEnabled(), 'saved settings no longer dirty')
      assert.equal(await modelControl.getAttribute('data-value'), modelId)
      assert.equal(await modeControl.getAttribute('data-value'), 'mixed')
      await capture('assistant-model-mixed-saved')
      return { beforeRevision: before.revision, afterRevision: after.revision, settings: after.settings }
    })
    await step('native-runtime-check-uninstalled', async () => {
      await click(button(labels.checkRuntime), 'Check OpenCode runtime before installation')
      const ui = await readOutput(value => value.version === pinned.version && value.installed === false)
      assert.deepEqual(await runtimeCheck(), ui)
      assert.equal(await requestCount(), report.modelRequestsBefore)
      await capture('runtime-uninstalled')
      return { result: ui, modelRequests: 0 }
    })
    await step('native-install-fixed-runtime-private-hash-version-and-manifest', async () => {
      await click(button(labels.install), 'install official fixed OpenCode 1.19.5 from explicit pinned ZIP transport')
      const ui = await readOutput(value => value.version === pinned.version && value.installed === true)
      requireWithin(s.profile, ui.executablePath, 'Main-managed runtime executable')
      assert.equal(ui.sha256, pinned.exeSha256)
      assert.deepEqual(await runtimeCheck(), ui)
      const executablePath = ui.executablePath
      const manifest = JSON.parse(fs.readFileSync(path.join(path.dirname(executablePath), 'installation.json'), 'utf8'))
      assert.equal(sha256(executablePath), pinned.exeSha256)
      assert.deepEqual(manifest, { version: pinned.version, commit: pinned.commit, archiveSha256: pinned.zipSha256, executableSha256: pinned.exeSha256, license: 'MIT' })
      assert.match(fs.readFileSync(path.join(path.dirname(executablePath), 'LICENSE.txt'), 'utf8'), /MIT License/u)
      const transport = fs.readFileSync(fixture.logPath, 'utf8').split(/\r?\n/u).filter(Boolean).slice(transportBefore).map(line => JSON.parse(line)).filter(row => row.pinnedRuntimeArchive)
      assert.equal(transport.length, 1, 'Actual UI installation must fetch the official archive once through the prepared transport.')
      assert.equal(transport[0].sha256, pinned.zipSha256)
      assert.equal(await requestCount(), report.modelRequestsBefore)
      await capture('runtime-installed-private')
      report.installed = ui
      return { result: ui, manifest, transport, modelRequests: 0 }
    })
    await step('native-runtime-recheck-no-reinstall', async () => {
      await click(button(labels.checkRuntime), 'recheck installed fixed runtime')
      const ui = await readOutput(value => value.installed === true && value.sha256 === pinned.exeSha256)
      assert.deepEqual(await runtimeCheck(), ui)
      return { result: ui }
    })
    await step('native-model-tools-single-click-real-runtime-receipt-and-continuation', async () => {
      const countBefore = await requestCount()
      assert(await button(labels.testModel).isEnabled())
      report.modelToolsButtonClicks += 1; save()
      await click(button(labels.testModel), 'test model tools exactly once')
      const evidence = await readOutput(value => typeof value.id === 'string' && typeof value.toolCallCount === 'number')
      assert.equal(evidence.status, 'passed', JSON.stringify(evidence))
      assert.equal(evidence.evidenceVersion, 2)
      assert.equal(evidence.runtimeVersion, pinned.version); assert.equal(evidence.sdkVersion, pinned.version)
      assert.equal(evidence.toolCallCount, 1); assert.equal(evidence.correctNonceReturned, true); assert.equal(evidence.continuedAfterToolResult, true)
      assert.equal(evidence.returnedNonceVerified, true); assert.match(evidence.returnNonceHash, /^[a-f\d]{64}$/u); assert.notEqual(evidence.returnNonceHash, evidence.nonceHash)
      assert.match(evidence.configurationFingerprint, /\S/u); assert.match(evidence.nonceHash, /^[a-f\d]{64}$/u)
      const countAfter = await requestCount(); assert(countAfter > countBefore)
      const fixtureEvidence = await s.modelEvidence()
      const modelRequests = fixtureEvidence.requests.slice(countBefore, countAfter)
      const modelFixtureReceipts = [...new Map(modelRequests.flatMap(request => request.capabilityToolReceipts ?? []).map(receipt => [receipt.callId, receipt])).values()]
      assert.equal(modelFixtureReceipts.length, 1, 'One real Main tool receipt must be present in the follow-up model request.')
      const [receipt] = modelFixtureReceipts
      assert.equal(receipt.state, 'committed'); assert.equal(receipt.inputNonceHash, evidence.nonceHash); assert.equal(receipt.returnNonceHash, evidence.returnNonceHash)
      assert(Number.isInteger(receipt.requestIndex) && receipt.observedInRequestIndex > receipt.requestIndex)
      const reply = modelRequests.find(request => request.capabilityReplySource === 'tool_receipt' && request.emittedReturnNonceHash === evidence.returnNonceHash)
      assert(reply, 'The model fixture must generate its final reply from the real tool result, never from the prompt input nonce.')
      const modelFixtureReply = { requestIndex: reply.requestIndex, source: reply.capabilityReplySource, returnNonceHash: reply.emittedReturnNonceHash }
      assert(modelFixtureReply.requestIndex > receipt.requestIndex)
      assert.equal(report.modelToolsButtonClicks, 1)
      await capture('model-tools-native-probe')
      return { evidence, modelFixtureReceipts, modelFixtureReply, countBefore, countAfter, modelTransportRequests: countAfter - countBefore,
        buttonInvocations: 1, requestMeaning: 'One explicit settings capability-test action; the real runtime may make separate tool-call and post-receipt continuation HTTP requests.', executable: report.installed.executablePath }
    })
    await step('native-animation-environment-check-repair-and-durable-logs', async () => {
      const countBefore = await requestCount()
      await openSection(labels.animation)
      await click(button(labels.checkAnimation), 'check bundled animation environment')
      const checked = await readOutput(value => Array.isArray(value.components) && typeof value.available === 'boolean')
      assert.equal(checked.available, true, JSON.stringify(checked))
      assert(checked.components.length >= 5 && checked.components.every(row => row.status === 'available'))
      assert.match(checked.snapshot?.fingerprint || '', /^[a-f\d]{64}$/u)
      const logsBefore = await s.page.evaluate(() => window.videoTool.animation.environmentLogs())
      await click(button(labels.repair), 'repair and verify bundled animation environment')
      const repair = await readOutput(value => value.action === 'repair' && typeof value.operationId === 'string')
      assert.equal(repair.status, 'passed', JSON.stringify(repair)); assert.equal(repair.code, 'animation_environment_cache_rebuilt_and_verified')
      assert.equal(repair.environment.available, true)
      assert.equal(repair.environment.snapshot.fingerprint, checked.snapshot.fingerprint)
      await click(button(labels.logs), 'view actual environment logs')
      const shown = await readOutput(value => Array.isArray(value) && value.some(row => row.action === 'repair' && row.code === repair.code))
      const persisted = await s.page.evaluate(() => window.videoTool.animation.environmentLogs())
      assert.deepEqual(shown, persisted)
      const oldIds = new Set(logsBefore.map(row => row.id)), repairLog = persisted.find(row => !oldIds.has(row.id) && row.action === 'repair' && row.code === repair.code)
      assert(repairLog && repairLog.status === 'passed')
      assert.equal(await requestCount(), countBefore)
      await capture('animation-environment-checked-repaired-logs')
      return { checked, repair, log: repairLog, displayedLogCount: shown.length, modelRequests: 0 }
    })
    for (const language of ['zh', 'en']) await step('native-settings-readable-' + language, async () => {
      await changeLanguage(language)
      const readings = []
      for (const section of [labels.assistant, labels.animation]) {
        await openSection(section)
        const text = await panel().innerText()
        assert(!text.includes('\uFFFD'), 'No replacement glyphs in settings copy.')
        for (const name of section === labels.assistant ? [labels.install, labels.testModel, labels.checkRuntime] : [labels.checkAnimation, labels.repair, labels.logs]) {
          const control = button(name); assert(await control.isVisible()); assert(await control.isEnabled())
          await control.scrollIntoViewIfNeeded()
          const geometry = await control.evaluate(element => {
            const r = element.getBoundingClientRect(), style = getComputedStyle(element)
            return { text: element.textContent, width: r.width, height: r.height, display: style.display, visibility: style.visibility, opacity: style.opacity, clientWidth: element.clientWidth, scrollWidth: element.scrollWidth }
          })
          assert(geometry.width > 0 && geometry.height > 0 && geometry.visibility === 'visible' && Number(geometry.opacity) > 0)
          assert(geometry.scrollWidth <= geometry.clientWidth + 1, 'Settings action text must not be horizontally clipped: ' + geometry.text)
          readings.push(geometry)
        }
        await capture('settings-' + language + '-' + (section === labels.assistant ? 'assistant' : 'animation'))
      }
      return { language, readings, scope: 'Actual language UI change, translated controls, geometry and full native-window captures; human visual inspection remains separate.' }
    })
    await step('restore-language-close-settings-and-final-readback', async () => {
      await changeLanguage(originalLanguage)
      await openSection(labels.assistant)
      const saved = await settings(); assert.equal(saved.settings.modelId, modelId); assert.equal(saved.settings.creationMode, 'mixed')
      assert.equal(await button(labels.save).isEnabled(), false)
      await click(s.page.locator('.settings-modal-header button').last(), 'close saved Settings')
      await s.page.locator('.settings-modal').waitFor({ state: 'hidden' }); opened = false
      report.modelRequestsAfter = await requestCount()
      return { settingsRevision: saved.revision, language: originalLanguage, finalRuntime: await runtimeCheck(),
        retainedOnPurpose: 'Selected global Agent model, Mixed default and private runtime installation are the requested acceptance result.' }
    })
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'; report.error = String(error.stack || error)
    try { await capture('failed-' + (report.failedStep || 'preflight')) } catch (captureError) { report.captureError = String(captureError.message || captureError) }
    // Retain the failing UI and setup state. No retries, silent save, discard or
    // cleanup may turn a failed install/probe into a claimed successful case.
    throw error
  } finally {
    report.settingsLeftOpen = opened; report.finishedAt = new Date().toISOString(); save()
  }
  return report
}

module.exports = { runCreativeHarnessSettingsPackagedAcceptance }
