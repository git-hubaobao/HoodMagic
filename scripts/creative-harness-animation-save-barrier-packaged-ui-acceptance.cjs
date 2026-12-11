'use strict'

// This helper reuses its caller's sole packaged App. It never launches Electron,
// patches Renderer code, or writes a business document through the public API.
// The test-only Main wrapper is scoped to one newly created animation and the
// verified App sender. Its original production handler is restored in finally.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { captureNativeWindow } = require('./creative-harness-native-window-capture.cjs')
const root = path.resolve(__dirname, '..')
const digest = value => createHash('sha256').update(value).digest('hex')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const labels = {
  animation: /^(动画制作|Animation)$/u, assistant: /^(创作助手|Creative Assistant)$/u,
  back: /^(返回动画列表|Back to animations)$/u, create: /^(新建动画|New animation)$/u,
  title: /^(动画名称|Animation title)$/u, source: /^(源码|Source)$/u,
  save: /^(保存|Save)$/u, retry: /^(重试保存|Retry save)$/u,
  undo: /^(撤销|Undo)$/u, redo: /^(重做|Redo)$/u,
}

function requireWithin(parent, file, label) {
  const relative = path.relative(path.resolve(parent), path.resolve(file))
  assert(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), label + ' must be inside ' + parent)
}
async function waitFor(read, label, timeout = 20000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const result = await read()
    if (result) return result
    await delay(60)
  }
  throw Error('Timeout: ' + label)
}

// Keep these functions closure-free: Playwright serializes them into Electron
// Main. They are exported for a pure offline safety test as well as App reuse.
function installAnimationSaveFault({ ipcMain }, config) {
  const key = '__hoodMagicAnimationSaveBarrierFault'
  if (globalThis[key]) throw Error('Animation save instrumentation is already installed.')
  if (!(ipcMain?._invokeHandlers instanceof Map)) throw Error('Electron invoke-handler Map is unavailable; refusing fault injection.')
  if (typeof config?.token !== 'string' || !config.token || typeof config.animationId !== 'string' || !config.animationId || !Number.isSafeInteger(config.webContentsId) || config.webContentsId < 1) throw Error('Incomplete animation save injection identity.')
  const channel = 'creative:animation', original = ipcMain._invokeHandlers.get(channel)
  if (typeof original !== 'function') throw Error('Production animation invoke handler is unavailable.')
  const state = { token: config.token, channel, animationId: config.animationId, webContentsId: config.webContentsId, enabled: true, attempts: [], original, wrapper: undefined }
  state.wrapper = async function (event, action, args) {
    const request = Array.isArray(args) && args.length === 1 ? args[0] : undefined
    if (event?.sender?.id !== state.webContentsId || action !== 'save' || request?.animationId !== state.animationId) return original.apply(this, [event, action, args])
    const row = { index: state.attempts.length, at: new Date().toISOString(), senderId: event.sender.id,
      operationId: request.operationId, animationId: request.animationId, expectedRevision: request.expectedRevision,
      payloadJson: JSON.stringify(request), faultEnabled: state.enabled, result: 'pending' }
    state.attempts.push(row)
    if (state.enabled) {
      row.result = 'injected-rejection'
      throw Error('creative_animation_save_barrier_injected_failure')
    }
    try {
      const result = await original.apply(this, [event, action, args])
      row.result = 'production-success'; row.returnedId = result?.id; row.returnedRevision = result?.revision
      return result
    } catch (error) { row.result = 'production-error'; row.error = String(error?.message || error); throw error }
  }
  ipcMain._invokeHandlers.set(channel, state.wrapper)
  globalThis[key] = state
  return { installed: true, channel, animationId: state.animationId, senderId: state.webContentsId,
    interception: 'test-only ipcMain._invokeHandlers wrapper; original production handler retained' }
}

function controlAnimationSaveFault({ ipcMain }, config) {
  const key = '__hoodMagicAnimationSaveBarrierFault', state = globalThis[key]
  if (!state || state.token !== config.token) throw Error('Animation save instrumentation token mismatch.')
  if (!(ipcMain?._invokeHandlers instanceof Map) || ipcMain._invokeHandlers.get(state.channel) !== state.wrapper) throw Error('Animation invoke handler changed; refusing to overwrite another handler.')
  if (!['read', 'disable', 'restore'].includes(config.action)) throw Error('Unknown animation save instrumentation action.')
  if (config.action === 'disable' || config.action === 'restore') state.enabled = false
  const result = { enabled: state.enabled, animationId: state.animationId, senderId: state.webContentsId,
    attempts: state.attempts.map(row => ({ ...row })), restored: false }
  if (config.action === 'restore') {
    ipcMain._invokeHandlers.set(state.channel, state.original)
    delete globalThis[key]
    result.restored = ipcMain._invokeHandlers.get(state.channel) === state.original && !globalThis[key]
  }
  return result
}

