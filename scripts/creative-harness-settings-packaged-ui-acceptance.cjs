'use strict'

// Reuses the caller's unique packaged App and fresh isolated profile. Settings
// mutations only use visible UI controls. Main/API/file probes below are reads.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { captureNativeWindow } = require('./creative-harness-native-window-capture.cjs')
const root = path.resolve(__dirname, '..')
const { verifyNativeBuild } = require('./lib/native-engines.cjs')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const sha256 = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const labels = {
  assistant: /^(创作助手|Creative Assistant)$/u, animation: /^(动画环境|Animation environment)$/u,
  general: /^(通用|General)$/u, save: /^(保存|Save)$/u,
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
  const pinned = verifyNativeBuild(root,{resources:path.join(root,'apps/video-tool/release/win-unpacked/resources')})
  const report = { status: 'Running', startedAt: new Date().toISOString(), modelId, pinned,
    evidenceClass: 'Caller unique packaged Windows App / actual Settings UI / production Main, preload and persistence / embedded agent with local model fixture',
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
    const text = await panel().locator('output').textContent({timeout:500}).catch(() => '')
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
  let originalLanguage, opened = false, runtime
  try {
    await step('caller-unique-package-isolation-and-official-archive-preflight', async () => {
      assert.equal(typeof modelId, 'string'); assert(modelId)
      assert.equal(typeof s.modelRequestCount, 'function', 'A local fixture request counter is required.')
      const origin = new URL(s.env?.HOODMAGIC_CREATIVE_FIXTURE_URL)
      assert(['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname), 'Only the explicit caller local model fixture is authorized.')
      requireWithin(path.join(root, 'tmp'), s.profile, 'Isolated settings profile')
      const fixtureFile = s.env?.HOODMAGIC_PROVIDER_CHAIN_FIXTURE
      requireWithin(path.join(root,'tmp'),fixtureFile,'Test transport fixture')
      const caller = await s.app.browserWindow(s.page)
      const senderId = await caller.evaluate(window => window.webContents.id)
      runtime = await s.app.evaluate(({ app, BrowserWindow }, senderId) => {
        const windows = BrowserWindow.getAllWindows().filter(window => window.webContents.getURL().includes('/renderer/index.html'))
        if (windows.length !== 1 || windows[0].webContents.id !== senderId) throw Error('Settings acceptance requires the caller sole App renderer.')
        return { packaged: app.isPackaged, executable: process.execPath, profile: app.getPath('userData'), asar: app.getAppPath(), senderId,
          explicitTestMode: process.argv.includes('--provider-chain-test') }
      }, senderId)
      assert(runtime.packaged && runtime.explicitTestMode)
      assert.equal(path.resolve(runtime.executable).toLowerCase(), path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe').toLowerCase())
      assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(s.profile).toLowerCase())
      report.runtime = { ...runtime, executableSha256: sha256(runtime.executable), asarSha256: sha256(runtime.asar) }
      originalLanguage = (await s.page.evaluate(() => window.videoTool.getSettings())).interfaceLanguage
      assert(['zh', 'en'].includes(originalLanguage))
      const catalog = await s.page.evaluate(() => window.videoTool.listProviderRuntimeCatalog())
      const selected = catalog.models.find(model => model.modelConfigId === modelId)
      assert(selected?.mediaKind === 'text' && selected.readiness === 'ready', 'The supplied local Agent model must be ready in the production catalog.')
      report.modelLabel = `${selected.display.groupLabel} · ${selected.display.modelLabel}`
      report.modelRequestsBefore = await requestCount()
      assert.equal(await s.page.locator('.settings-modal:visible').count(), 0, 'Caller must close any existing settings draft before this helper.')
      return { package: report.runtime, modelLabel: report.modelLabel, mainSha256: pinned.sha256, setupOnly: true }
    })
    await step('native-global-agent-model-save-readback', async () => {
      const before = await settings(); report.settingsBefore = before
      await click(s.page.locator('.app-settings-button'), 'open Settings'); opened = true
      await openSection(labels.assistant)
      const modelControl = panel().locator('label').filter({ hasText: /^(默认文本模型|Default text model)/u }).getByRole('button')
      await click(modelControl, 'Agent model menu')
      await click(s.page.locator('[role="option"][data-value=' + JSON.stringify(modelId) + ']'), 'select supplied local Agent model')
      await s.page.keyboard.press('Escape')
      const advanced = panel().locator('details.creative-advanced')
      if (!await advanced.evaluate(node => node.open)) await click(advanced.locator('summary'), 'open advanced assistant settings')
      assert.equal(await advanced.locator('label').filter({ hasText: /默认作品落点偏好|Preferred workspace for new work/u }).count(), 0)
      const budget = advanced.locator('label').filter({ hasText: /每个项目生成预算|Generation budget per project/u }).locator('input')
      const newBudget = before.settings.generationBudget === 21 ? 20 : 21
      await budget.fill(String(newBudget))
      assert(await button(labels.save).isEnabled(), 'This fresh acceptance must actually change and save global settings.')
      await click(button(labels.save), 'save global Agent model and generation budget')
      const after = await waitFor(async () => { const value = await settings(); return value.revision === before.revision + 1 && value.settings.modelId === modelId && value.settings.generationBudget === newBudget ? value : false }, 'global settings persisted exactly one revision')
      await waitFor(async () => !await button(labels.save).isEnabled(), 'saved settings no longer dirty')
      assert.equal(await modelControl.getAttribute('data-value'), modelId)
      assert.equal(await budget.inputValue(), String(newBudget))
      assert(!('creationMode' in after.settings))
      await capture('assistant-model-budget-saved')
      return { beforeRevision: before.revision, afterRevision: after.revision, settings: after.settings }
    })
    await step('embedded-agent-ready-on-first-load', async () => {
      const current = await runtimeCheck()
      assert.equal(current.version, pinned.version)
      assert.equal(current.state, 'ready')
      assert.equal(current.source, 'bundled')
      assert.equal(current.executablePath, undefined)
      assert.equal(await requestCount(), report.modelRequestsBefore)
      await capture('embedded-agent')
      return { result: current, modelRequests: 0 }
    })
    await step('native-model-tools-single-click-real-runtime-receipt-and-continuation', async () => {
      const countBefore = await requestCount()
      assert(await button(labels.testModel).isEnabled())
      report.modelToolsButtonClicks += 1; save()
      await click(button(labels.testModel), 'test model tools exactly once')
      const evidence = await readOutput(value => typeof value.id === 'string' && typeof value.toolCallCount === 'number')
      assert.equal(evidence.status, 'passed', JSON.stringify(evidence))
      assert.equal(evidence.evidenceVersion, 2)
      assert.equal(evidence.runtimeVersion, pinned.version); assert.equal(evidence.sdkVersion, undefined)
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
        buttonInvocations: 1, requestMeaning: 'One explicit settings capability-test action; the real runtime may make separate tool-call and post-receipt continuation HTTP requests.', mainSha256:pinned.sha256 }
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
        for (const name of section === labels.assistant ? [labels.testModel] : [labels.checkAnimation, labels.repair, labels.logs]) {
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
      const saved = await settings(); assert.equal(saved.settings.modelId, modelId); assert(!('creationMode' in saved.settings))
      assert.equal(await button(labels.save).isEnabled(), false)
      await click(s.page.locator('.settings-modal-header button').last(), 'close saved Settings')
      await s.page.locator('.settings-modal').waitFor({ state: 'hidden' }); opened = false
      report.modelRequestsAfter = await requestCount()
      return { settingsRevision: saved.revision, language: originalLanguage, finalRuntime: await runtimeCheck(),
        retainedOnPurpose: 'Selected global Agent model, generation budget and embedded agent are the requested acceptance result.' }
    })
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'; report.error = String(error.stack || error)
    try { await capture('failed-' + (report.failedStep || 'preflight')) } catch (captureError) { report.captureError = String(captureError.message || captureError) }
    // Retain the failing UI and setup state. No retries, silent save, discard or
    // cleanup may turn a failed probe into a claimed successful case.
    throw error
  } finally {
    report.settingsLeftOpen = opened; report.finishedAt = new Date().toISOString(); save()
  }
  return report
}

module.exports = { runCreativeHarnessSettingsPackagedAcceptance }
