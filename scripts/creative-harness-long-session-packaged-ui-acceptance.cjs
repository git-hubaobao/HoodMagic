'use strict'

// Reuse the caller's unique packaged App. All business mutations are visible UI
// actions. The only preload write is an explicitly reported preference preset.
// A closed, empty UI-exported archive is changed offline to seed saved history;
// the helper never opens SQLite, changes a live profile, or submits paid work.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { createRequire } = require('node:module')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { captureNativeWindow } = require('./creative-harness-native-window-capture.cjs')

const root = path.resolve(__dirname, '..')
const appRequire = createRequire(path.join(root, 'apps/video-tool/package.json'))
const yauzl = appRequire('yauzl'), yazl = appRequire('yazl')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const jsonBytes = value => Buffer.from(JSON.stringify(value) + '\n', 'utf8')
const MESSAGE_COUNT = 2407
const labels = {
  assistant: /^(创作助手|Creative Assistant)$/u,
  context: /^(项目上下文|Project context)$/u,
  close: /^(关闭|Close)$/u,
  request: /^(创作需求|Creative request)$/u,
  earlier: /^(加载更早消息|Load earlier messages)$/u,
  activity: /^(查看新活动|View new activity)$/u,
}

function requireWithin(base, target, label) {
  const relative = path.relative(path.resolve(base), path.resolve(target))
  assert(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), label + ' must stay inside ' + base)
  return path.resolve(target)
}

function readArchiveEntries(file) {
  return new Promise((resolve, reject) => yauzl.open(file, { lazyEntries: true }, (error, zip) => {
    if (error) return reject(error)
    const entries = new Map()
    const fail = error => { zip.close(); reject(error) }
    zip.on('error', fail); zip.on('end', () => resolve(entries))
    zip.on('entry', entry => {
      if (!['manifest.json', 'project.json'].includes(entry.fileName) || entries.has(entry.fileName) || entry.uncompressedSize > 16 * 1024 * 1024) return fail(Error('Long-session fixture requires exactly one empty project and its manifest.'))
      zip.openReadStream(entry, (error, stream) => {
        if (error) return fail(error)
        const chunks = []; let length = 0
        stream.on('error', fail); stream.on('data', chunk => { length += chunk.length; if (length > 16 * 1024 * 1024) fail(Error('Archive fixture entry exceeded its bound.')); else chunks.push(chunk) })
        stream.on('end', () => { entries.set(entry.fileName, Buffer.concat(chunks)); zip.readEntry() })
      })
    })
    zip.readEntry()
  }))
}

function writeArchiveEntries(file, entries) {
  return new Promise((resolve, reject) => {
    const zip = new yazl.ZipFile(), destination = fs.createWriteStream(file, { flags: 'wx' })
    zip.outputStream.on('error', reject); destination.on('error', reject); destination.on('close', resolve)
    zip.outputStream.pipe(destination)
    for (const [name, bytes] of entries) zip.addBuffer(bytes, name)
    zip.end()
  })
}

/** Offline fixture precondition: the archive was exported from a newly created,
 * empty parent. Refuse any native task/original/document/runtime closure rather
 * than discarding a real project's content to make the fixture convenient. */
