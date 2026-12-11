'use strict'

// Reuse the caller's sole packaged App and native OpenCode runtime. The model
// fixture delays a response after an actual animation_get. Business writes are
// actual UI actions or native Agent tools; all public-bridge probes are reads.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { captureNativeWindow } = require('./creative-harness-native-window-capture.cjs')
const root = path.resolve(__dirname, '..')
const digest = value => createHash('sha256').update(value).digest('hex')
const labels = { assistant: /^(创作助手|Creative Assistant)$/u, animation: /^(动画制作|Animation)$/u, back: /^(返回动画列表|Back to animations)$/u, title: /^(动画名称|Animation title)$/u, source: /^(源码|Source)$/u, save: /^(保存|Save)$/u, copy: /^(另存为新工程|Save as a new project)$/u }

function requireWithin(parent, file, label) {
  const relative = path.relative(path.resolve(parent), path.resolve(file))
  assert(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), label + ' must be within ' + parent)
}
function assertConflictFixtureBoundary({ runtime, profile, fixtureUrl }) {
  assert(runtime.packaged, 'Use the actual packaged App.')
  assert.equal(path.resolve(runtime.executable).toLowerCase(), path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe').toLowerCase())
  requireWithin(path.join(root, 'tmp'), runtime.profile, 'Isolated App profile')
  assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(profile).toLowerCase())
  const url = new URL(fixtureUrl)
  assert.equal(url.protocol, 'http:'); assert(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use only the caller local model protocol fixture.')
  assert(!url.username && !url.password, 'The local fixture URL must not contain credentials.')
}
function assertAgentConflictMerge({ original, human, merged, versions, suffix }) {
  assert.equal(human.id, original.id); assert(human.revision > original.revision)
  assert.equal(merged.id, original.id); assert.equal(merged.revision, human.revision + 1)
  const expected = structuredClone(human.content), layer = expected.layers.find(item => item.kind === 'text' && item.visible)
  assert(layer); layer.text += suffix; assert.deepEqual(merged.content, expected, 'The Agent must merge only onto the actual saved human version.')
  for (const document of [original, human, merged]) assert(versions.some(version => version.animationId === document.id && version.revision === document.revision && JSON.stringify(version.content) === JSON.stringify(document.content)), 'All actual source versions must remain recoverable.')
  return { animationId: merged.id, originalRevision: original.revision, humanRevision: human.revision, mergedRevision: merged.revision, textLayerId: layer.id, humanSourceSha256: digest(human.content.source), mergedSourceSha256: digest(merged.content.source) }
}
function assertRetainedDraftCopy({ merged, formalAfterFailure, formalAfterCopy, copy, draft }) {
  assert.deepEqual(formalAfterFailure, merged, 'A stale human save must not change the formal Agent version.')
  assert.deepEqual(formalAfterCopy, merged, 'Saving a separate draft copy must not overwrite the original formal version.')
  assert.notEqual(copy.id, merged.id); assert.equal(copy.revision, 2); assert.deepEqual(copy.content, draft)
  return { originalId: merged.id, originalRevision: merged.revision, copyId: copy.id, copyRevision: copy.revision, sourceSha256: digest(copy.content.source), originalPreserved: true, draftRetained: true }
}

async function runCreativeHarnessAnimationConflictPackagedAcceptance({ s, scenarios, animationId, projectId, output }) {
  assert(s?.app && s?.page && s?.profile && scenarios?.e2e?.snapshot && scenarios?.configure && animationId && projectId)
  output ??= path.join(s.output, 'animation-conflict')
  requireWithin(path.join(root, 'output/creative-harness'), output, 'Conflict evidence'); fs.mkdirSync(output, { recursive: true })
  const reportFile = path.join(output, 'animation-conflict-ui-report.json')
  const report = { status: 'Running', startedAt: new Date().toISOString(), evidenceClass: 'Unique caller packaged App / production Main + preload + SQLite / real native OpenCode / deterministic local model protocol fixture / actual human UI edits', modelEvidence: 'Native expected CAS rejection, reread and merge; not real-model creative quality', paidRequests: 0, businessPublicApiWrites: 0, animationId, projectId, checks: [], actions: [], captures: [] }
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const step = async (id, run) => { const row = { id, status: 'Running', startedAt: new Date().toISOString() }; report.checks.push(row); save(); try { Object.assign(row, await run()); row.status = 'Passed' } catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); throw error } finally { row.finishedAt = new Date().toISOString(); save() } }
  const click = async (locator, label) => { await s.click(locator, 'animation conflict: ' + label); report.actions.push({ via: 'actual UI pointer', label }); save() }
  const button = (scope, name) => scope.getByRole('button', { name, exact: true })
  const nav = name => button(s.page.locator('.app-navigation-rail'), name)
  const editor = () => s.page.getByTestId('animation-editor')
  const title = () => editor().getByRole('textbox', { name: labels.title, exact: true })
  const source = () => editor().getByRole('textbox', { name: /TypeScript \/ JavaScript/u })
  const readDocument = id => s.page.evaluate(id => window.videoTool.animation.get(id), id)
  const readList = () => s.page.evaluate(() => window.videoTool.animation.list())
  const readSnapshot = async () => (await s.page.evaluate(projectId => window.videoTool.creative({ type: 'snapshot', projectId }), projectId)).snapshot
  const stageReady = () => s.page.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
  const capture = async name => { const value = await captureNativeWindow({ application: s.app, page: s.page, file: path.join(output, name + '.png') }); report.captures.push(value); save() }
  const contextsBefore = new Set(scenarios.e2e.snapshot().contexts.map(item => item.key))
  const currentContext = () => scenarios.e2e.snapshot().contexts.filter(item => !contextsBefore.has(item.key) && item.key.startsWith('animation_conflict:'))
  const healthy = () => { const contexts = currentContext(), failed = contexts.find(item => item.failure); if (failed) throw Error(failed.failure); return contexts }
  let release, held, runtime, safeSession = false, original, human, merged, draft, copied, nativeSession
  const gate = new Promise(resolve => { release = resolve })
  const marker = 'CREATIVE_CASE3_CONFLICT ' + randomUUID(), humanTitle = 'A02 human conflict ' + randomUUID().slice(0, 8), suffix = ' · native CAS merge ' + randomUUID().slice(0, 8)
  const openExactAnimation = async () => {
    await click(nav(labels.animation), 'open Animation'); await stageReady()
    if (await editor().count()) await click(button(editor(), labels.back), 'return through real Back to animations')
    await s.page.getByTestId('animation-workspace').waitFor()
    const mapping = await waitFor(async () => {
      const items = await readList(), titles = await s.page.locator('.animation-catalog .animation-project h2').allTextContents()
      if (titles.length !== items.length || titles.some((text, index) => text !== items[index].content.title)) return false
      const index = items.findIndex(item => item.id === animationId); assert(index >= 0)
      return { index, title: items[index].content.title, revision: items[index].revision, animationIds: items.map(item => item.id) }
    }, 'exact animation catalog identity mapping')
    await click(s.page.locator('.animation-catalog .animation-project').nth(mapping.index), 'open exact animation ' + animationId)
    await waitFor(async () => await title().inputValue() === mapping.title, 'actual exact animation title')
    if (!await source().count()) await click(button(editor(), labels.source), 'open real source editor')
    return mapping
  }
  try {
    await step('caller-isolated-package-linked-animation-and-local-model', async () => {
      const window = await s.app.browserWindow(s.page), caller = await window.evaluate(window => ({ id: window.webContents.id }))
      runtime = await s.app.evaluate(({ app, BrowserWindow }, caller) => {
        const windows = BrowserWindow.getAllWindows().filter(window => window.webContents.getURL().includes('/renderer/index.html'))
        if (windows.length !== 1 || windows[0].webContents.id !== caller.id) throw Error('Reuse the unique caller App renderer.')
        const window = windows[0]
        return { packaged: app.isPackaged, executable: process.execPath, profile: app.getPath('userData'), appWebContentsId: window.webContents.id, bounds: window.getBounds(), zoom: window.webContents.getZoomFactor() }
      }, caller)
      runtime.profile = fs.realpathSync(runtime.profile)
      assertConflictFixtureBoundary({ runtime, profile: fs.realpathSync(s.profile), fixtureUrl: s.env?.HOODMAGIC_CREATIVE_FIXTURE_URL })
      const state = await readSnapshot(), parent = state.projects.find(item => item.id === projectId)
      assert(parent && state.links.some(link => link.projectId === projectId && link.value.objectKind === 'animation' && link.value.objectId === animationId), 'The supplied animation must already belong to the exact parent.')
      const settings = (await s.page.evaluate(() => window.videoTool.creative({ type: 'settings' }))).result.settings
      assert(settings.modelId, 'Caller must configure the local fixture as the valid global Agent model before this acceptance.')
      original = await readDocument(animationId); assert(original.content.layers.some(layer => layer.kind === 'text' && layer.visible))
      safeSession = true; report.runtime = runtime
      return { uniqueCallerAppReused: true, originalRevision: original.revision, globalModelId: settings.modelId, linkedProjectId: parent.id }
    })
    const humanSource = original.content.source + '\n// A02 actual human saved ' + randomUUID()
    assert(humanSource.length <= 512000)
    await step('real-runtime-read-held-before-actual-human-save', async () => {
      scenarios.configure({ animationId, case3ConflictHumanTitle: humanTitle, case3ConflictHumanSource: humanSource, case3ConflictAgentSuffix: suffix, case3ConflictAfterRead: async info => { held = { ...info, heldAt: new Date().toISOString() }; await gate } })
      await click(nav(labels.assistant), 'open Creative Assistant'); await stageReady()
      const parent = (await readSnapshot()).projects.find(item => item.id === projectId), row = s.page.locator('.creative-project-row').filter({ hasText: parent.value.title })
      if (!await row.isVisible()) await click(s.page.locator('.creative-tree-toggle'), 'open project tree')
      await click(row, 'select exact parent'); await stageReady()
      if (await s.page.locator('.creative-context').isVisible()) await click(button(s.page.locator('.creative-context'), /^(关闭|Close)$/u), 'close context')
      const sessionsBefore = new Set((await readSnapshot()).sessions.map(session => session.id))
      await click(button(s.page, /^(新会话|New chat)$/u), 'create independent primary native context')
      nativeSession = await waitFor(async () => (await readSnapshot()).sessions.find(session => !sessionsBefore.has(session.id) && session.value.role === 'primary'), 'new primary identity')
      await s.page.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true }).fill(marker)
      await click(button(s.page.locator('.creative-composer'), /^(发送|Send)$/u), 'start real runtime conflict scenario')
      await waitFor(async () => { healthy(); return held }, 'real native animation_get response held', 90000)
      assert.equal(held.document.id, animationId); assert.equal(held.document.revision, original.revision); assert.deepEqual(held.document.content, original.content)
      const active = (await readSnapshot()).sessions.find(session => session.id === nativeSession.id)
      assert(active.value.runtimeSessionId, 'The production primary must have a real runtime session identity.')
      report.nativeSession = { id: active.id, runtimeSessionId: active.value.runtimeSessionId }; report.heldRead = { callId: held.callId, operationId: held.operationId, context: held.context, revision: held.document.revision, heldAt: held.heldAt }
      report.animationSelection = await openExactAnimation()
      await title().fill(humanTitle); await source().fill(humanSource)
      await click(button(editor(), labels.save), 'save actual human version while model response held')
      human = await waitFor(async () => { healthy(); const document = await readDocument(animationId); return document.revision > original.revision && document.content.title === humanTitle && document.content.source === humanSource && document }, 'actual human version committed while held')
      await waitFor(async () => !/未保存|Unsaved/u.test(await editor().locator('.animation-header').innerText()), 'human saved indicator')
      assert.equal(currentContext().length, 1); assert(!currentContext()[0].done)
      await capture('01-human-version-saved-during-real-runtime-hold')
      return { primarySession: report.nativeSession, heldRead: report.heldRead, humanRevision: human.revision, humanSourceSha256: digest(human.content.source), businessMutationPath: 'actual animation title/source/Save controls' }
    })
    await step('native-stale-agent-rejection-reread-and-human-preserving-merge', async () => {
      release()
      await waitFor(async () => { const contexts = healthy(); return contexts.length === 1 && contexts[0].done }, 'native expected rejection and reread/merge completion', 90000)
      merged = await readDocument(animationId)
      const versions = await s.page.evaluate(id => window.videoTool.animation.versions(id), animationId)
      const proof = assertAgentConflictMerge({ original, human, merged, versions, suffix })
      const trace = scenarios.e2e.snapshot().trace.filter(item => item.context === held.context), rejected = trace.filter(item => item.expectedRejection === 'animation_revision_conflict')
      assert.equal(rejected.length, 1); assert.equal(rejected[0].tool, 'animation_save'); assert.equal(rejected[0].evidenceKind, 'native_expected_rejection')
      assert.equal(trace.filter(item => item.tool === 'animation_save').length, 2, 'Exactly one rejected old write and one newly reread merge are allowed.')
      report.nativeToolTrace = trace
      assert.equal(await title().inputValue(), human.content.title); assert.equal(await source().inputValue(), human.content.source)
      assert.match(await editor().locator('.animation-header').innerText(), new RegExp('r' + human.revision + '(?:\\D|$)', 'u'))
      await capture('02-native-agent-conflict-rejected-and-merged')
      return { ...proof, rejectedNativeCall: rejected[0], totalNativeSaveAttempts: 2, staleEditorRevision: human.revision, evidenceBoundary: 'Deterministic local model fixture; native Main CAS rejection and native tool recovery, not creative-quality evidence.' }
    })
    await step('actual-stale-human-ui-save-retains-draft-and-formal-agent-version', async () => {
      const draftSource = human.content.source + '\n// A02 preserved stale UI draft ' + randomUUID()
      draft = { ...structuredClone(human.content), source: draftSource }
      await source().fill(draftSource)
      await click(button(editor(), labels.save), 'attempt actual Save from stale human editor revision')
      await waitFor(async () => /The animation changed\. Re-read the current version before merging your draft\.|animation_revision_conflict/u.test(await editor().locator('.animation-error').innerText().catch(() => '')), 'native UI CAS conflict error')
      assert.equal(await source().inputValue(), draftSource); assert.equal(await title().inputValue(), draft.title)
      assert.match(await editor().locator('.animation-header').innerText(), /未保存|Unsaved/u)
      assert(await button(editor(), labels.copy).isVisible())
      const formalAfterFailure = await readDocument(animationId); assert.deepEqual(formalAfterFailure, merged)
      report.formalAfterFailure = { id: formalAfterFailure.id, revision: formalAfterFailure.revision, sourceSha256: digest(formalAfterFailure.content.source) }
      await capture('03-real-ui-stale-save-refused-draft-retained')
      return { nativeCasRejected: true, staleExpectedRevision: human.revision, formalRevisionRetained: merged.revision, unsavedDraftSourceSha256: digest(draftSource), draftVisible: true, copyRecoveryVisible: true }
    })
    await step('actual-save-as-new-project-recovers-draft-with-new-native-identity', async () => {
      const before = await readList()
      await click(button(editor(), labels.copy), 'recover retained draft using actual Save as a new project')
      copied = await waitFor(async () => {
        const added = (await readList()).filter(document => !before.some(previous => previous.id === document.id))
        assert(added.length <= 1, 'Recovery must create only one independent native animation.')
        return added[0]?.revision === 2 && added[0]
      }, 'native recovered copy identity and saved source')
      const formalAfterCopy = await readDocument(animationId), proof = assertRetainedDraftCopy({ merged, formalAfterFailure: merged, formalAfterCopy, copy: copied, draft })
      await waitFor(async () => !/未保存|Unsaved/u.test(await editor().locator('.animation-header').innerText()), 'recovered independent copy saved')
      assert.equal(await source().inputValue(), draft.source)
      await capture('04-independent-new-engineering-retains-human-draft')
      report.recoveredCopy = proof
      return { ...proof, recoveryPath: 'actual Save as a new project control; production create/save; no hidden Canvas or public mutation probe' }
    })
    report.status = 'Passed'
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error); await capture('failure').catch(() => {}); throw error }
  finally {
    release(); scenarios.configure({ case3ConflictAfterRead: undefined })
    report.fixtureGateReleased = true; report.fixtureContext = currentContext()
    if (safeSession) {
      try { await s.app.evaluate(({ BrowserWindow }, runtime) => { const window = BrowserWindow.getAllWindows().find(window => window.webContents.id === runtime.appWebContentsId); if (!window) throw Error('Caller App renderer unavailable.'); window.setBounds(runtime.bounds); window.webContents.setZoomFactor(runtime.zoom) }, runtime); report.geometryRestored = true }
      catch (error) { report.geometryRestored = false; report.restorationError = String(error); if (report.status === 'Passed') report.status = 'Failed' }
    }
    report.finishedAt = new Date().toISOString(); save()
  }
  assert.equal(report.status, 'Passed', 'Inspect ' + reportFile)
  return report
}

module.exports = { runCreativeHarnessAnimationConflictPackagedAcceptance, assertConflictFixtureBoundary, assertAgentConflictMerge, assertRetainedDraftCopy }
