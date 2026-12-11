'use strict'
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const crypto = require('node:crypto')
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const { prepareSession } = require('./text-generation-app-support/session.cjs')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function runPortraitLocalAcceptance(electronLauncher, options = {}) {
  const session = await prepareSession('portrait-local'), out = path.join(session.root, 'output/moyu-implementation-2026-10-28', path.basename(session.temporary))
  fs.mkdirSync(out, { recursive: true })
  const report = { status: 'Running', packagedRequested: options.packaged === true, profile: session.profile, output: out, build: session.build, evidenceClass: 'Real Electron App / Main / preload / SQLite; native picker selection controlled', realSupplierCalls: 0, checks: [], captures: [] }
  let app, page
  const save = () => fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2))
  const wait = async (read, label) => { const end = Date.now() + 45000; while (Date.now() < end) { const result = await read(); if (result) return result; await delay(100) } throw Error('Timeout: ' + label) }
  const capture = async name => { const file = path.join(out, name + '.png'); await page.screenshot({ path: file }); report.captures.push(file); save() }
  const launch = async () => { app = await electronLauncher.launch(session.launch); page = await wait(async () => (await app.windows()).find(window => window.url().includes('/renderer/index.html')), 'app window'); await page.locator('.app-settings-button').waitFor(); const runtime = await app.evaluate(({ app }) => ({ profile: app.getPath('userData'), packaged: app.isPackaged, executable: process.execPath, appPath: app.getAppPath() })); assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(session.profile).toLowerCase()); report.runtime = runtime; assert.equal(runtime.packaged, options.packaged === true); if (report.packageIdentity) { assert.equal(path.resolve(runtime.executable).toLowerCase(), path.resolve(report.packageIdentity.executable).toLowerCase()); assert.equal(path.resolve(runtime.appPath).toLowerCase(), path.resolve(report.packageIdentity.asar).toLowerCase()) } }
  const list = query => page.evaluate(query => window.videoTool.listWorkbenchLibrary({ scope: { kind: 'local' }, ...query }), query)
  const files = [], sharp = createRequire(path.join(session.appRoot, 'package.json'))('sharp')
  for (let i = 0; i < 66; i++) { const file = path.join(session.temporary, `portrait-${String(i).padStart(2, '0')}.png`); await sharp({ create: { width: 512, height: 512, channels: 3, background: { r: i * 3, g: 100, b: 200 } } }).png().toFile(file); files.push(file) }
  const pick = async paths => app.evaluate(({ dialog }, paths) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths }) }, paths)
  const importAndWait = async (paths, portrait) => {
    await pick(paths)
    const batch = await page.evaluate(portrait => window.videoTool.importWorkbenchLibrary({ operationId: crypto.randomUUID(), target: { scope: { kind: 'local' }, folderId: null, ...(portrait ? { category: 'portrait' } : {}) }, source: { kind: 'native_picker' } }), portrait)
    return wait(async () => { const current = await page.evaluate(id => window.videoTool.listWorkbenchImports().then(rows => rows.find(row => row.id === id)), batch.id); return current && current.state !== 'running' ? current : undefined }, 'import completion')
  }
  try {
    if (options.packaged) { const executable = path.join(session.appRoot, 'release/win-unpacked/HoodMagic.exe'), asar = path.join(session.appRoot, 'release/win-unpacked/resources/app.asar'); report.packageIdentity = { executable, executableSha256: hash(executable), asar, asarSha256: hash(asar) }; session.launch = { ...session.launch, executablePath: executable, args: session.launch.args.filter(value => value !== session.appRoot) }; save() }
    await launch()
    const catalogChecks = await page.evaluate(async () => {
      const api = window.videoTool, manifest = await api.listProviderInstallationDefinitions()
      const serialized = JSON.stringify(manifest)
      const retired = ['moyu.chat-completions', 'moyu.anthropic', 'moyu.gemini-text', 'moyu.images', 'moyu.seedream-images', 'moyu.async-images', 'moyu.video', 'moyu.seed-audio', 'moyu.mureka']
      if (retired.some(id => serialized.includes(id))) throw Error('Retired adapter leaked into fresh definitions')
      const officialDefinition = manifest.definitions.find(row => row.id === 'volcengine')
      if (!officialDefinition || !manifest.definitions.some(row => row.id === 'third-party-compatible')) throw Error('Official or generic provider entry missing')
      const generic = await api.upsertProviderInstallation({ registryFingerprint: manifest.registryFingerprint, providerDefinitionId: 'third-party-compatible', connectionKind: 'custom', displayName: 'Synthetic generic retained', url: 'https://portrait-acceptance.invalid/v1', apiKey: 'test-provider-chain-synthetic-test' })
      const official = await api.upsertProviderInstallation({ registryFingerprint: manifest.registryFingerprint, providerDefinitionId: 'volcengine', connectionKind: 'official', displayName: 'Synthetic official retained', url: officialDefinition.officialUrlPreset || 'https://ark.cn-beijing.volces.com/api/v3', apiKey: 'test-provider-chain-synthetic-test' })
      return { retiredAbsent: retired, retainedDefinitionIds: ['third-party-compatible', 'volcengine'], genericId: generic.id, officialId: official.id, credentials: 'synthetic placeholders; no network operation invoked' }
    })
    report.providerManifest = catalogChecks
    report.checks.push('C01-fresh-manifest-retired-absent-official-generic-save')
    assert.equal((await page.evaluate(() => window.videoTool.getWorkbenchLibraryStatus())).connections.length, 0)
    assert.equal((await importAndWait([files[0]], false)).state, 'completed')
    await page.getByRole('button', { name: '素材库', exact: true }).click()
    await page.locator('[data-library-entry]').first().waitFor()
    const first = (await list({})).items[0].entry
    await page.locator(`[data-library-entry="${first.id}"] .library-menu-trigger > button`).click()
    await page.locator('.action-menu-popover').getByText('加入人像分类', { exact: true }).click()
    await wait(async () => (await list({ collection: 'portrait' })).total === 1, 'category add')
    await page.locator('[data-library-tab="portrait"]').click()
    await wait(async () => (await page.locator('[data-library-entry]').count()) === 1, 'portrait UI')
    // Exercise the real portrait-page import button: its request must carry category=portrait.
    await pick([files[1]])
    await page.locator('.library-heading-actions').getByRole('button', { name: '导入原件', exact: true }).click()
    await wait(async () => (await list({ collection: 'portrait' })).total === 2, 'portrait UI import auto-category')
    if (await page.locator('.library-imports-panel').count()) await page.locator('.library-imports-panel').getByRole('button', { name: '关闭', exact: true }).click()
    assert.equal((await importAndWait(files.slice(2), true)).state, 'completed')
    const firstPage = await list({ collection: 'portrait', limit: 60 }); assert.equal(firstPage.total, 66); assert.equal(firstPage.items.length, 60); assert(firstPage.nextCursor)
    const secondPage = await list({ collection: 'portrait', limit: 60, cursor: firstPage.nextCursor }); assert.equal(secondPage.items.length, 6); assert.equal(new Set([...firstPage.items, ...secondPage.items].map(row => row.entry.id)).size, 66)
    await page.locator('.library-toolbar input').fill('portrait-65')
    await wait(async () => (await page.locator('[data-library-entry]').count()) === 1, 'portrait UI search')
    await capture('portrait-search-no-provider')
    await page.locator('.library-toolbar input').fill('')
    await page.locator('.library-toolbar').getByRole('button', { name: '刷新', exact: true }).click()
    await wait(async () => (await page.locator('[data-library-entry]').count()) === 60, 'portrait UI refresh')
    await page.getByRole('button', { name: '加载更多', exact: true }).click()
    await wait(async () => (await page.locator('[data-library-entry]').count()) === 66, 'portrait UI pagination')
    // Persisted filter changes emit Main library notifications. The resulting
    // delayed refresh must retain the complete loaded window.
    await wait(async () => page.evaluate(async () => (await window.videoTool.getSettings()).libraryViewPreferences?.filters.portrait?.search === ''), 'cleared search committed to Main')
    await delay(1000)
    assert.equal(await page.locator('[data-library-entry]').count(), 66)
    await capture('portrait-local-paginated')
    await page.locator('.library-toolbar input').fill('portrait-00')
    await wait(async () => (await page.locator('[data-library-entry]').count()) === 1 && await page.locator('[data-library-entry="' + first.id + '"]').count() === 1, 'locate exact retained original before category removal')
    await page.locator(`[data-library-entry="${first.id}"] .library-menu-trigger > button`).click()
    await page.locator('.action-menu-popover').getByText('移出人像分类', { exact: true }).click()
    await wait(async () => (await list({ collection: 'portrait' })).total === 65, 'category removal')
    assert.equal((await list({})).total, 66); assert(fs.existsSync(files[0]))
    const after = await list({ search: 'portrait-00' }); assert.equal(after.items[0].entry.id, first.id)
    const beforeRestart = (await list({ collection: 'portrait', limit: 100 })).items.map(row => row.entry.id).sort()
    await page.locator('.library-heading-actions').getByRole('button', { name: '厂商设置', exact: true }).click()
    await page.locator('.ark-portrait-panel').waitFor(); await wait(async () => !(await page.locator('.ark-portrait-panel [role="alert"]').count()), 'official safe snapshot')
    assert.equal((await page.evaluate(() => window.videoTool.arkPortraitOperation({ operation: 'list' }))).snapshot.registrations.length, 0)
    assert.equal(await page.locator('.ark-portrait-panel input[type="password"]').count(), 2)
    await capture('official-management-settings-no-credentials')
    let panel = page.locator('.ark-portrait-panel')
    await panel.getByLabel('名称', { exact: true }).fill('Synthetic management only')
    await panel.getByLabel('Access Key ID', { exact: true }).fill('synthetic-management-ak')
    await panel.getByLabel('Secret Access Key', { exact: true }).fill('synthetic-management-sk')
    await panel.getByRole('button', { name: '保存设置', exact: true }).click()
    const management = await wait(async () => {
      const snapshot = (await page.evaluate(() => window.videoTool.arkPortraitOperation({ operation: 'list' }))).snapshot
      assert(!/synthetic-management-(ak|sk)|encryptedCredentials|managementScope/.test(JSON.stringify(snapshot)))
      assert.equal(snapshot.models.length, 0)
      return snapshot.connections.find(row => row.name === 'Synthetic management only')
    }, 'independent management configuration saved without inference model')
    assert.equal(management.inferenceConnectionId, undefined); assert.equal(management.credentialsConfigured, true)
    await wait(async () => await panel.getByLabel('Access Key ID', { exact: true }).inputValue() === '' && await panel.getByLabel('Secret Access Key', { exact: true }).inputValue() === '', 'credential fields clear after accepted save')
    report.managementConfiguration = { id: management.id, credentialsConfigured: true, inferenceLinked: false, remoteCalls: 0 }
    await capture('official-management-settings-saved-no-inference')
    await page.locator('.ark-portrait-panel').getByRole('button', { name: '关闭', exact: true }).click()
    await page.locator('.library-toolbar input').fill('portrait-65')
    await page.locator('[data-library-category="image"]').click()
    await wait(async () => (await page.locator('[data-library-entry]').count()) === 1, 'portrait filters before restart')
    await page.locator('[data-library-tab="local"]').click()
    assert.equal(await page.locator('.library-toolbar input').inputValue(), '')
    await page.locator('.library-toolbar input').fill('portrait-00')
    await wait(async () => (await page.locator('[data-library-entry]').count()) === 1, 'local isolated filter')
    await page.locator('[data-library-tab="portrait"]').click()
    assert.equal(await page.locator('.library-toolbar input').inputValue(), 'portrait-65')
    await wait(async () => page.evaluate(async () => { const value = (await window.videoTool.getSettings()).libraryViewPreferences; return value?.activeTab === 'portrait' && value.filters.portrait?.search === 'portrait-65' && value.filters.portrait?.category === 'image' && value.filters.local?.search === 'portrait-00' }), 'Main committed isolated library preferences')
    await app.close(); app = undefined; await launch()
    assert.deepEqual((await list({ collection: 'portrait', limit: 100 })).items.map(row => row.entry.id).sort(), beforeRestart)
    assert.equal((await list({})).total, 66)
    await page.getByRole('button', { name: '素材库', exact: true }).click()
    await wait(async () => await page.locator('[data-library-tab="portrait"]').getAttribute('aria-pressed') === 'true' && await page.locator('.library-toolbar input').inputValue() === 'portrait-65', 'automatic portrait tab and search restoration')
    assert.equal(await page.locator('[data-library-category="image"]').getAttribute('aria-pressed'), 'true')
    await wait(async () => (await page.locator('[data-library-entry]').count()) === 1, 'restored portrait result')
    await capture('portrait-cold-restart')
    await page.locator('.library-heading-actions').getByRole('button', { name: '厂商设置', exact: true }).click()
    panel = page.locator('.ark-portrait-panel')
    await panel.waitFor()
    await panel.locator('label').filter({ hasText: '编辑连接' }).getByRole('button').click()
    await page.getByRole('option', { name: 'Synthetic management only', exact: true }).click()
    assert.equal(await panel.getByLabel('名称', { exact: true }).inputValue(), 'Synthetic management only')
    assert.equal(await panel.getByLabel('Access Key ID', { exact: true }).inputValue(), '')
    assert.equal(await panel.getByLabel('Secret Access Key', { exact: true }).inputValue(), '')
    await panel.getByLabel('名称', { exact: true }).fill('Synthetic management only edited')
    await panel.getByRole('button', { name: '保存设置', exact: true }).click()
    await wait(async () => { const snapshot = (await page.evaluate(() => window.videoTool.arkPortraitOperation({ operation: 'list' }))).snapshot; assert(!/synthetic-management-(ak|sk)|encryptedCredentials|managementScope/.test(JSON.stringify(snapshot))); return snapshot.connections.some(row => row.id === management.id && row.name === 'Synthetic management only edited' && row.credentialsConfigured && !row.inferenceConnectionId) }, 'restart keeps encrypted credentials editable without reflecting secrets')
    await capture('official-management-cold-restart-edit')
    await panel.getByRole('button', { name: '关闭', exact: true }).click()
    await page.evaluate(async () => { const api = window.videoTool, saved = (await api.getSettings()).libraryViewPreferences; await api.patchUserPreferences({ operationId: 'stale-library-pointer:1', clientId: 'stale-library-pointer', sequence: 1, patch: { libraryViewPreferences: { ...saved, activeTab: 'cloud', filters: { ...saved.filters, cloud: { category: 'all', search: '', connectionId: 'missing-connection' }, local: { category: 'all', search: '', folderId: 'missing-folder' } } } } }) })
    await app.close(); app = undefined; await launch()
    await page.getByRole('button', { name: '素材库', exact: true }).click()
    await wait(async () => await page.locator('[data-library-tab="local"]').getAttribute('aria-pressed') === 'true' && await page.locator('[data-library-entry]').count() === 60, 'stale cloud and folder pointers fall back to visible local root')
    await wait(async () => page.evaluate(async () => { const value = (await window.videoTool.getSettings()).libraryViewPreferences; return value?.activeTab === 'local' && value.filters.local?.folderId === undefined && value.filters.portrait?.search === 'portrait-65' }), 'Main saved fallback without losing portrait filter')
    await capture('library-stale-pointer-fallback')
    assert.equal(session.requests.length, 0)
    report.checks.push('offline-existing-classification', 'portrait-ui-import-auto-category', 'same-entry-no-original-duplication', 'remove-retains-original', 'actual-query-page-and-count', 'actual-ui-search-refresh-load-more', 'actual-main-preload-official-safe-list', 'independent-management-config-encrypted-save-and-restart-no-secret-reflection', 'cold-restart-category-persistence', 'Main-preferences-tab-filter-isolation-and-cold-restoration', 'invalid-cloud-folder-preference-visible-fallback', 'zero-supplier-requests')
    report.status = 'Passed'
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error); if (page) await capture('failure').catch(() => {}); throw Object.assign(error, { evidenceOutput: out }) }
  finally { if (app) await app.close().catch(() => {}); await session.close(); save() }
  return report
}
module.exports = { runPortraitLocalAcceptance }
if (require.main === module) runPortraitLocalAcceptance(require(process.env.HOODMAGIC_PLAYWRIGHT_MODULE || 'playwright')._electron, { packaged: process.argv.includes('--packaged') }).then(report => console.log(JSON.stringify(report)), error => { console.error(JSON.stringify({ error: String(error.stack || error), output: error.evidenceOutput })); process.exitCode = 1 })