async function createLongSessionArchiveFixture({ source, destination, title, marker, count = MESSAGE_COUNT }) {
  assert(Number.isSafeInteger(count) && count >= 201 && count <= 5000)
  assert(typeof title === 'string' && title.trim() && title.length <= 200)
  assert(typeof marker === 'string' && /^[A-Za-z0-9_-]{8,100}$/u.test(marker))
  const entries = await readArchiveEntries(source)
  assert.equal(entries.size, 2)
  const manifest = JSON.parse(entries.get('manifest.json')), payload = JSON.parse(entries.get('project.json'))
  assert.equal(manifest.format, 'hoodmagic-creative'); assert.equal(manifest.version, 1)
  assert.equal(manifest.files.length, 1); assert.equal(manifest.files[0].path, 'project.json')
  assert.equal(manifest.files[0].sha256, digest(entries.get('project.json')))
  assert.equal(manifest.files[0].sizeBytes, entries.get('project.json').length)
  assert.equal(payload.version, 1); assert(payload.project?.sourceId)
  for (const key of ['tasks', 'documents', 'links', 'directors', 'animations', 'originals', 'workHistory']) assert.deepEqual(payload[key], [], 'Export a new empty parent; existing ' + key + ' must be retained.')
  assert.deepEqual(payload.storyboards, { version: 1, scope: 'history', books: [], contents: [] })
  assert.equal(payload.sessions.length, 1)
  const session = payload.sessions[0]
  assert.equal(session.value.role, 'primary'); assert.deepEqual(session.value.messages, []); assert.equal(session.value.draft, '')
  assert(!session.value.runtimeSessionId, 'The archive fixture cannot retain a runtime binding.')
  const sourceSha256 = digest(fs.readFileSync(source)), timestamp = Date.UTC(2026, 10, 1)
  payload.project.title = title; payload.project.brief = 'Explicit offline saved-history fixture; these historical messages are not Agent execution evidence.'
  session.value.title = 'Saved history / 已保存历史'; session.value.draft = ''
  session.value.messages = Array.from({ length: count }, (_, index) => ({
    id: `${marker}-message-${String(index).padStart(5, '0')}`,
    role: index % 2 ? 'assistant' : 'user',
    text: `${marker}_MSG_${String(index).padStart(5, '0')}\n${'已保存的可读上下文与独立历史；原始身份在导入后映射。 '.repeat(8)}\n${'LongUnbrokenSavedContext'.repeat(24)}`,
    createdAt: new Date(timestamp + index * 1000).toISOString(),
  }))
  delete session.value.messageCount
  const bytes = jsonBytes(payload)
  manifest.packageId = 'long-session-' + randomUUID(); manifest.createdAt = new Date().toISOString()
  manifest.files = [{ path: 'project.json', sha256: digest(bytes), sizeBytes: bytes.length }]
  await writeArchiveEntries(destination, new Map([['project.json', bytes], ['manifest.json', jsonBytes(manifest)]]))
  const verified = await readArchiveEntries(destination), checked = JSON.parse(verified.get('manifest.json'))
  assert.equal(checked.files[0].sha256, digest(verified.get('project.json')))
  assert.equal(checked.files[0].sizeBytes, verified.get('project.json').length)
  assert.equal(digest(fs.readFileSync(source)), sourceSha256, 'Offline fixture creation must preserve the original UI export.')
  return { source, sourceSha256, destination, archiveSha256: digest(fs.readFileSync(destination)), title, marker, messageCount: count, originalSourceProjectId: payload.project.sourceId,
    originalSourceSessionId: session.id, packageId: manifest.packageId, projectJsonSha256: checked.files[0].sha256, projectJsonSizeBytes: checked.files[0].sizeBytes,
    fixtureOnly: true, historicalAgentExecutionClaim: false }
}

async function creativeRead(s, request) {
  assert(['snapshot', 'sessionMessages', 'settings'].includes(request.type), 'The long-session public read bridge rejects business mutations.')
  return s.page.evaluate(request => window.videoTool.creative(request), request)
}
const projectSnapshot = async (s, projectId) => (await creativeRead(s, { type: 'snapshot', ...(projectId ? { projectId } : {}) })).snapshot
const click = async (s, locator, label) => { if (s.click) return s.click(locator, 'long session: ' + label); await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded(); await locator.click() }
const button = (s, name) => s.page.getByRole('button', { name, exact: true })