function assertSameSaveIdentity(attempts, { animationId, expectedRevision, source }) {
  assert(attempts.length >= 1, 'At least one actual Renderer save invocation is required.')
  const first = attempts[0], request = JSON.parse(first.payloadJson)
  assert.match(first.operationId, /^[a-f\d-]{36}$/iu)
  assert.equal(first.animationId, animationId); assert.equal(first.expectedRevision, expectedRevision)
  assert.equal(request.content.source, source)
  for (const attempt of attempts) {
    assert.equal(attempt.operationId, first.operationId, 'Failed save retries must retain their operation identity.')
    assert.equal(attempt.payloadJson, first.payloadJson, 'Failed save retries must retain the exact original request snapshot.')
  }
  return { operationId: first.operationId, expectedRevision, payloadSha256: digest(first.payloadJson), attempts: attempts.length }
}

async function runCreativeHarnessAnimationSaveBarrierPackagedAcceptance({ s, output = path.join(s.output, 'animation-save-barrier'), returnProjectId }) {
  assert(s?.app && s?.page && s?.profile, 'Reuse the caller packaged Electron application, renderer and isolated profile.')
  requireWithin(path.join(root, 'output/creative-harness'), output, 'Animation save-barrier evidence')
  fs.mkdirSync(output, { recursive: true })
  const marker = 'A02_U03_' + randomUUID().replaceAll('-', '_'), token = randomUUID()
  const baselineTitle = marker + ' baseline', editedTitle = marker + ' undo-redo'
  const code = suffix => `function render(context: AnimationContext) {\n  const acceptance = "${marker}_${suffix}";\n  const { ctx, width, height } = context;\n  ctx.fillStyle = "#41b377";\n  ctx.fillRect(10, 10, width / 2, height / 2);\n}`
  const baselineSource = code('baseline'), editedSource = code('undo_redo'), unsavedSource = code('save_failure_retained')
  const report = { status: 'Running', startedAt: new Date().toISOString(), paidRequests: 0, businessPublicApiWrites: 0,
    evidenceClass: 'Caller unique packaged Windows App / actual Renderer UI / production Main + preload + SQLite; scoped test-only Main save rejection',
    modelExecution: 'Unrun; this acceptance requires no model or supplier', checks: [], actions: [], captures: [] }
  const reportFile = path.join(output, 'animation-save-barrier-ui-report.json')
  const saveReport = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const step = async (id, run) => {
    const row = { id, status: 'Running', startedAt: new Date().toISOString() }; report.checks.push(row); saveReport()
    try { Object.assign(row, await run()); row.status = 'Passed' }
    catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); throw error }
    finally { row.finishedAt = new Date().toISOString(); saveReport() }
  }
  const click = async (locator, label) => {
    if (s.click) await s.click(locator, 'animation save-barrier: ' + label)
    else { await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded(); await locator.click() }
    report.actions.push({ via: 'actual UI pointer', label }); saveReport()
  }
  const capture = async name => {
    const facts = await captureNativeWindow({ application: s.app, page: s.page, file: path.join(output, name + '.png') })
    report.captures.push(facts); saveReport(); return facts
  }
  const editor = () => s.page.getByTestId('animation-editor')
  const source = () => editor().getByRole('textbox', { name: /TypeScript \/ JavaScript/u })
  const title = () => editor().getByRole('textbox', { name: labels.title, exact: true })
  const nav = label => s.page.locator('.app-navigation-rail').getByRole('button', { name: label, exact: true })
  let safeSession = false, installed = false, animationId, runtime, baseline, requestsBefore
  const readDocument = () => s.page.evaluate(id => window.videoTool.animation.get(id), animationId)
  const instrumentation = action => s.app.evaluate(controlAnimationSaveFault, { token, action })
  const saved = () => waitFor(async () => !/未保存|Unsaved/u.test(await editor().locator('.animation-header').innerText()), 'animation saved indicator')
  const saveEditor = async () => {
    const button = editor().getByRole('button', { name: labels.save, exact: true })
    await waitFor(() => button.isEnabled(), 'enabled save control'); await click(button, 'save edited animation'); await saved()
  }
  const stageReady = () => s.page.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
  try {
    await step('caller-packaged-app-and-isolated-profile', async () => {
      const callerWindow = await s.app.browserWindow(s.page), caller = await callerWindow.evaluate(window => ({ webContentsId: window.webContents.id }))
      runtime = await s.app.evaluate(({ app, BrowserWindow }, caller) => {
        const windows = BrowserWindow.getAllWindows().filter(window => window.webContents.getURL().includes('/renderer/index.html'))
        if (windows.length !== 1 || windows[0].webContents.id !== caller.webContentsId) throw Error('The caller must own the unique real App renderer.')
        const window = windows[0]
        return { packaged: app.isPackaged, executable: process.execPath, profile: app.getPath('userData'), appWebContentsId: window.webContents.id, bounds: window.getBounds(), zoom: window.webContents.getZoomFactor() }
      }, caller)
      assert(runtime.packaged)
      assert.equal(path.resolve(runtime.executable).toLowerCase(), path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe').toLowerCase())
      requireWithin(fs.realpathSync(path.join(root, 'tmp')), fs.realpathSync(runtime.profile), 'Actual packaged profile')
      assert.equal(fs.realpathSync(runtime.profile).toLowerCase(), fs.realpathSync(s.profile).toLowerCase())
      safeSession = true; report.runtime = runtime
      requestsBefore = typeof s.modelRequestCount === 'function' ? await s.modelRequestCount() : undefined
      await s.app.evaluate(({ BrowserWindow }, id) => { const window = BrowserWindow.getAllWindows().find(window => window.webContents.id === id); window.setSize(1440, 1000); window.webContents.setZoomFactor(1) }, runtime.appWebContentsId)
      return { uniqueCallerAppReused: true, isolatedProfileVerified: true, executable: runtime.executable, appRenderer: runtime.appWebContentsId }
    })
    await step('native-create-dedicated-animation-and-baseline', async () => {
      const before = await s.page.evaluate(() => window.videoTool.animation.list())
      await click(nav(labels.animation), 'open animation workspace'); await stageReady()
      if (await editor().count()) await click(editor().getByRole('button', { name: labels.back, exact: true }), 'return to animation catalog')
      await click(s.page.getByRole('button', { name: labels.create, exact: true }), 'create separate throwaway animation'); await editor().waitFor()
      const created = await waitFor(async () => {
        const added = (await s.page.evaluate(() => window.videoTool.animation.list())).filter(item => !before.some(previous => previous.id === item.id))
        assert(added.length <= 1, 'More than one animation was created during the isolated acceptance.')
        return added[0]
      }, 'new native animation identity')
      animationId = created.id; report.animationId = animationId
      await click(editor().getByRole('button', { name: labels.source, exact: true }), 'open real editable source')
      await title().fill(baselineTitle); await source().fill(baselineSource); await saveEditor()
      const document = await readDocument(); assert.equal(document.content.title, baselineTitle); assert.equal(document.content.source, baselineSource)
      return { animationId, persistedRevision: document.revision, sourceSha256: digest(document.content.source), businessMutationPath: 'visible create/title/source/save controls' }
    })
    await step('native-source-and-title-undo-redo-persist', async () => {
      await source().fill(editedSource)
      await click(editor().getByRole('button', { name: labels.undo, exact: true }), 'undo actual code edit'); assert.equal(await source().inputValue(), baselineSource)
      await click(editor().getByRole('button', { name: labels.redo, exact: true }), 'redo actual code edit'); assert.equal(await source().inputValue(), editedSource)
      await saveEditor(); const afterSource = await readDocument(); assert.equal(afterSource.content.source, editedSource)
      await title().fill(editedTitle)
      await click(editor().getByRole('button', { name: labels.undo, exact: true }), 'undo title edit'); assert.equal(await title().inputValue(), baselineTitle); assert.equal(await source().inputValue(), editedSource)
      await click(editor().getByRole('button', { name: labels.redo, exact: true }), 'redo title edit'); assert.equal(await title().inputValue(), editedTitle); assert.equal(await source().inputValue(), editedSource)
      await saveEditor(); baseline = await readDocument()
      assert.equal(baseline.content.title, editedTitle); assert.equal(baseline.content.source, editedSource)
      await capture('01-native-code-title-undo-redo-saved')
      return { codeUndoRedo: true, titleUndoRedo: true, persistedRevision: baseline.revision, title: baseline.content.title, sourceSha256: digest(baseline.content.source) }
    })
    await step('main-save-rejection-retains-unsaved-source', async () => {
      report.injection = await s.app.evaluate(installAnimationSaveFault, { token, animationId, webContentsId: runtime.appWebContentsId }); installed = true
      await source().fill(unsavedSource)
      await click(editor().getByRole('button', { name: labels.save, exact: true }), 'attempt actual save with scoped Main fault')
      await waitFor(async () => (await editor().locator('.animation-error').innerText().catch(() => '')).includes('creative_animation_save_barrier_injected_failure'), 'actual save error visible')
      assert.equal(await source().inputValue(), unsavedSource); assert.equal(await title().inputValue(), editedTitle)
      const persisted = await readDocument(); assert.equal(persisted.revision, baseline.revision); assert.deepEqual(persisted.content, baseline.content)
      const log = await instrumentation('read'); assert(log.attempts.every(attempt => attempt.result === 'injected-rejection'))
      const identity = assertSameSaveIdentity(log.attempts, { animationId, expectedRevision: baseline.revision, source: unsavedSource })
      await capture('02-real-save-failure-retained-source')
      return { retainedDraft: true, storedRevisionUnchanged: persisted.revision, retryVisible: await editor().getByRole('button', { name: labels.retry, exact: true }).isVisible(), request: identity }
    })
    await step('failed-save-blocks-navigation-and-preserves-buffer', async () => {
      const before = (await instrumentation('read')).attempts.length
      await click(nav(labels.assistant), 'attempt top-level navigation while save is rejected')
      await waitFor(async () => (await instrumentation('read')).attempts.length > before, 'leave barrier makes actual save attempt')
      await stageReady(); assert(await editor().isVisible(), 'The actual animation editor must remain open after failed prepare.')
      assert.equal(await source().inputValue(), unsavedSource); assert.equal(await title().inputValue(), editedTitle)
      assert.match(await editor().locator('.animation-header').innerText(), /未保存|Unsaved/u)
      const persisted = await readDocument(); assert.deepEqual(persisted, baseline)
      const log = await instrumentation('read'), identity = assertSameSaveIdentity(log.attempts, { animationId, expectedRevision: baseline.revision, source: unsavedSource })
      assert(log.attempts.every(attempt => attempt.result === 'injected-rejection'))
      await capture('03-navigation-blocked-unsaved-buffer-retained')
      return { navigationBlocked: true, viewStageReleasedAfterFailure: true, unsavedSourceRetained: true, persistedRevision: persisted.revision, request: identity }
    })
    await step('same-operation-retry-commits-through-original-production-main-once', async () => {
      const rejected = await instrumentation('disable'); assert(rejected.attempts.length >= 2)
      await click(editor().getByRole('button', { name: labels.retry, exact: true }), 'retry retained operation through original production Main'); await saved()
      const persisted = await readDocument(), log = await instrumentation('read')
      const identity = assertSameSaveIdentity(log.attempts, { animationId, expectedRevision: baseline.revision, source: unsavedSource })
      const delegated = log.attempts.filter(attempt => !attempt.faultEnabled)
      assert.equal(delegated.length, 1, 'Only one successful original Main invocation may follow fault removal.')
      assert.equal(delegated[0].result, 'production-success'); assert.equal(delegated[0].returnedId, animationId)
      assert.equal(persisted.revision, baseline.revision + 1); assert.equal(delegated[0].returnedRevision, persisted.revision)
      assert.equal(persisted.content.source, unsavedSource); assert.equal(persisted.content.title, editedTitle)
      report.attempts = log.attempts.map(({ payloadJson, ...attempt }) => ({ ...attempt, payloadSha256: digest(payloadJson) }))
      report.finalDocument = { id: persisted.id, revision: persisted.revision, sourceSha256: digest(persisted.content.source) }
      await capture('04-same-operation-retry-saved-once')
      return { request: identity, originalProductionMainSuccesses: delegated.length, persistedRevision: persisted.revision, revisionIncrement: persisted.revision - baseline.revision, savedSourceRetained: true }
    })
    await step('successful-navigation-and-native-reopen-retain-saved-source', async () => {
      await click(nav(labels.assistant), 'navigate after successful retry'); await s.page.getByTestId('creative-assistant').waitFor(); await stageReady()
      assert.equal(await editor().count(), 0)
      await click(nav(labels.animation), 'return to animation workspace'); await stageReady()
      if (!await editor().count()) await click(s.page.locator('.animation-project').filter({ has: s.page.getByRole('heading', { name: editedTitle, exact: true }) }), 'reopen dedicated animation from real catalog')
      await editor().waitFor(); if (!await source().count()) await click(editor().getByRole('button', { name: labels.source, exact: true }), 'reopen source pane')
      assert.equal(await title().inputValue(), editedTitle); assert.equal(await source().inputValue(), unsavedSource)
      const persisted = await readDocument(); assert.equal(persisted.revision, baseline.revision + 1)
      const requestsAfter = typeof s.modelRequestCount === 'function' ? await s.modelRequestCount() : undefined
      if (requestsBefore !== undefined) assert.equal(requestsAfter, requestsBefore, 'Undo/save-barrier acceptance must make zero model requests.')
      await capture('05-native-reopen-retains-source')
      return { navigationSucceeded: true, nativeReopenSourceRetained: true, animationId, revision: persisted.revision, modelRequestsBefore: requestsBefore, modelRequestsAfter: requestsAfter }
    })
    report.status = 'Passed'
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error); await capture('failure').catch(() => {}); throw error }
  finally {
    const restore = { status: 'Passed', mainHandler: !installed, geometry: false, originalProject: !returnProjectId }
    // Restore the original handler before any navigation, even when an assertion
    // failed. Never overwrite a handler changed by another owner.
    if (installed) {
      try { const restored = await instrumentation('restore'); restore.mainHandler = restored.restored; report.finalInstrumentation = { ...restored, attempts: restored.attempts.map(({ payloadJson, ...attempt }) => ({ ...attempt, payloadSha256: digest(payloadJson) })) }; assert(restored.restored); installed = false }
      catch (error) { restore.status = 'Failed'; restore.error = String(error.stack || error) }
    }
    try {
      if (safeSession && returnProjectId && restore.mainHandler) {
        // The dedicated throwaway draft may still be dirty after a failed check.
        // A real navigation now uses the restored production save barrier.
        await click(nav(labels.assistant), 'return to caller creative project'); await stageReady()
        const snapshot = (await s.page.evaluate(() => window.videoTool.creative({ type: 'snapshot' }))).snapshot
        const project = snapshot.projects.find(project => project.id === returnProjectId); assert(project, 'Caller parent project must remain available.')
        const escaped = project.value.title.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
        const row = s.page.locator('.creative-project-row').filter({ hasText: new RegExp('^' + escaped + '$', 'u') })
        await row.waitFor({ state: 'attached' }); if (!await row.isVisible()) await click(s.page.locator('.creative-tree-toggle'), 'open caller parent tree')
        await click(row, 'restore caller selected project'); await stageReady(); restore.originalProject = true
      }
    } catch (error) { restore.status = 'Failed'; restore.viewError = String(error.stack || error) }
    try {
      if (safeSession) {
        await s.app.evaluate(({ BrowserWindow }, original) => { const window = BrowserWindow.getAllWindows().find(window => window.webContents.id === original.appWebContentsId); if (!window) throw Error('Original App renderer no longer available.'); window.setBounds(original.bounds); window.webContents.setZoomFactor(original.zoom) }, runtime)
        restore.geometry = true
      }
    } catch (error) { restore.status = 'Failed'; restore.geometryError = String(error.stack || error) }
    if (!safeSession) { restore.status = 'Unrun'; restore.reason = 'Packaged isolated-profile preconditions were not established.' }
    if (report.status === 'Passed' && restore.status !== 'Passed') report.status = 'Failed'
    report.restoration = restore; report.finishedAt = new Date().toISOString(); saveReport()
  }
  assert.equal(report.status, 'Passed', 'Animation save-barrier acceptance or restoration failed; inspect ' + reportFile)
  return report
}

module.exports = { runCreativeHarnessAnimationSaveBarrierPackagedAcceptance, installAnimationSaveFault, controlAnimationSaveFault, assertSameSaveIdentity }
