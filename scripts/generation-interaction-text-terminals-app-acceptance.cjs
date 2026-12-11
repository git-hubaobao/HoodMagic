'use strict'
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { prepareSession } = require('./text-generation-app-support/session.cjs')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function wait(read, label, timeout = 25000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) { const value = await read(); if (value) return value; await delay(100) }
  throw Error('Timeout: ' + label)
}
async function runTextTerminalsAppAcceptance(electron, options = {}) {
  const session = await prepareSession('generation-interaction-text-terminals', { modelId: 'gpt-6.1-sol' })
  const report = { status: 'Running', output: session.output, evidenceClass: 'Full production Electron App + Main/preload/SQLite + native generation + controlled HTTP', realSupplierCalls: 0, paidCalls: 0, checks: [], captures: [] }
  const reportFile = path.join(session.output, 'text-terminals-report.json')
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const scenarios = ['terminal-open', 'incomplete-partial', 'reasoning-only', 'http-reject', 'disconnect']
  let app, page, fixture
  const capture = async name => { const file = path.join(session.output, name + '.png'); await page.screenshot({ path: file, scale: 'css' }); report.captures.push(file); save() }
  const state = target => page.evaluate(async target => ({ document: await window.videoTool.getStoryboardBook(target.bookId), runs: await window.videoTool.listStoryboardCellGenerations(target), versions: await window.videoTool.listStoryboardCellVersions(target) }), target)
  try {
    if (options.packaged) {
      const executable = path.join(session.appRoot, 'release/win-unpacked/HoodMagic.exe')
      const asar = path.join(session.appRoot, 'release/win-unpacked/resources/app.asar')
      const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
      report.packageIdentity = { executable, asar, executableSha256: sha(executable), asarSha256: sha(asar) }
      if (options.expectedAsarSha256) assert.equal(report.packageIdentity.asarSha256, options.expectedAsarSha256)
      session.launch = { ...session.launch, executablePath: executable, args: session.launch.args.filter(arg => arg !== session.appRoot) }
    }
    save(); app = await electron.launch(session.launch)
    page = await wait(async () => (await app.windows()).find(page => page.url().includes('/renderer/index.html')), 'production App', 60000)
    page.setDefaultTimeout(12000)
    await page.locator('.app-settings-button').waitFor()
    report.runtime = await app.evaluate(({ app, BrowserWindow }) => ({ packaged: app.isPackaged, profile: app.getPath('userData'), initialBounds: BrowserWindow.getAllWindows()[0].getBounds() }))
    assert.equal(report.runtime.packaged, options.packaged === true)
    assert.equal(path.resolve(report.runtime.profile).toLowerCase(), session.profile.toLowerCase())
    await capture('00-as-launched')
    fixture = await page.evaluate(async ({ scenarios, modelId }) => {
      const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
      const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'custom', displayName: 'Local terminal scenarios', url: 'https://text-repair-app.invalid/v1', apiKey: 'test-provider-chain-synthetic-terminals' })
      await api.upsertProviderInstallation({ registryFingerprint, providerInstallationId: installation.id, endpointValues: { baseUrl: 'https://text-repair-app.invalid/v1', textProtocol: 'responses' } })
      const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: modelId })
      const title = 'Generation terminal acceptance'
      const created = await api.createStoryboardBook({ commandId: crypto.randomUUID(), title })
      await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'terminal-app', bookId: created.book.bookId, guard: { structureRevision: created.book.structureRevision }, operation: { kind: 'insertRows', count: scenarios.length } })
      const book = await api.getStoryboardBook(created.book.bookId), column = book.columns.find(column => column.kind === 'text')
      const targets = []
      for (const [index, scenario] of scenarios.entries()) {
        const cell = book.cells.find(cell => cell.columnId === column.columnId && cell.rowId === book.rows[index].rowId)
        const target = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
        await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'terminal-app', bookId: target.bookId, guard: { cells: [{ cellId: cell.cellId, expectedDraftRevision: cell.draftRevision }] }, operation: { kind: 'saveCellDraft', cellId: cell.cellId, draft: { prompt: 'Keep original draft CASE:' + scenario, modelConfigId: model.id, parameters: index === 0 ? {} : { maxTokens: 64 }, contextSelections: [], mediaSelections: [] } } })
        targets.push(target)
      }
      await api.saveStoryboardViewPreferences({ bookId: book.book.bookId, hostId: 'storyboard-main', preferences: { columns: book.columns.map(item => ({ columnId: item.columnId, width: 250, hidden: item.columnId !== column.columnId })), rowHeight: 'compact', search: '', sort: 'manual' } })
      const catalog = await api.listProviderRuntimeCatalog()
      const parameterContract = catalog.models.find(candidate => candidate.modelConfigId === model.id).capabilities.inputPolicy.parameters
      return { title, targets, modelId: model.id, parameterContract }
    }, { scenarios, modelId: session.modelId })
    // Fixture setup uses the real Main API after the initial renderer catalog
    // has loaded. Reopen the renderer so native controls see that saved catalog.
    await page.reload()
    await page.locator('.app-settings-button').waitFor()
    await page.getByRole('button', { name: '分镜本', exact: true }).click()
    await page.locator('.storyboard-book-open').filter({ has: page.getByRole('heading', { name: fixture.title, exact: true }) }).click()
    for (const [index, scenario] of scenarios.entries()) {
      const target = fixture.targets[index], cell = page.locator('[data-grid-address=' + JSON.stringify(target.cellId) + ']')
      const close = page.getByRole('button', { name: '关闭单元格编辑器', exact: true })
      if (await close.count()) await close.click()
      await cell.locator('textarea').click()
      const panel = page.locator('.storyboard-cell-composer')
      await panel.waitFor()
      if (index === 0) {
        const beforeOpen = (await state(target)).document.cells.find(item => item.cellId === target.cellId)
        await panel.getByRole('button', { name: '文本设置', exact: true }).click()
        const parameters = page.locator('.text-parameter-popover')
        await parameters.waitFor()
        const budget = parameters.getByRole('spinbutton', { name: '最大长度', exact: true })
        assert.equal(Number(await budget.inputValue()), Math.min(fixture.parameterContract.defaultMaxTokens ?? 4096, fixture.parameterContract.maxOutputTokens))
        assert.equal(Number(await budget.getAttribute('max')), fixture.parameterContract.maxOutputTokens)
        assert((await parameters.innerText()).includes('tokens'))
        assert((await parameters.innerText()).includes('并非可见字数'))
        if (fixture.parameterContract.supportsTemperature === false) {
          assert.equal(await parameters.getByRole('spinbutton', { name: '随机度', exact: true }).count(), 0)
          assert(await parameters.getByText('模型默认', { exact: true }).isVisible())
        }
        await capture('P01-P03-effective-default-without-dirty-draft')
        await page.keyboard.press('Escape')
        const afterOpen = (await state(target)).document.cells.find(item => item.cellId === target.cellId)
        assert.equal(afterOpen.draftRevision, beforeOpen.draftRevision)
        assert.deepEqual(afterOpen.draft, beforeOpen.draft)
        report.checks.push({ id: 'P01-P03-native-defaults', status: 'Passed', parameterContract: fixture.parameterContract, draftUnchanged: true })
      }
      const beforeState = await state(target)
      const beforeCell = beforeState.document.cells.find(cell => cell.cellId === target.cellId)
      const before = session.requests.length, startedAt = Date.now()
      await panel.locator('button.media-composer__send').click()
      const value = await wait(async () => { const value = await state(target); return ['succeeded', 'failed', 'submission_unknown'].includes(value.runs[0]?.state) ? value : undefined }, scenario + ' durable terminal')
      const run = value.runs[0], savedCell = value.document.cells.find(cell => cell.cellId === target.cellId)
      report.observations = [...(report.observations ?? []), { scenario, run, cell: savedCell, versions: value.versions }]
      save()
      assert.equal(session.requests.length, before + 1)
      assert.equal(session.requests.at(-1).maxOutputTokens, index === 0 ? Math.min(fixture.parameterContract.defaultMaxTokens ?? 4096, fixture.parameterContract.maxOutputTokens) : 64)
      if (fixture.parameterContract.supportsTemperature === false) assert.equal(Object.hasOwn(session.requests.at(-1), 'temperature'), false)
      assert.equal(savedCell.draft.prompt, 'Keep original draft CASE:' + scenario)
      assert.deepEqual(run.target, target)
      if (scenario === 'terminal-open') {
        assert.equal(run.state, 'succeeded'); assert.equal(run.versionIds.length, 1)
        assert.equal(value.versions.filter(version => run.versionIds.includes(version.versionId)).length, 1)
        assert.equal(value.versions.length, 2, 'One generated candidate and one adopted body version')
        assert.equal(savedCell.value.text, 'Fixture result terminal-open')
        assert(Date.now() - startedAt < 10000, 'Completed must not wait for EOF or idle timeout')
      } else {
        assert.notEqual(run.state, 'succeeded'); assert.deepEqual(value.versions, beforeState.versions)
        assert.deepEqual(savedCell.value, beforeCell.value)
        assert.equal(savedCell.valueRevision, beforeCell.valueRevision)
        assert(run.errorCode || run.textDiagnostic)
        if (scenario === 'incomplete-partial') {
          await wait(async () => (await state(target)).runs[0]?.partialText === 'Retained incomplete body fixture', 'partial body checkpoint projection')
          await panel.getByText('查看不完整正文', { exact: true }).click()
          assert.equal(await panel.locator('.storyboard-partial-text pre').innerText(), 'Retained incomplete body fixture')
        }
        assert.doesNotMatch(await panel.innerText(), /PRIVATE_REASONING_ONLY_FIXTURE/u)
      }
      await capture(String(index + 1).padStart(2, '0') + '-' + scenario)
      report.checks.push({ scenario, status: 'Passed', elapsedMs: Date.now() - startedAt, target, terminalState: run.state, errorCode: run.errorCode, textDiagnostic: run.textDiagnostic, partialTextPresent: Boolean((await state(target)).runs[0]?.partialText), requests: session.requests.length - before })
      save()
    }
    await delay(500); assert.equal(session.requests.length, scenarios.length)
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'; report.error = String(error.stack || error)
    if (page) { await capture('failure').catch(() => {}); fs.writeFileSync(path.join(session.output, 'failure-dom.txt'), await page.locator('body').innerText().catch(() => 'Unavailable')) }
  } finally {
    if (app) await app.close().catch(() => {})
    await session.close(); report.finishedAt = new Date().toISOString(); report.requests = session.requests; save()
  }
  return { status: report.status, report: reportFile, output: session.output, checks: report.checks, error: report.error }
}
module.exports = { runTextTerminalsAppAcceptance }