async function selectProject(s, project) {
  const row = s.page.locator('.creative-project-row').filter({ hasText: new RegExp('^' + project.value.title.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&') + '$', 'u') })
  await row.waitFor({ state: 'attached' })
  if (!await row.isVisible()) await click(s, s.page.locator('.creative-tree-toggle'), 'open project tree')
  await click(s, row, 'select ' + project.value.title)
  await s.page.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
  await s.page.getByRole('textbox', { name: labels.request, exact: true }).waitFor()
}

async function closeContext(s) {
  const context = s.page.locator('.creative-context')
  if (await context.isVisible()) await click(s, context.getByRole('button', { name: labels.close, exact: true }), 'close project context')
}

async function oneShotChooser(s, kind, file, action) {
  const actualFile = kind === 'save' ? path.join(fs.realpathSync(path.dirname(file)), path.basename(file)) : fs.realpathSync(file)
  requireWithin(fs.realpathSync(path.join(root, 'tmp')), actualFile, 'Chooser fixture')
  await s.app.evaluate(({ dialog }, { kind, file }) => {
    if (globalThis.__creativeLongSessionChooser) throw Error('Another long-session native chooser fixture is active.')
    const name = kind === 'save' ? 'showSaveDialog' : 'showOpenDialog', original = dialog[name]
    globalThis.__creativeLongSessionChooser = { name, original }
    dialog[name] = async () => { dialog[name] = original; delete globalThis.__creativeLongSessionChooser; return kind === 'save' ? { canceled: false, filePath: file } : { canceled: false, filePaths: [file] } }
  }, { kind, file })
  try { return await action() }
  finally { await s.app.evaluate(({ dialog }) => { const saved = globalThis.__creativeLongSessionChooser; if (saved) { dialog[saved.name] = saved.original; delete globalThis.__creativeLongSessionChooser } }) }
}

// Geometry/scroll probes read actual DOM only. They never set scrollTop or invoke
// React handlers; user scrolling below is native Playwright mouse-wheel input.
async function geometry(s, anchor) {
  return s.page.evaluate(anchor => {
    const scroller = document.querySelector('.creative-messages'); if (!scroller) return null
    const box = scroller.getBoundingClientRect(), articles = [...scroller.querySelectorAll('.creative-message')]
    const text = article => article.querySelector(':scope > div')?.textContent?.split('\n')[0] ?? ''
    const target = anchor ? articles.find(article => text(article) === anchor) : articles.find(article => { const r = article.getBoundingClientRect(); return r.bottom > box.top + 1 && r.top < box.bottom - 1 })
    const workspace = document.querySelector('.creative-workspace'), composer = document.querySelector('.creative-composer')
    const extent = element => { if (!element) return null; const rect = element.getBoundingClientRect(); return { top: rect.top - box.top + scroller.scrollTop, bottom: rect.bottom - box.top + scroller.scrollTop, height: rect.height } }
    const activities = [...scroller.querySelectorAll('.creative-activity')].map(element => ({ summary: element.querySelector('summary')?.textContent, open: element.open, extent: extent(element) }))
    return { scrollTop: scroller.scrollTop, scrollHeight: scroller.scrollHeight, clientHeight: scroller.clientHeight, clientWidth: scroller.clientWidth, scrollWidth: scroller.scrollWidth,
      bottomGap: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight, renderedCount: articles.length,
      anchor: target ? text(target) : null, anchorOffset: target ? target.getBoundingClientRect().top - box.top : null,
      anchorExtent: extent(target), firstMessageExtent: extent(articles[0]), lastMessageExtent: extent(articles.at(-1)),
      historyButtonExtent: extent(scroller.querySelector(':scope > button')), activities,
      indices: articles.map(text).map(value => /_MSG_(\d{5})$/u.exec(value)?.[1]).filter(Boolean).map(Number),
      viewport: { width: innerWidth, height: innerHeight }, documentWidth: document.documentElement.scrollWidth,
      workspaceWidth: workspace?.clientWidth, workspaceScrollWidth: workspace?.scrollWidth,
      composerWidth: composer?.clientWidth, composerScrollWidth: composer?.scrollWidth,
      scrollerRect: { x: box.x, y: box.y, width: box.width, height: box.height }, theme: document.documentElement.dataset.theme, language: document.documentElement.lang }
  }, anchor)
}

async function wheelMessages(s, deltaY) {
  const box = await s.page.locator('.creative-messages').boundingBox(); assert(box)
  await s.page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 150))
  await s.page.mouse.wheel(0, deltaY)
}

async function scrollTop(s) {
  for (let index = 0; index < 8; index++) { if ((await geometry(s)).scrollTop <= 1) return; await wheelMessages(s, -2_000_000); await s.page.waitForTimeout(100) }
  assert((await geometry(s)).scrollTop <= 1, 'Native wheel must reach the history beginning.')
}

async function setZoom(s, factor) {
  await s.app.evaluate(({ BrowserWindow }, factor) => {
    const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('/renderer/index.html'))
    if (!window) throw Error('The existing packaged renderer window is unavailable.')
    window.webContents.setZoomFactor(factor)
  }, factor)
}

