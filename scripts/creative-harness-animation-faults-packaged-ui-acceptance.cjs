'use strict'

// Reuse the caller's sole packaged App. Business mutations below are visible UI
// actions. The only fault injection crashes one newly-created animation sandbox
// after its identity and production isolation settings are independently checked.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const root = path.resolve(__dirname, '..')
const digest = value => createHash('sha256').update(value).digest('hex')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const labels = {
  animation: /^(动画制作|Animation)$/u, assistant: /^(创作助手|Creative Assistant)$/u,
  back: /^(返回动画列表|Back to animations)$/u, create: /^(新建动画|New animation)$/u,
  title: /^(动画名称|Animation title)$/u, save: /^(保存|Save)$/u, source: /^(源码|Source)$/u,
  preview: /^(预览当前帧|Preview frame)$/u, cancel: /^(取消渲染|Cancel render)$/u,
  versions: /^(版本|Versions)$/u, closeVersions: /^(关闭版本|Close versions)$/u,
}
const terminal = state => ['succeeded', 'failed', 'cancelled', 'interrupted'].includes(state)

function requireWithin(parent, file, label) {
  const relative = path.relative(path.resolve(parent), path.resolve(file))
  assert(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), label + ' must be inside ' + parent)
}
async function bounded(operation, label, timeout = 15000) {
  let timer
  try { return await Promise.race([operation, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Timeout: ' + label)), timeout) })]) }
  finally { clearTimeout(timer) }
}
async function waitFor(read, label, timeout = 30000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await bounded(Promise.resolve().then(read), label, Math.min(12000, Math.max(1, deadline - Date.now())))
    if (value) return value
    await delay(60)
  }
  throw Error('Timeout: ' + label)
}

// This pure selector is also checked offline. No fallback to "first window" is
// permitted: an ambiguous or weakened sandbox must never become a crash target.
function selectAnimationSandbox({ windows, baselineIds, appWebContentsId }) {
  assert(Number.isSafeInteger(appWebContentsId) && appWebContentsId > 0, 'The real App renderer must be identified first.')
  const existing = new Set(baselineIds)
  const candidates = windows.filter(window => !existing.has(window.windowId) && window.webContentsId !== appWebContentsId &&
    !window.destroyed && !window.visible && window.animationPage && window.faultMarkerMatched && window.offscreen === true &&
    window.sandbox === true && window.contextIsolation === true && window.nodeIntegration === false && window.preloadAbsent === true)
  assert(candidates.length <= 1, 'Refusing an ambiguous animation sandbox crash target.')
  return candidates[0]
}

async function windowFacts(s, marker) {
  return s.app.evaluate(({ BrowserWindow }, marker) => BrowserWindow.getAllWindows().map(window => {
    const web = window.webContents, preferences = web.getLastWebPreferences(), url = web.getURL()
    let page = ''; if (url.startsWith('data:text/html')) { try { page = decodeURIComponent(url.slice(url.indexOf(',') + 1)) } catch { /* Unreadable URL never becomes an injection target. */ } }
    return { windowId: window.id, webContentsId: web.id, destroyed: window.isDestroyed(), visible: window.isVisible(),
      animationPage: url.startsWith('data:text/html') && page.includes('__hoodAnimationReady') && page.includes('__hoodAnimationFrame'),
      faultMarkerMatched: page.includes(marker), offscreen: web.isOffscreen(), sandbox: preferences.sandbox,
      contextIsolation: preferences.contextIsolation, nodeIntegration: preferences.nodeIntegration, preloadAbsent: !preferences.preload }
  }), marker)
}

async function crashSelectedSandbox(s, candidate, marker, appWebContentsId) {
  return s.app.evaluate(({ BrowserWindow }, expected) => {
    const window = BrowserWindow.fromId(expected.windowId)
    if (!window || window.isDestroyed()) throw Error('The selected animation sandbox disappeared before fault injection.')
    const web = window.webContents, preferences = web.getLastWebPreferences(), url = web.getURL()
    let page = ''; if (url.startsWith('data:text/html')) { try { page = decodeURIComponent(url.slice(url.indexOf(',') + 1)) } catch { /* Fail closed below. */ } }
    if (web.id !== expected.webContentsId || web.id === expected.appWebContentsId || window.isVisible() ||
      web.isOffscreen() !== true || preferences.sandbox !== true || preferences.contextIsolation !== true ||
      preferences.nodeIntegration !== false || preferences.preload || !url.startsWith('data:text/html') ||
      !page.includes('__hoodAnimationReady') || !page.includes('__hoodAnimationFrame') || !page.includes(expected.marker)) {
      throw Error('Animation sandbox identity or isolation changed; refusing renderer crash injection.')
    }
    web.forcefullyCrashRenderer()
    return { windowId: window.id, webContentsId: web.id, mainRendererExcluded: true, identityRecheckedInMain: true,
      injection: 'Electron webContents.forcefullyCrashRenderer on the new hidden production animation sandbox only' }
  }, { ...candidate, appWebContentsId, marker })
}

async function managedOutputHash(s, render) {
  assert.match(render.contentId || '', /^[a-f\d]{64}\.png$/u)
  // The production read bridge may map a registered managed PNG into its
  // display-safe image protocol. Both forms must identify the same real bytes.
  assert(['hoodmagic-workbench://content/' + render.contentId, 'hoodmagic-image://workbench/' + render.contentId].includes(render.previewUrl), 'The result URL must identify the actual registered managed original.')
  const content = await s.app.evaluate(async ({ net }, receipt) => {
    const response = await net.fetch(receipt.previewUrl)
    if (!response.ok) throw Error('Completed managed animation original unavailable: ' + response.status)
    const bytes = Buffer.from(await response.arrayBuffer())
    return { contentId: receipt.contentId, sizeBytes: bytes.length, bytesBase64: bytes.toString('base64'),
      png: bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) }
  }, { contentId: render.contentId, previewUrl: render.previewUrl })
  const bytes = Buffer.from(content.bytesBase64, 'base64'); delete content.bytesBase64
  content.sha256 = digest(bytes); assert.equal(bytes.length, content.sizeBytes)
  assert(content.png && content.sizeBytes > 32)
  assert.equal(content.sha256 + '.png', render.contentId)
  return content
}

async function runCreativeHarnessAnimationFaultsPackagedAcceptance({ s, output = path.join(s.output, 'animation-faults'), returnProjectId }) {
  assert(s?.app && s?.page, 'Reuse the caller existing packaged Electron application and renderer.')
  requireWithin(path.join(root, 'output/creative-harness'), output, 'Fault evidence')
  fs.mkdirSync(output, { recursive: true })
  const marker = 'A07_FAULT_' + randomUUID().replaceAll('-', '_'), validSource = `function render(context: AnimationContext) {\n  const faultMarker = "${marker}";\n  const { ctx, width, height } = context;\n  ctx.fillStyle = "#41b377";\n  ctx.fillRect(10, 10, width / 2, height / 2);\n}`
  const infiniteSource = `function render(context: AnimationContext) { const faultMarker = "${marker}"; while (true) {} }`
  const report = { status: 'Running', startedAt: new Date().toISOString(), evidenceClass: 'Existing unique packaged Windows App / production Main + preload + SQLite + compiler + isolated animation renderer / actual UI edits and cancellation',
    paidRequests: 0, businessPublicApiWrites: 0, modelExecution: 'Unrun; animation fault acceptance uses no model or supplier', checks: [], captures: [], actions: [] }
  const reportFile = path.join(output, 'animation-faults-ui-report.json'), save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const step = async (id, run) => { const row = { id, status: 'Running', startedAt: new Date().toISOString() }; report.checks.push(row); save(); try { Object.assign(row, await run()); row.status = 'Passed' } catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); throw error } finally { row.finishedAt = new Date().toISOString(); save() } }
  const click = async (locator, label) => { if (s.click) await s.click(locator, 'animation faults: ' + label); else { await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded(); await locator.click() } report.actions.push({ via: 'native-mouse', label }); save() }
  const capture = async name => { const file = path.join(output, name + '.png'); await s.page.screenshot({ path: file }); report.captures.push(file); save() }
  const editor = () => s.page.getByTestId('animation-editor'), source = () => editor().getByRole('textbox', { name: /TypeScript \/ JavaScript/u })
  let safeSession = false, animationId, runtime, originalBounds, originalZoom, completed, originalOutput, oldPreviewHash, requestsBefore
  const read = type => s.page.evaluate(({ type, id }) => {
    if (type === 'document') return window.videoTool.animation.get(id)
    if (type === 'renders') return window.videoTool.animation.renders(id)
    if (type === 'versions') return window.videoTool.animation.versions(id)
    throw Error('Read-only animation bridge rejected an unknown operation.')
  }, { type, id: animationId })
  const saveEditor = async () => {
    const action = editor().getByRole('button', { name: labels.save, exact: true })
    await action.waitFor({ state: 'visible' }); await waitFor(() => action.isEnabled(), 'save control enabled')
    await click(action, 'save source and human edits')
    await waitFor(async () => !/未保存|Unsaved/u.test(await editor().locator('.animation-header').innerText()), 'animation UI save completion')
  }
  const sandbox = baselineIds => waitFor(async () => { const windows = await windowFacts(s, marker); report.lastSandboxProbe = { baselineIds, windows }; save(); return selectAnimationSandbox({ windows, baselineIds, appWebContentsId: runtime.appWebContentsId }) }, 'new isolated animation sandbox', 15000)
  const disposed = candidate => waitFor(async () => !(await windowFacts(s, marker)).some(window => window.windowId === candidate.windowId), 'fault sandbox disposed', 25000)
  const assertMain = async () => {
    const live = await s.app.evaluate(({ BrowserWindow }, webContentsId) => {
      const window = BrowserWindow.getAllWindows().find(window => window.webContents.id === webContentsId)
      return { exists: !!window, visible: window?.isVisible(), destroyed: window?.isDestroyed(), urlIsApp: window?.webContents.getURL().includes('/renderer/index.html') }
    }, runtime.appWebContentsId)
    assert(live.exists && live.visible && !live.destroyed && live.urlIsApp, 'The original App window must remain alive and visible.')
    await s.page.getByTestId('animation-editor').waitFor({ state: 'visible' })
    return live
  }
  const demonstrateInteraction = async (suffix, candidate) => {
    await assertMain()
    const title = marker + ' ' + suffix
    await editor().getByRole('textbox', { name: labels.title, exact: true }).fill(title)
    await saveEditor()
    const current = await waitFor(async () => { const value = await read('document'); return value.content.title === title && value }, 'human title edit persisted through production Main')
    assert.equal(current.content.source, infiniteSource)
    if (candidate) assert((await windowFacts(s, marker)).some(window => window.windowId === candidate.windowId), 'The human edit must finish while the isolated fault is still active.')
    return { title, persistedRevision: current.revision, sourceSha256: digest(current.content.source), mainRendererWebContentsId: runtime.appWebContentsId, interactionWhileFaultActive: !!candidate }
  }
  const preservation = async () => {
    const current = await read('document'), retained = (await read('renders')).find(value => value.id === completed.id)
    assert.equal(current.content.source, infiniteSource); assert.equal(await source().inputValue(), infiniteSource)
    assert.equal(retained?.state, 'succeeded'); assert.equal(retained?.contentId, completed.contentId); assert.equal(retained?.entryId, completed.entryId)
    const content = await managedOutputHash(s, retained); assert.deepEqual(content, originalOutput)
    assert.equal(digest(await editor().locator('.animation-stage img').getAttribute('src')), oldPreviewHash)
    return { sourceRevision: current.revision, sourceRetained: true, oldPreviewSha256: oldPreviewHash, completedRenderId: retained.id, original: content }
  }
  const admitPng = async () => {
    const before = await read('renders')
    await click(editor().getByRole('button', { name: 'PNG', exact: true }), 'render current frozen source to PNG')
    const accepted = await waitFor(async () => (await read('renders')).find(value => !before.some(old => old.id === value.id)), 'new immutable PNG render receipt')
    assert.equal(accepted.animationId, animationId); assert.equal(accepted.format, 'png')
    return accepted
  }
  const settled = renderId => waitFor(async () => { const value = (await read('renders')).find(value => value.id === renderId); return value && terminal(value.state) && value }, 'render terminal state', 45000)
  const assertNoPublication = result => { assert.equal(result.contentId, undefined); assert.equal(result.entryId, undefined); assert.equal(result.previewUrl, undefined) }
  try {
    await step('existing-packaged-app-isolated-profile-identity', async () => {
      runtime = await s.app.evaluate(({ app, BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('/renderer/index.html'))
        if (!window) throw Error('The caller actual App renderer is unavailable.')
        return { packaged: app.isPackaged, executable: process.execPath, profile: app.getPath('userData'), appWebContentsId: window.webContents.id, bounds: window.getBounds(), zoom: window.webContents.getZoomFactor() }
      })
      assert(runtime.packaged); assert.equal(path.resolve(runtime.executable).toLowerCase(), path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe').toLowerCase())
      requireWithin(fs.realpathSync(path.join(root, 'tmp')), fs.realpathSync(runtime.profile), 'Actual packaged profile')
      assert.equal(fs.realpathSync(runtime.profile).toLowerCase(), fs.realpathSync(s.profile).toLowerCase())
      safeSession = true; originalBounds = runtime.bounds; originalZoom = runtime.zoom
      requestsBefore = typeof s.modelRequestCount === 'function' ? await s.modelRequestCount() : undefined
      await s.app.evaluate(({ BrowserWindow }, id) => { const window = BrowserWindow.getAllWindows().find(window => window.webContents.id === id); window.setSize(1440, 1000); window.webContents.setZoomFactor(1) }, runtime.appWebContentsId)
      report.runtime = runtime; return { existingAppReused: true, isolatedProfileVerified: true, actualExecutable: runtime.executable, appRenderer: runtime.appWebContentsId }
    })
    await step('native-create-save-and-completed-managed-png', async () => {
      const before = await s.page.evaluate(() => window.videoTool.animation.list())
      await click(s.page.locator('.app-navigation-rail').getByRole('button', { name: labels.animation, exact: true }), 'open top-level animation workspace')
      if (await editor().count()) await click(editor().getByRole('button', { name: labels.back, exact: true }), 'return to animations')
      await click(s.page.getByRole('button', { name: labels.create, exact: true }), 'create dedicated fault-acceptance animation'); await editor().waitFor()
      animationId = (await waitFor(async () => (await s.page.evaluate(() => window.videoTool.animation.list())).find(value => !before.some(old => old.id === value.id)), 'new animation identity')).id
      report.animationId = animationId
      await editor().getByRole('textbox', { name: labels.title, exact: true }).fill(marker)
      await click(editor().getByRole('button', { name: labels.source, exact: true }), 'open editable TypeScript source')
      await source().fill(validSource); await saveEditor()
      const current = await read('document'); assert(current.content.layers.some(layer => layer.kind === 'code' && layer.visible && layer.startFrame === 0)); assert.equal(current.content.source, validSource)
      await click(editor().getByRole('button', { name: labels.preview, exact: true }), 'produce original real sandbox preview')
      await editor().locator('.animation-stage img').waitFor(); oldPreviewHash = digest(await editor().locator('.animation-stage img').getAttribute('src'))
      const accepted = await admitPng(); completed = await settled(accepted.id); assert.equal(completed.state, 'succeeded', completed.error)
      originalOutput = await managedOutputHash(s, completed); await capture('01-completed-original-before-faults')
      return { animationId, completedRenderId: completed.id, sourceRevision: completed.sourceRevision, entryId: completed.entryId, originalOutput, previewSha256: oldPreviewHash }
    })
    await source().fill(infiniteSource); await saveEditor()
    await step('infinite-preview-times-out-while-main-remains-editable', async () => {
      const baselineIds = (await windowFacts(s, marker)).map(window => window.windowId), beforeRenders = (await read('renders')).length, started = Date.now()
      await click(editor().getByRole('button', { name: labels.preview, exact: true }), 'preview actual infinite-loop source')
      const candidate = await sandbox(baselineIds), interaction = await demonstrateInteraction('human edit during hung preview', candidate)
      await capture('02-main-editable-during-infinite-preview')
      await waitFor(async () => /animation_render_timeout|exceeded its time limit/u.test(await editor().locator('.animation-error').innerText().catch(() => '')), 'actual preview timeout visible', 30000)
      await disposed(candidate); assert.equal((await read('renders')).length, beforeRenders)
      const kept = await preservation(); await assertMain(); await capture('03-preview-timeout-source-and-old-output-retained')
      return { elapsedMs: Date.now() - started, sandbox: candidate, interaction, visibleTimeout: await editor().locator('.animation-error').innerText(), noRenderAdmittedByPreview: true, preservation: kept }
    })
    await step('infinite-render-fails-with-bounded-terminal-receipt', async () => {
      const baselineIds = (await windowFacts(s, marker)).map(window => window.windowId), accepted = await admitPng(), candidate = await sandbox(baselineIds)
      const interaction = await demonstrateInteraction('human edit during hung render', candidate), result = await settled(accepted.id)
      assert.equal(result.state, 'failed'); assert.equal(result.error, 'animation_render_timeout'); assertNoPublication(result); await disposed(candidate)
      await waitFor(async () => (await editor().locator('.animation-outputs').innerText()).includes('animation_render_timeout'), 'terminal render diagnostic displayed')
      const kept = await preservation(); await capture('04-hung-render-terminal-timeout')
      return { renderId: result.id, state: result.state, diagnostic: result.error, immutableSourceRevision: result.sourceRevision, humanRevisionAfter: interaction.persistedRevision, interaction, preservation: kept }
    })
    await step('native-ui-cancel-terminates-only-current-render', async () => {
      const baselineIds = (await windowFacts(s, marker)).map(window => window.windowId), accepted = await admitPng(), candidate = await sandbox(baselineIds)
      await waitFor(async () => (await read('renders')).some(value => value.id === accepted.id && value.state === 'rendering'), 'cancellable render actually executing')
      const interaction = await demonstrateInteraction('human edit before cancellation', candidate), cancel = editor().getByRole('button', { name: labels.cancel, exact: true })
      await waitFor(async () => await cancel.count() === 1, 'one actual active render cancel control')
      const started = Date.now(); await click(cancel, 'cancel running sandbox from actual output row'); const result = await settled(accepted.id), elapsedMs = Date.now() - started
      assert.equal(result.state, 'cancelled'); assert(elapsedMs < 5000, 'UI cancellation exceeded five seconds: ' + elapsedMs); assertNoPublication(result); await disposed(candidate)
      const kept = await preservation(); await assertMain(); await capture('05-native-cancel-preserves-source-and-original')
      return { renderId: result.id, state: result.state, elapsedMs, sourceRevision: result.sourceRevision, interaction, preservation: kept }
    })
    await step('targeted-sandbox-renderer-crash-keeps-original-app-operable', async () => {
      const baselineIds = (await windowFacts(s, marker)).map(window => window.windowId), accepted = await admitPng(), candidate = await sandbox(baselineIds)
      await waitFor(async () => (await read('renders')).some(value => value.id === accepted.id && value.state === 'rendering'), 'crash target rendering actual frozen source')
      const injection = await crashSelectedSandbox(s, candidate, marker, runtime.appWebContentsId), result = await settled(accepted.id)
      assert.equal(result.state, 'failed'); assert.equal(result.error, 'animation_renderer_crashed'); assertNoPublication(result); await disposed(candidate)
      const interaction = await demonstrateInteraction('human edit after sandbox crash'), kept = await preservation()
      await click(editor().getByRole('button', { name: labels.versions, exact: true }), 'open actual versions after renderer crash'); await editor().locator('.animation-version-panel').waitFor()
      assert((await read('versions')).length >= 4); await capture('06-app-interactive-after-isolated-renderer-crash')
      await click(editor().getByRole('button', { name: labels.closeVersions, exact: true }), 'close versions after renderer crash')
      return { renderId: result.id, state: result.state, diagnostic: result.error, injection, mainAppInteraction: interaction, preservation: kept }
    })
    await step('subsequent-job-succeeds-and-fault-sources-remain-versioned', async () => {
      await source().fill(validSource); await saveEditor(); const current = await read('document'), accepted = await admitPng(), result = await settled(accepted.id)
      assert.equal(result.state, 'succeeded', result.error); assert.equal(result.sourceRevision, current.revision)
      const content = await managedOutputHash(s, result); assert.deepEqual(content, originalOutput)
      await click(editor().getByRole('button', { name: labels.preview, exact: true }), 'preview valid code after all three fault classes')
      await waitFor(async () => new RegExp('(?:预览版本|Preview revision) r' + current.revision + '(?:\\s|$)', 'u').test(await editor().locator('.animation-preview-facts').innerText()), 'new revision preview succeeded')
      assert.equal(digest(await editor().locator('.animation-stage img').getAttribute('src')), oldPreviewHash)
      const versions = await read('versions'); assert(versions.some(version => version.content.source === infiniteSource)); assert.equal((await read('document')).content.source, validSource)
      await waitFor(async () => !(await windowFacts(s, marker)).some(window => window.animationPage && window.faultMarkerMatched), 'all acceptance sandboxes disposed')
      await assertMain(); await capture('07-subsequent-render-and-preview-succeed')
      const requestsAfter = typeof s.modelRequestCount === 'function' ? await s.modelRequestCount() : undefined
      if (requestsBefore !== undefined) assert.equal(requestsAfter, requestsBefore, 'Animation fault acceptance must make zero model requests.')
      return { subsequentRenderId: result.id, state: result.state, sourceRevision: result.sourceRevision, result: content, priorCompletedRenderId: completed.id, priorOutputRetained: true, faultSourceVersionRetained: true, mainRendererUnchanged: runtime.appWebContentsId, modelRequestsBefore: requestsBefore, modelRequestsAfter: requestsAfter }
    })
    report.status = 'Passed'
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error); await capture('failure').catch(() => {}); throw error }
  finally {
    const restore = { status: 'Passed', geometry: false, originalProject: !returnProjectId }
    try {
      if (safeSession && animationId) {
        // Any failed assertion leaves the diagnostic source in its own project.
        // Wait for bounded production teardown before returning to the caller.
        await waitFor(async () => !(await windowFacts(s, marker)).some(window => window.animationPage && window.faultMarkerMatched), 'final production sandbox teardown', 30000)
      }
      if (safeSession && returnProjectId) {
        const snapshot = (await s.page.evaluate(() => window.videoTool.creative({ type: 'snapshot' }))).snapshot
        const project = snapshot.projects.find(project => project.id === returnProjectId); assert(project, 'Caller parent project must remain available.')
        await click(s.page.locator('.app-navigation-rail').getByRole('button', { name: labels.assistant, exact: true }), 'return to caller creative project')
        const escaped = project.value.title.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), row = s.page.locator('.creative-project-row').filter({ hasText: new RegExp('^' + escaped + '$', 'u') })
        await row.waitFor({ state: 'attached' }); if (!await row.isVisible()) await click(s.page.locator('.creative-tree-toggle'), 'open parent project tree')
        await click(row, 'restore selected parent project'); await s.page.waitForFunction(() => !document.querySelector('.view-stage')?.inert); restore.originalProject = true
      }
      if (safeSession && originalBounds) {
        await s.app.evaluate(({ BrowserWindow }, original) => { const window = BrowserWindow.getAllWindows().find(window => window.webContents.id === original.appWebContentsId); if (!window) throw Error('Original App renderer no longer available.'); window.setBounds(original.bounds); window.webContents.setZoomFactor(original.zoom) }, { appWebContentsId: runtime.appWebContentsId, bounds: originalBounds, zoom: originalZoom })
        restore.geometry = true
      }
    } catch (error) { restore.status = 'Failed'; restore.error = String(error.stack || error); if (report.status === 'Passed') report.status = 'Failed' }
    if (!safeSession) { restore.status = 'Unrun'; restore.reason = 'Packaged isolated-profile preconditions were not established.' }
    report.restoration = restore; report.finishedAt = new Date().toISOString(); save()
  }
  assert.equal(report.status, 'Passed', 'Animation fault acceptance or restoration failed; inspect ' + reportFile)
  return report
}

module.exports = { runCreativeHarnessAnimationFaultsPackagedAcceptance, selectAnimationSandbox }
