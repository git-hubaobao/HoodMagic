'use strict'
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { prepareSession } = require('./text-generation-app-support/session.cjs')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function wait(read, label, timeout = 20000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) { const value = await read(); if (value) return value; await delay(100) }
  throw Error('Timeout: ' + label)
}
async function runProviderOrderAppAcceptance(electron, options = {}) {
  const session = await prepareSession('generation-interaction-provider-order', { modelId: 'gpt-6.1-sol' })
  if (options.packaged) session.launch = { ...session.launch, executablePath: path.join(session.appRoot, 'release/win-unpacked/HoodMagic.exe'), args: session.launch.args.filter(value => value !== session.appRoot) }
  const report = { status: 'Running', startedAt: new Date().toISOString(), output: session.output, evidenceClass: 'Actual Electron App + production Main/preload/preferences storage + native mouse and keyboard', realSupplierCalls: 0, paidCalls: 0, checks: [], captures: [] }
  if (options.packaged) {
    const executable = session.launch.executablePath
    const asar = path.join(session.appRoot, 'release/win-unpacked/resources/app.asar')
    const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
    report.packageIdentity = { executable, executableSha256: digest(executable), asar, asarSha256: digest(asar) }
    if (options.expectedAsarSha256) assert.equal(report.packageIdentity.asarSha256, options.expectedAsarSha256)
  }
  const reportFile = path.join(session.output, 'provider-order-app-report.json')
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  let app, page, identity, beforeRestart
  const check = async (id, operation) => { const result = await operation(); report.checks.push({ id, status: 'Passed', result }); save() }
  const capture = async name => { const file = path.join(session.output, name + '.png'); await page.screenshot({ path: file, scale: 'css' }); report.captures.push(file); save() }
  const launch = async () => {
    app = await electron.launch(session.launch)
    page = await wait(async () => (await app.windows()).find(window => window.url().includes('/renderer/index.html')), 'production window', 60000)
    page.setDefaultTimeout(12000)
    await page.locator('.app-settings-button').waitFor()
    const runtime = await app.evaluate(({ app, BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(win => !win.isDestroyed())
      return { profile: app.getPath('userData'), packaged: app.isPackaged, executable: process.execPath, initialBounds: win.getBounds(), contentSize: win.getContentSize() }
    })
    assert.equal(runtime.packaged, options.packaged === true)
    assert.equal(path.resolve(runtime.profile).toLowerCase(), session.profile.toLowerCase())
    report.launches = (report.launches ?? 0) + 1; report.runtime = runtime
  }
  const openSettings = async () => {
    await page.locator('.app-settings-button').click()
    await page.locator('.settings-nav').getByRole('button', { name: /^(供应商|Providers)$/u }).click()
    await page.locator('[data-provider-order-handle="openai-compatible"]:not(:disabled)').waitFor()
  }
  const read = () => page.evaluate(() => window.videoTool.getSettings())
  const handle = id => page.locator('[data-provider-order-handle=' + JSON.stringify(id) + ']')
  const group = id => page.locator('.settings-provider-group[data-provider-order-id=' + JSON.stringify(id) + ']')
  const ids = () => page.locator('.settings-provider-group').evaluateAll(groups => groups.map(group => group.dataset.providerOrderId))
  try {
    save(); await launch(); await capture('00-as-launched-window')
    identity = await page.evaluate(async () => {
      const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
      const create = (providerDefinitionId, connectionKind, displayName, url) => api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId, connectionKind, displayName, url, apiKey: 'test-provider-chain-synthetic-order' })
      const oa1 = await create('openai-compatible', 'official', 'Official first', 'https://api.openai.com/v1')
      const oa2 = await create('openai-compatible', 'official', 'Official second', 'https://api.openai.com/v1')
      const a = await create('openai-compatible', 'custom', 'Third first', 'https://text-repair-app.invalid/v1')
      const b = await create('openai-compatible', 'custom', 'Third second', 'https://text-repair-app.invalid/v1')
      const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: a.id, upstreamModel: 'gpt-6.1-sol' })
      await api.setDefaultManagedProviderModel({ registryFingerprint, modelConfigId: model.id, mediaKind: 'text' })
      return { oa1: oa1.id, oa2: oa2.id, a: a.id, b: b.id, modelId: model.id }
    })
    report.identity = identity
    await openSettings()
    await check('S01-official-native-drag', async () => {
      const before = await ids()
      await handle('openai-compatible').dragTo(group('volcengine').locator('button').first())
      const saved = await wait(async () => { const value = await read(); return value.providerOrderPreferences?.officialDefinitionIds[0] === 'openai-compatible' ? value : undefined }, 'official drag persisted')
      assert.equal((await ids())[0], 'openai-compatible'); assert.notDeepEqual(before, await ids())
      assert.equal(saved.defaultTextModelId, identity.modelId)
      await capture('01-official-native-drag')
      return { ids: await ids(), defaultModel: saved.defaultTextModelId }
    })
    await check('S02-child-and-custom-native-keyboard', async () => {
      await group('openai-compatible').locator('button').first().click()
      await handle(identity.oa2).click(); await page.keyboard.press('ArrowUp')
      await wait(async () => (await read()).providerOrderPreferences?.officialInstallationIds['openai-compatible'][0] === identity.oa2, 'child keyboard persisted')
      assert.equal(await page.locator('.settings-provider-instance[aria-pressed=true]').getAttribute('title'), 'Official first')
      await handle(identity.b).click(); await page.keyboard.press('ArrowUp')
      const settings = await wait(async () => { const value = await read(); return value.providerOrderPreferences?.customInstallationIds[0] === identity.b ? value : undefined }, 'third-party keyboard persisted')
      assert.equal(settings.defaultTextModelId, identity.modelId)
      await capture('02-child-and-third-native-keyboard')
      return settings.providerOrderPreferences
    })
    await check('S01-custom-native-drag', async () => {
      const before = await read()
      assert.deepEqual(before.providerOrderPreferences.customInstallationIds, [identity.b, identity.a])
      await handle(identity.b).dragTo(page.locator('.settings-provider-sort-row[data-provider-order-id=' + JSON.stringify(identity.a) + '] > button').last())
      const saved = await wait(async () => {
        const value = await read()
        return value.providerOrderPreferences?.customInstallationIds[0] === identity.a ? value : undefined
      }, 'third-party native drag persisted')
      assert.deepEqual(saved.providerOrderPreferences.customInstallationIds, [identity.a, identity.b])
      assert.deepEqual(saved.providerOrderPreferences.officialDefinitionIds, before.providerOrderPreferences.officialDefinitionIds)
      assert.deepEqual(saved.providerOrderPreferences.officialInstallationIds, before.providerOrderPreferences.officialInstallationIds)
      assert.equal(saved.defaultTextModelId, identity.modelId)
      const installations = await page.evaluate(() => window.videoTool.listProviderInstallations())
      report.installationIdentityAfterDrag = installations.map(item => ({ id: item.id, providerDefinitionId: item.providerDefinitionId, connectionKind: item.connectionKind }))
      for (const [key, kind] of [['oa1', 'official'], ['oa2', 'official'], ['a', 'custom'], ['b', 'custom']]) {
        const installation = report.installationIdentityAfterDrag.find(item => item.id === identity[key])
        assert.equal(installation?.providerDefinitionId, 'openai-compatible')
        assert.equal(installation?.connectionKind, kind)
      }
      await capture('02b-third-party-native-drag')
      return { before: before.providerOrderPreferences.customInstallationIds, after: saved.providerOrderPreferences.customInstallationIds, defaultModel: saved.defaultTextModelId, originalIdsAndGroupsPreserved: true }
    })
    await check('S01-S02-cross-group-and-filter', async () => {
      const before = (await read()).providerOrderPreferences
      await handle(identity.oa1).dragTo(page.locator('nav>.settings-provider-sort-row').first())
      assert.deepEqual((await read()).providerOrderPreferences, before)
      const error = await page.evaluate(async ({ identity, order }) => {
        try { await window.videoTool.patchUserPreferences({ operationId: crypto.randomUUID(), clientId: 'order-invalid-fixture', sequence: 1, patch: { providerOrderPreferences: { ...order, officialInstallationIds: {}, customInstallationIds: [identity.oa1] } } }); return undefined }
        catch (error) { return String(error.message) }
      }, { identity, order: before })
      assert(error?.includes('across groups'))
      await page.locator('.settings-provider-sidebar input[type=search]').fill('Third')
      assert(await page.getByText('清空搜索后排序', { exact: true }).isVisible())
      assert.equal(await page.locator('[data-provider-order-handle]:not(:disabled)').count(), 0)
      await page.locator('.settings-provider-sidebar input[type=search]').fill('')
      assert.deepEqual((await read()).providerOrderPreferences, before)
      await capture('03-cross-group-preserves-order')
      return { uiReject: true, mainReject: true, filterDisabled: true }
    })
    await check('S03-close-reopen-and-cold-restart', async () => {
      beforeRestart = await read()
      await page.keyboard.press('Escape'); await page.locator('.settings-modal').waitFor({ state: 'hidden' })
      await openSettings(); assert.equal((await ids())[0], 'openai-compatible')
      await app.close(); app = undefined
      await launch(); assert.deepEqual((await read()).providerOrderPreferences, beforeRestart.providerOrderPreferences)
      assert.deepEqual((await read()).providerOrderPreferences.customInstallationIds, [identity.a, identity.b])
      await openSettings(); assert.equal((await ids())[0], 'openai-compatible')
      await group('openai-compatible').locator('button').first().click()
      assert.equal(await page.locator('.settings-provider-instance').first().getAttribute('title'), 'Official second')
      assert.equal((await read()).defaultTextModelId, identity.modelId)
      await capture('04-cold-restart-persisted')
      return { launches: report.launches, saved: beforeRestart.providerOrderPreferences, defaultModel: identity.modelId }
    })
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'; report.error = String(error.stack || error)
    if (page) { await capture('failure').catch(() => {}); fs.writeFileSync(path.join(session.output, 'failure-dom.txt'), await page.locator('body').innerText().catch(() => 'Unavailable')) }
  } finally {
    if (app) await app.close().catch(() => {})
    await session.close(); report.finishedAt = new Date().toISOString(); report.localPosts = session.requests.length; save()
  }
  return { status: report.status, report: reportFile, output: session.output, checks: report.checks, error: report.error, realSupplierCalls: 0 }
}
module.exports = { runProviderOrderAppAcceptance }