async function loadEarlier(s, expectedCount) {
  await scrollTop(s)
  const action = button(s, labels.earlier); await action.waitFor(); await action.scrollIntoViewIfNeeded()
  const before = await geometry(s); assert(before.anchor, 'A visible original message must anchor the history page.')
  const started = performance.now()
  await click(s, action, 'load previous 100 saved messages')
  await waitFor(async () => (await geometry(s)).renderedCount === expectedCount, 'earlier history page rendered')
  await s.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const after = await geometry(s, before.anchor)
  assert(after.anchor, 'Earlier loading must retain the exact visible message.')
  assert(Math.abs(after.anchorOffset - before.anchorOffset) <= 3, 'Earlier loading moved the visible message anchor: ' + JSON.stringify({ before, after }))
  // Incremental activity cards arrive below the unchanged last message while a
  // history page loads. Their measured height must not move an upper reader.
  // Account for that tail separately; retain the strict exact-message anchor.
  const tailBefore = before.scrollHeight - before.lastMessageExtent.bottom
  const tailAfter = after.scrollHeight - after.lastMessageExtent.bottom
  const tailDelta = tailAfter - tailBefore
  const prependDelta = after.scrollHeight - before.scrollHeight - tailDelta
  assert(Math.abs(after.scrollTop - before.scrollTop - prependDelta) <= 3, 'History prepend must compensate the history height independently of activity below the last message: ' + JSON.stringify({ expectedCount, scrollTopDelta: after.scrollTop - before.scrollTop, scrollHeightDelta: after.scrollHeight - before.scrollHeight, tailDelta, prependDelta, before, after }))
  assert.equal(new Set(after.indices).size, after.indices.length, 'No history page may duplicate a message.')
  return { renderedCount: after.renderedCount, elapsedMs: performance.now() - started, firstIndex: after.indices[0], lastIndex: after.indices.at(-1),
    anchor: before.anchor, anchorOffsetBefore: before.anchorOffset, anchorOffsetAfter: after.anchorOffset, scrollTopBefore: before.scrollTop, scrollTopAfter: after.scrollTop, scrollHeightBefore: before.scrollHeight, scrollHeightAfter: after.scrollHeight, tailBefore, tailAfter, tailDelta, prependDelta }
}

function assertNoOverflow(metrics) {
  assert(metrics.clientHeight > 0 && metrics.clientWidth > 0)
  assert(metrics.documentWidth <= metrics.viewport.width + 1, 'The complete window has horizontal overflow.')
  assert(metrics.scrollWidth <= metrics.clientWidth + 1, 'Long unbroken message text has horizontal overflow.')
  assert(metrics.workspaceScrollWidth <= metrics.workspaceWidth + 1, 'The assistant workspace has horizontal overflow.')
  assert(metrics.composerScrollWidth <= metrics.composerWidth + 1, 'The request composer has horizontal overflow.')
}

