'use strict'

// Reads the caller's sole packaged App. Uses visible navigation only; never
// submits an input, replays an operation or releases an unknown-effect gate.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { partialCheckpoint, lostPosts } = require('./creative-harness-case4-packaged-ui-acceptance.cjs')
const { captureNativeWindow } = require('./creative-harness-native-window-capture.cjs')
const root = path.resolve(__dirname, '..')
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')

async function runCreativeHarnessFinalPackageSmoke({ s, packageReport, case4Report, media, output }) {
  assert(s?.app && s?.page && media?.requestLog)
  const expectedPackage = JSON.parse(fs.readFileSync(packageReport, 'utf8'))
  const prior = JSON.parse(fs.readFileSync(case4Report, 'utf8'))
  assert.equal(expectedPackage.status, 'Passed'); assert.equal(prior.status, 'Passed')
  assert.equal(prior.checks.length, 3); assert(prior.checks.every(check => check.status === 'Passed'))
  const outputFile = path.resolve(output)
  assert.equal(path.extname(outputFile), '.json', 'Smoke output is a JSON file; visual acceptance output is a directory.')
  assert(outputFile.startsWith(path.join(root, 'output', 'creative-harness') + path.sep))
  fs.mkdirSync(path.dirname(outputFile), { recursive: true })
  const report = { status: 'Running', startedAt: new Date().toISOString(), checks: [], captures: [],
    evidenceClass: 'Final unique packaged Windows App / original isolated profile / production Main readback / visible project navigation; no model or media submission.',
    modelSubmissions: 0, paidRequests: 0, sourceCase4Report: case4Report, sourceCase4Sha256: hash(case4Report), packageReport, packageReportSha256: hash(packageReport) }
  const save = () => fs.writeFileSync(outputFile, JSON.stringify(report, null, 2))
  const step = async (id, run) => {
    const row = { id, status: 'Running', startedAt: new Date().toISOString() }; report.checks.push(row); save()
    try { Object.assign(row, await run()); row.status = 'Passed' }
    catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); throw error }
    finally { row.finishedAt = new Date().toISOString(); save() }
  }
  const read = request => s.page.evaluate(request => window.videoTool.creative(request), request)
  let requestsBefore, postsBefore, state, activeGates
  try {
    await step('new-package-exact-identity-and-private-profile', async () => {
      const identity = await s.app.evaluate(({ app, BrowserWindow }) => ({
        packaged: app.isPackaged, executable: process.execPath, asar: app.getAppPath(), profile: app.getPath('userData'),
        mainWindows: BrowserWindow.getAllWindows().filter(window => window.webContents.getURL().includes('/renderer/index.html')).length,
        runtimeOverridePresent: Boolean(process.env.HOODMAGIC_OPENCODE_EXE),
      }))
      assert(identity.packaged); assert.equal(identity.mainWindows, 1)
      assert.equal(path.resolve(identity.executable).toLowerCase(), path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe').toLowerCase())
      assert.equal(path.resolve(identity.profile).toLowerCase(), path.resolve(s.profile).toLowerCase())
      assert(path.resolve(identity.profile).startsWith(path.join(root, 'tmp') + path.sep))
      assert.equal(hash(identity.executable), expectedPackage.executableSha256); assert.equal(hash(identity.asar), expectedPackage.asarSha256)
      assert.equal(identity.runtimeOverridePresent, false, 'Use the existing private installation in the final original profile.')
      const installation = (await read({ type: 'runtimeCheck' })).result
      assert.equal(installation.installed, true); assert.equal(installation.version, '1.19.5')
      assert.equal(installation.sha256, 'd7b473388cb62555970e400ce54cdfb6d6573608beea6f8fdf382cd1a698a3fa')
      assert(path.resolve(installation.executablePath).startsWith(path.resolve(s.profile) + path.sep))
      requestsBefore = await s.modelRequestCount(); postsBefore = lostPosts(media); assert.equal(postsBefore.length, 1)
      report.packageIdentity = { ...identity, executableSha256: hash(identity.executable), asarSha256: hash(identity.asar), privateInstallation: installation }
      return report.packageIdentity
    })
    await step('original-parent-sessions-tasks-deliveries-and-human-version', async () => {
      state = (await read({ type: 'snapshot', projectId: prior.projectId })).snapshot
      assert(state.projects.some(item => item.id === prior.projectId))
      const retained = {}
      for (const collection of ['projects', 'tasks', 'documents', 'sessions', 'work', 'links']) {
        for (const previous of prior.finalSnapshot[collection]) {
          const restored = state[collection].find(item => item.id === previous.id); assert(restored, 'Missing retained ' + collection + ': ' + previous.id)
          if (['tasks', 'documents'].includes(collection)) assert.deepEqual(restored, previous)
          if (collection === 'work') for (const field of ['runtimeSessionId', 'inputId', 'attempt']) assert.deepEqual(restored.value[field], previous.value[field])
        }
        retained[collection] = prior.finalSnapshot[collection].length
      }
      const book = await s.page.evaluate(id => window.videoTool.getStoryboardBook(id), prior.human.bookId)
      const cell = book.cells.find(item => item.cellId === prior.human.cellId)
      assert(cell); assert.equal(cell.valueRevision, prior.human.revision); assert.equal(cell.value.text, prior.human.text)
      return { projectId: prior.projectId, retained, human: { ...prior.human }, currentSessions: state.sessions.length, currentDocuments: state.documents.length }
    })
    await step('original-unknown-run-partial-and-active-effect-gates', async () => {
      const views = await s.page.evaluate(workspaceItemId => window.videoTool.listChatTextGenerations({ workspaceItemId }), prior.original.workspaceItemId)
      assert.equal(views.length, 1); const view = views[0]
      assert.equal(view.run.status, 'submission_unknown'); assert.equal(view.run.id, prior.original.runId)
      assert.equal(view.run.commandId, prior.original.commandId); assert.equal(view.run.commandFingerprint, prior.original.commandFingerprint)
      assert.deepEqual(view.artifacts, []); assert.deepEqual(view.outputs, [])
      const partial = partialCheckpoint(s.profile, view.run); assert.deepEqual(partial, prior.original.partial)
      activeGates = (await read({ type: 'effectGates', projectId: prior.projectId })).result.filter(gate => gate.value.active)
      for (const id of prior.checks[2].activeGateIds) assert(activeGates.some(gate => gate.id === id))
      assert(activeGates.some(gate => gate.value.unknownEffects.some(effect => effect.operationId === prior.original.generateOperationId && effect.tool === 'chat_text_generate')))
      return { runId: view.run.id, status: view.run.status, commandId: view.run.commandId, commandFingerprint: view.run.commandFingerprint, partial, activeGateIds: activeGates.map(gate => gate.id), noDeliveryCredit: true }
    })
    await step('latest-task-title-fallback-in-visible-project-tree', async () => {
      const page = s.page
      const ownedWindow = await s.app.browserWindow(page)
      await ownedWindow.evaluate(window => window.webContents.setZoomFactor(1))
      await s.setSize(1440, 1000)
      const nav = page.locator('.app-navigation-rail').getByRole('button', { name: /^(创作助手|Creative Assistant)$/u, exact: true })
      await s.click(nav, 'final package open original Creative Assistant')
      await page.getByTestId('creative-assistant').waitFor()
      await page.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
      const parent = state.projects.find(item => item.id === prior.projectId)
      const project = page.locator('.creative-project-row').filter({ hasText: parent.value.title })
      await waitFor(() => project.count().then(count => count === 1), 'saved parent arrives in the asynchronous native project snapshot')
      assert.equal(await project.count(), 1)
      if (!await project.isVisible()) await s.click(page.locator('.creative-tree-toggle'), 'final package open project tree')
      if (await project.getAttribute('aria-pressed') !== 'true') await s.click(project, 'final package select preserved parent')
      await waitFor(() => project.getAttribute('aria-pressed').then(value => value === 'true'), 'original parent selected')
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const native = await page.evaluate(() => window.videoTool.getSessionState())
      const labels = await page.locator('.creative-children > button > span').allTextContents()
      const checked = [], tasks = state.tasks.filter(task => task.projectId === prior.projectId).slice(0, 100)
      const primaryCount = state.sessions.filter(session => session.projectId === prior.projectId && session.value.role === 'primary').length
      for (let index = 0; index < tasks.length; index++) {
        const task = tasks[index]
        const nativeItem = native.workspaceItems.find(item => item.id === task.value.workspaceItemId)
        const expected = nativeItem?.title ?? task.value.title ?? task.value.workspaceItemId
        assert(labels.includes(expected), 'Missing actual saved task title: ' + expected)
        const button = page.locator('.creative-children > button').nth(primaryCount + index)
        assert.equal(await button.locator(':scope > span').innerText(), expected)
        await button.scrollIntoViewIfNeeded(); assert(await button.isVisible())
        const centreHit = await button.evaluate(element => { const box = element.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight && element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)) })
        assert(centreHit, 'Task button is clipped or occluded: ' + expected)
        checked.push({ relationId: task.id, workspaceItemId: task.value.workspaceItemId, expected, nativeTitle: nativeItem?.title, savedRelationTitle: task.value.title, visibleAndCentreHit: centreHit })
      }
      assert(checked.length >= 6)
      const capture = await captureNativeWindow({ application: s.app, page, file: outputFile.replace(/\.json$/u, '-project-tree.png') })
      report.captures.push(capture)
      return { checked, labels, noComposerSend: true }
    })
    await step('saved-Agent-work-states-localized-through-visible-settings', async () => {
      const page = s.page, originalLanguage = (await page.evaluate(() => window.videoTool.getSettings())).interfaceLanguage
      const contextWasOpen = await page.locator('.creative-context').isVisible()
      const changeLanguage = async language => {
        await s.click(page.locator('.app-settings-button'), 'open Settings to inspect saved work labels')
        await s.click(page.locator('.settings-nav').getByRole('button', { name: /^(通用|General)$/u, exact: true }), 'General language preference')
        const control = page.getByRole('button', { name: /^(选择界面语言|Select interface language)$/u, exact: true })
        if (await control.getAttribute('data-value') !== language) {
          await s.click(control, 'open language choice')
          await s.click(page.getByRole('option', { name: language === 'zh' ? /^中文$/u : /^English$/u, exact: true }), 'choose ' + language)
          await page.keyboard.press('Escape')
        }
        await waitFor(() => page.evaluate(language => window.videoTool.getSettings().then(settings => settings.interfaceLanguage === language), language), 'saved interface language')
        await s.click(page.locator('.settings-modal-header button').last(), 'close saved General Settings')
        await page.locator('.settings-modal').waitFor({ state: 'hidden' })
      }
      const views = [], expected = { zh: { succeeded: '已完成', reconciliation_required: '需要核对' }, en: { succeeded: 'Succeeded', reconciliation_required: 'Needs reconciliation' } }
      try {
        if (!contextWasOpen) await s.click(page.getByRole('button', { name: /^(项目上下文|Project context)$/u, exact: true }), 'show saved Agent work')
        for (const language of ['zh', 'en']) {
          await changeLanguage(language)
          for (const [state, label] of Object.entries(expected[language])) {
            const items = page.locator('.creative-context [data-work-state="' + state + '"]')
            assert(await items.count() > 0, 'Requires preserved actual work state: ' + state)
            assert((await items.allTextContents()).every(text => text === label))
            await items.first().scrollIntoViewIfNeeded(); assert(await items.first().isVisible())
            views.push({ language, state, label, count: await items.count(), actualSavedWork: true })
          }
          const capture = await captureNativeWindow({ application: s.app, page, file: outputFile.replace(/\.json$/u, '-work-status-' + language + '.png') }); report.captures.push(capture)
        }
      } finally {
        if ((await page.evaluate(() => window.videoTool.getSettings())).interfaceLanguage !== originalLanguage) await changeLanguage(originalLanguage)
        if (!contextWasOpen && await page.locator('.creative-context').isVisible()) await s.click(page.getByRole('button', { name: /^(项目上下文|Project context)$/u, exact: true }), 'restore context visibility')
      }
      return { views, originalLanguage, settingsRestored: true, modelSubmissions: 0 }
    })
    await step('final-package-idle-never-resubmits-unknown-work', async () => {
      await new Promise(resolve => setTimeout(resolve, 2500))
      const requestsAfter = await s.modelRequestCount(); assert.equal(requestsAfter, requestsBefore)
      assert.deepEqual(lostPosts(media), postsBefore)
      const gates = (await read({ type: 'effectGates', projectId: prior.projectId })).result
      for (const priorGate of activeGates) assert(gates.some(gate => gate.id === priorGate.id && gate.value.active))
      return { modelRequestsBefore: requestsBefore, modelRequestsAfter: requestsAfter, originalProviderPostsBefore: postsBefore.length, originalProviderPostsAfter: lostPosts(media).length, gateReleased: false }
    })
    report.status = 'Passed'
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error); throw error }
  finally { report.finishedAt = new Date().toISOString(); save() }
  return report
}

module.exports = { runCreativeHarnessFinalPackageSmoke }