async function runCreativeHarnessLongSessionPackagedAcceptance({ s, output = path.join(s.output, 'long-session'), returnProjectId }) {
  assert(s?.app && s?.page && typeof s.modelRequestCount === 'function', 'Reuse one existing packaged session and local model fixture.')
  requireWithin(path.join(root, 'output/creative-harness'), output, 'Long-session evidence')
  fs.mkdirSync(output, { recursive: true })
  const report = { status: 'Running', startedAt: new Date().toISOString(), evidenceClass: 'Existing unique packaged Windows App / production Main / UI-imported saved history / actual OpenCode runtime with local model protocol fixture',
    historicalFixture: { messageCount: MESSAGE_COUNT, historicalAgentExecutionClaim: false, seedMethod: 'UI export of an empty throwaway project, offline hash-bound archive transformation, UI import' },
    businessPublicApiWrites: 0, preferencePresetsViaPublicApi: true, paidRequests: 0, checks: [], captures: [] }
  const reportFile = path.join(output, 'long-session-ui-report.json'), save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const step = async (id, run) => { const row = { id, status: 'Running' }; report.checks.push(row); save(); try { Object.assign(row, await run()); row.status = 'Passed' } catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); throw error } finally { save() } }
  const capture = async name => { const file = path.join(output, name + '.png'); const facts = await captureNativeWindow({ application: s.app, page: s.page, file }); report.captures.push(file); (report.captureFacts ??= []).push(facts); save() }
  let preferences, originalBounds, originalZoom, imported, sourceProject, primary, fixture, temporary, safeSession = false
  const presetPreferences = async patch => s.page.evaluate(patch => window.videoTool.patchUserPreferences({ clientId: 'creative-long-session-acceptance', operationId: crypto.randomUUID(), sequence: Date.now(), patch }), patch)
  try {
    await step('isolated-profile-and-local-model-preconditions', async () => {
      const runtime = await s.app.evaluate(({ app, BrowserWindow }) => ({ packaged: app.isPackaged, executable: process.execPath, profile: app.getPath('userData'), fixtureUrl: process.env.HOODMAGIC_CREATIVE_FIXTURE_URL,
        bounds: BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('/renderer/index.html'))?.getBounds(),
        zoom: BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('/renderer/index.html'))?.webContents.getZoomFactor() }))
      assert(runtime.packaged); assert.equal(path.resolve(runtime.executable).toLowerCase(), path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe').toLowerCase())
      requireWithin(fs.realpathSync(path.join(root, 'tmp')), fs.realpathSync(runtime.profile), 'Actual packaged profile')
      assert.equal(fs.realpathSync(runtime.profile).toLowerCase(), fs.realpathSync(s.profile).toLowerCase())
      const url = new URL(runtime.fixtureUrl); assert.equal(url.protocol, 'http:'); assert(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Only a local model fixture is permitted.')
      safeSession = true
      const settings = await s.page.evaluate(() => window.videoTool.getSettings())
      preferences = { appearanceTheme: settings.appearanceTheme, interfaceLanguage: settings.interfaceLanguage }; originalBounds = runtime.bounds; originalZoom = runtime.zoom
      temporary = fs.mkdtempSync(path.join(root, 'tmp/creative-harness-long-session-'))
      report.runtime = runtime; report.temporary = temporary; return { isolatedProfileVerified: true, actualExecutable: runtime.executable, localFixtureOrigin: url.origin, existingAppReused: true }
    })
    await setZoom(s, 1); await s.setSize(1320, 940)
    await click(s, s.page.locator('.app-navigation-rail').getByRole('button', { name: labels.assistant, exact: true }), 'open assistant')
    await s.page.getByTestId('creative-assistant').waitFor(); await closeContext(s)
    await step('ui-export-empty-parent-and-offline-saved-history-fixture', async () => {
      const before = await s.modelRequestCount(), title = 'Long-session source ' + randomUUID().slice(0, 8)
      await click(s, button(s, /^(新建项目|New project)$/u).first(), 'create an empty source parent')
      await s.page.getByRole('textbox', { name: /^(项目名称|Project name)$/u, exact: true }).fill(title)
      await click(s, button(s, /^(建立项目|Create project)$/u), 'save empty source parent')
      sourceProject = await waitFor(async () => (await projectSnapshot(s)).projects.find(item => item.value.title === title), 'empty source project')
      await selectProject(s, sourceProject)
      await click(s, button(s, labels.context), 'open empty project export controls')
      const source = path.join(temporary, 'empty-ui-export.hoodcreative')
      await oneShotChooser(s, 'save', source, async () => {
        await click(s, button(s, /^(导出项目|Export project)$/u), 'export the empty project through Main')
        await waitFor(() => fs.existsSync(source) && fs.statSync(source).size > 0, 'empty UI archive export')
        await waitFor(async () => !await button(s, /^(导出项目|Export project)$/u).isDisabled(), 'durable export receipt')
      })
      const marker = 'LONG_HISTORY_' + randomUUID().replace(/-/gu, ''), destination = path.join(temporary, 'history-2407.hoodcreative')
      fixture = await createLongSessionArchiveFixture({ source, destination, title: 'Long saved history ' + marker.slice(-8), marker })
      fs.copyFileSync(source, path.join(output, 'empty-ui-export.hoodcreative')); fs.copyFileSync(destination, path.join(output, 'history-2407-fixture.hoodcreative'))
      assert.equal(await s.modelRequestCount(), before)
      report.fixture = fixture; return { ...fixture, exportVia: 'visible UI + one-shot native chooser return', requestCountUnchanged: true }
    })
    await step('ui-import-remaps-history-and-main-transports-only-tail-100', async () => {
      await closeContext(s)
      const before = await s.modelRequestCount(), prior = new Set((await projectSnapshot(s)).projects.map(project => project.id))
      await oneShotChooser(s, 'open', fixture.destination, async () => {
        await click(s, s.page.locator('.creative-tree').getByRole('button', { name: /^(导入项目|Import project)$/u, exact: true }), 'import declared saved history')
        imported = await waitFor(async () => (await projectSnapshot(s)).projects.find(project => !prior.has(project.id) && project.value.title === fixture.title), 'UI-imported parent')
      })
      assert.notEqual(imported.id, sourceProject.id)
      const started = performance.now(), state = await projectSnapshot(s, imported.id), elapsedMs = performance.now() - started
      primary = state.sessions.find(session => session.projectId === imported.id && session.value.role === 'primary'); assert(primary)
      assert.notEqual(primary.id, fixture.originalSourceSessionId); assert.equal(primary.value.messageCount, MESSAGE_COUNT); assert.equal(primary.value.messages.length, 100)
      assert(!primary.value.runtimeSessionId); assert.equal(state.tasks.length, 0); assert.equal(state.work.length, 0)
      assert.deepEqual(primary.value.messages.map(message => message.text.split('\n')[0]), Array.from({ length: 100 }, (_, index) => `${fixture.marker}_MSG_${String(MESSAGE_COUNT - 100 + index).padStart(5, '0')}`))
      assert(primary.value.messages.every(message => message.id.startsWith('imported-message-')))
      assert.equal(await s.modelRequestCount(), before)
      await selectProject(s, imported); await closeContext(s)
      await waitFor(async () => (await geometry(s))?.renderedCount === 100, 'initial saved-message tail')
      report.projectId = imported.id; report.sessionId = primary.id
      return { projectId: imported.id, sessionId: primary.id, messageCount: primary.value.messageCount, snapshotMessages: 100, snapshotBytes: Buffer.byteLength(JSON.stringify(state)), observedSnapshotMs: elapsedMs, requestCountUnchanged: true }
    })
    for (const [appearanceTheme, interfaceLanguage] of [['dark', 'zh'], ['light', 'zh'], ['dark', 'en'], ['light', 'en']]) await step('scroll-and-narrow-' + interfaceLanguage + '-' + appearanceTheme, async () => {
      await presetPreferences({ appearanceTheme, interfaceLanguage }); await s.page.reload(); await s.page.locator('.app-settings-button').waitFor()
      await setZoom(s, 1); await s.setSize(1320, 940)
      await click(s, s.page.locator('.app-navigation-rail').getByRole('button', { name: labels.assistant, exact: true }), 'restore assistant after preference preset')
      await selectProject(s, imported); await closeContext(s)
      await waitFor(async () => (await geometry(s))?.renderedCount === 100, 'tail-only render after reload')
      await waitFor(async () => (await geometry(s)).bottomGap < 3, 'new history view initially follows its tail')
      const initial = await geometry(s); assert.equal(initial.theme, appearanceTheme); assert.equal(initial.language, interfaceLanguage === 'zh' ? 'zh-CN' : 'en-US'); assertNoOverflow(initial)
      const page = await loadEarlier(s, 200); await capture('desktop-' + interfaceLanguage + '-' + appearanceTheme)
      // Production has a 980px physical minimum. Use genuine native zoom to
      // reach a narrow CSS viewport without assuming setSize bypasses it.
      await s.setSize(1000, 1025); await setZoom(s, 1.25)
      await waitFor(async () => (await geometry(s)).viewport.width <= 860, 'actual narrow native window')
      const narrow = await geometry(s); assertNoOverflow(narrow)
      await capture('narrow-' + interfaceLanguage + '-' + appearanceTheme)
      await setZoom(s, 1); await s.setSize(1320, 940)
      return { preferencePresetVia: 'public preference API only; no business mutation API', initial: { ...initial, indices: [initial.indices[0], initial.indices.at(-1)] }, earlierPage: page,
        narrow: { ...narrow, nativeWindowRequest: { width: 1000, height: 1025 }, zoomFactor: 1.25, indices: [narrow.indices[0], narrow.indices.at(-1)] } }
    })
    await step('all-2407-messages-load-through-native-ui-with-stable-anchors', async () => {
      const pages = [], initial = await geometry(s); let count = initial.renderedCount
      while (count < MESSAGE_COUNT) { count = Math.min(MESSAGE_COUNT, count + 100); pages.push(await loadEarlier(s, count)) }
      const complete = await geometry(s); assert.equal(complete.renderedCount, MESSAGE_COUNT)
      assert.deepEqual(complete.indices, Array.from({ length: MESSAGE_COUNT }, (_, index) => index))
      assert.equal(await button(s, labels.earlier).count(), 0, 'The cursor must end after the oldest exact message.')
      assertNoOverflow(complete); await capture('all-history-complete-native-pagination')
      report.historyPages = pages
      return { initiallyRendered: initial.renderedCount, additionalPages: pages.length, finalRendered: complete.renderedCount, uniqueHistoricalIndices: complete.indices.length, earliestIndex: complete.indices[0], latestIndex: complete.indices.at(-1), stableAnchorPages: pages.length, pageEvidence: pages }
    })
    await step('actual-opencode-new-activity-preserves-reader-position-until-explicit-follow', async () => {
      const settings = (await creativeRead(s, { type: 'settings' })).result.settings
      assert(settings.modelId, 'The existing isolated run must already configure its local model fixture.')
      await click(s, button(s, /^(Agent 模型|Agent model)$/u), 'select the configured local fixture model')
      const options = s.page.getByRole('option'); let selected = false
      for (let index = 0; index < await options.count(); index++) if (await options.nth(index).getAttribute('data-value') === settings.modelId) { await click(s, options.nth(index), 'use existing local fixture model'); selected = true; break }
      assert(selected, 'The configured model must be a visible ready model option.')
      await waitFor(async () => (await projectSnapshot(s, imported.id)).projects.find(project => project.id === imported.id)?.value.modelId === settings.modelId, 'model selection persisted')
      // SelectMenu deliberately leaves its list open after a choice. A real
      // pointer click outside the list is part of the normal edit workflow;
      // filling a covered textarea alone does not model that interaction.
      const composer = s.page.getByRole('textbox', { name: labels.request, exact: true })
      await click(s, composer, 'focus actual composer and dismiss persistent model menu')
      await waitFor(async () => await button(s, /^(Agent 模型|Agent model)$/u).getAttribute('aria-expanded') === 'false', 'model menu dismissed by composer pointer')
      const draftProbe = async () => {
        const state = await projectSnapshot(s, imported.id)
        const ui = await s.page.evaluate(() => ({
          projectId: sessionStorage.getItem('creative-project'), sessionId: sessionStorage.getItem('creative-session'),
          selectedProjectTitle: document.querySelector('.creative-project-row[aria-pressed="true"]')?.textContent,
          selectedSessionTitle: document.querySelector('.creative-children button[aria-pressed="true"]')?.textContent,
          draft: document.querySelector('.creative-composer textarea')?.value,
          error: document.querySelector('.creative-error')?.textContent,
          modelMenuExpanded: document.querySelector('.creative-composer button[aria-haspopup="listbox"]')?.getAttribute('aria-expanded'),
        }))
        return { expectedProjectId: imported.id, expectedSessionId: primary.id, ui,
          sessions: state.sessions.filter(session => session.projectId === imported.id).map(session => ({ id: session.id, revision: session.revision, role: session.value.role, title: session.value.title, draft: session.value.draft, runtimeSessionId: session.value.runtimeSessionId })) }
      }
      report.liveActivityPreparation = { beforeFill: await draftProbe() }; save()
      assert.equal(report.liveActivityPreparation.beforeFill.ui.projectId, imported.id, 'The actual composer must belong to the imported parent.')
      assert.equal(report.liveActivityPreparation.beforeFill.ui.sessionId, primary.id, 'The actual composer must belong to the imported primary session.')
      const marker = 'LONG_SESSION_LIVE_' + randomUUID() + ': 请整理新的产品文案与素材说明，保留原有历史，只在当前项目交付。'
      await composer.fill(marker)
      try { await waitFor(async () => (await projectSnapshot(s, imported.id)).sessions.find(session => session.id === primary.id)?.value.draft === marker, 'UI draft saved before reader scroll') }
      catch (error) { report.liveActivityPreparation.draftFailure = await draftProbe(); save(); throw error }
      report.liveActivityPreparation.afterDraftSave = await draftProbe(); save()
      if (await button(s, labels.activity).isVisible()) await click(s, button(s, labels.activity), 'clear old activity before measuring new runtime activity')
      await wheelMessages(s, -850)
      await waitFor(async () => (await geometry(s)).bottomGap > 300, 'native user scroll away from live bottom')
      await s.page.waitForTimeout(200)
      const before = await geometry(s), requestsBefore = await s.modelRequestCount(), beforeState = await projectSnapshot(s, imported.id), beforeSequence = beforeState.lastSequence
      await click(s, s.page.locator('.creative-composer').getByRole('button', { name: /^(发送|Send)$/u, exact: true }), 'send normal demand through actual local OpenCode runtime')
      const state = await waitFor(async () => {
        const state = await projectSnapshot(s, imported.id), session = state.sessions.find(session => session.id === primary.id)
        const newUser = session?.value.messages.find(message => message.role === 'user' && message.text === marker)
        const newAssistant = session?.value.messages.find(message => message.role === 'assistant' && !message.text.startsWith(fixture.marker) && newUser && Date.parse(message.createdAt) >= Date.parse(newUser.createdAt))
        const work = state.work.filter(work => work.projectId === imported.id)
        if (work.some(work => ['failed', 'reconciliation_required'].includes(work.value.state))) throw Error('The ordinary local runtime request failed: ' + JSON.stringify(work.map(work => ({ id: work.id, state: work.value.state }))))
        return newUser && newAssistant && session.value.runtimeSessionId && work.every(work => work.value.state === 'succeeded') && state
      }, 'actual runtime response while reading saved history', 180000)
      await button(s, labels.activity).waitFor()
      const retained = await geometry(s, before.anchor), requestsAfter = await s.modelRequestCount(), session = state.sessions.find(session => session.id === primary.id)
      assert(requestsAfter > requestsBefore); assert(retained.bottomGap > 300, 'New activity must not force an upper-history reader to the bottom.')
      assert.equal(retained.anchor, before.anchor); assert(Math.abs(retained.anchorOffset - before.anchorOffset) <= 3, 'New runtime activity moved the visible historical message.')
      assert(Math.abs(retained.scrollTop - before.scrollTop) <= 3, 'New runtime activity changed reader scrollTop.')
      const events = state.events.filter(event => event.sequence > beforeSequence && event.type === 'runtime_activity')
      assert(events.some(event => event.data?.runtimeSessionId === session.value.runtimeSessionId), 'Production Main must observe the actual native runtime session activity.')
      await capture('runtime-new-activity-reader-anchor-retained')
      await click(s, button(s, labels.activity), 'explicitly view new activity and resume following')
      await waitFor(async () => (await geometry(s)).bottomGap < 3, 'explicit follow reaches the live bottom')
      const followed = await geometry(s); assertNoOverflow(followed); await capture('runtime-new-activity-explicit-follow')
      return { marker, runtimeSessionId: session.value.runtimeSessionId, primaryMessageCountAfter: session.value.messageCount, modelRequestsBefore: requestsBefore, modelRequestsAfter: requestsAfter,
        newRuntimeEvents: events.length, reader: { anchor: before.anchor, offsetBefore: before.anchorOffset, offsetAfter: retained.anchorOffset, scrollTopBefore: before.scrollTop, scrollTopAfter: retained.scrollTop, bottomGapBeforeFollow: retained.bottomGap },
        followed: { bottomGap: followed.bottomGap, scrollTop: followed.scrollTop, renderedCount: followed.renderedCount }, workIds: state.work.map(work => work.id), newDocumentIds: state.documents.map(document => document.id), historyWasNotAgentExecution: true }
    })
    report.status = 'Passed'
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error); await capture('failure').catch(() => {}); throw error }
  finally {
    const restore = { status: 'Passed', preferences: false, bounds: false, zoom: false, originalProject: !returnProjectId }
    try {
      if (preferences) { await presetPreferences(preferences); await s.page.reload(); await s.page.locator('.app-settings-button').waitFor(); restore.preferences = true }
      if (originalBounds) { await s.setSize(originalBounds.width, originalBounds.height); restore.bounds = true }
      if (originalZoom) { await setZoom(s, originalZoom); restore.zoom = true }
      if (safeSession && returnProjectId) {
        const project = (await projectSnapshot(s)).projects.find(project => project.id === returnProjectId); assert(project, 'The caller return project must remain available.')
        await click(s, s.page.locator('.app-navigation-rail').getByRole('button', { name: labels.assistant, exact: true }), 'return to caller assistant project')
        await selectProject(s, project); restore.originalProject = true
      }
    } catch (error) { restore.status = 'Failed'; restore.error = String(error.stack || error); if (report.status === 'Passed') report.status = 'Failed' }
    if (!safeSession) { restore.status = 'Unrun'; restore.reason = 'Safety preconditions were not established; no profile or App mutation attempted.' }
    report.restoration = restore; report.finishedAt = new Date().toISOString(); save()
  }
  assert.equal(report.status, 'Passed', 'Long-session acceptance or restoration failed; inspect ' + reportFile)
  return report
}

module.exports = { runCreativeHarnessLongSessionPackagedAcceptance, createLongSessionArchiveFixture, readArchiveEntries, writeArchiveEntries, geometry, loadEarlier, MESSAGE_COUNT }
