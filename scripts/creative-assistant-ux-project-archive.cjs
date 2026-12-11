'use strict'

// Actual packaged UI -> production export/import -> durable Main objects.
// One-shot native picker PATH fixtures select only this helper's new tmp files.
// The physical Windows file chooser is not exercised or claimed as Passed.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const { createHash, randomUUID } = require('node:crypto')
const { pathToFileURL } = require('node:url')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { sendAssistantUxScenario } = require('./creative-assistant-ux-packaged-acceptance.cjs')
const { read, probeOriginal } = require('./creative-assistant-ux-native-hosts.cjs')
const root = path.resolve(__dirname, '..')
const appRequire = createRequire(path.join(root, 'apps/video-tool/package.json'))
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const labels = {
  assistant: /^(创作助手|Creative Assistant)$/u, projects: /^(全部项目|Projects)$/u,
  close: /^(关闭|Close)$/u, materials: /^(项目资料|Project materials)$/u,
  permissions: /^(权限与扩展|Permissions & extensions)$/u,
}
const receiptValue = receipt => receipt.result ?? receipt
function checked(name, receipt) {
  assert(receipt && !receipt.error && !receipt.isError && !receipt.result?.error && !['failed', 'outcome_unknown', 'submission_unknown', 'reconciliation_required'].includes(receipt.phase ?? receipt.state), 'Production tool rejected ' + name + ': ' + JSON.stringify(receipt))
  assert(receipt.operationId || receipt.state || receipt.phase || receipt.snapshot || receipt.result, 'Production receipt missing ' + name)
  return receipt
}
function* action(name, args = {}) { return checked(name, (yield [{ name, args }])?.[0]) }
function* seed(facts) {
  const context = yield* action('project_context')
  assert(context.snapshot.projects.some(project => project.id === facts.source.projectId))
  assert(context.directoryGrants.some(grant => grant.id === facts.source.grantId && grant.active))
  const listing = receiptValue(yield* action('project_files', { grantId: facts.source.grantId, limit: 50 }))
  assert(listing.entries.some(file => file.name === 'archive-fixture.png' && file.kind === 'file'))
  const imported = yield* action('library_import', { grantId: facts.source.grantId, relativePaths: ['archive-fixture.png'] })
  assert(imported.operationId)
  let delivery
  for (let n = 0; n < 80; n++) {
    delivery = yield* action('delivery_collect', { sourceOperationId: imported.operationId })
    if ((delivery.phase ?? delivery.state) === 'completed') break
  }
  assert.equal(delivery.phase ?? delivery.state, 'completed')
  assert((delivery.artifacts ?? delivery.targetRefs ?? []).some(ref => ref.kind === 'library_entry'))
  const task = receiptValue(yield* action('project_create_task', { kind: 'chat', title: facts.fixture.chatTitle }))
  assert(task.workspaceItemId)
  yield* action('chat_text_write', { workspaceItemId: task.workspaceItemId, expectedRevision: 0, text: facts.fixture.chatText })
  yield* action('project_document', { title: facts.fixture.documentTitle, expectedRevision: 0, text: facts.fixture.documentText })
  facts.source.chatWorkspaceItemId = task.workspaceItemId
}
function within(parent, file) {
  const rel = path.relative(path.resolve(parent), path.resolve(file))
  assert(rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel), 'Fixture must stay inside ' + parent)
}
async function zipEntries(file) {
  const yauzl = appRequire('yauzl')
  return new Promise((resolve, reject) => yauzl.open(file, { lazyEntries: true }, (error, zip) => {
    if (error) return reject(error)
    const entries = new Map(); let total = 0, done = false
    const fail = error => { if (done) return; done = true; zip.close(); reject(error) }
    zip.on('error', fail)
    zip.on('entry', entry => {
      if (entry.fileName.endsWith('/')) { zip.readEntry(); return }
      if (entry.uncompressedSize > 16 * 1024 * 1024 || entries.has(entry.fileName)) return fail(Error('Unexpected own-fixture ZIP entry.'))
      zip.openReadStream(entry, (error, stream) => {
        if (error) return fail(error)
        const chunks = []; stream.on('error', fail); stream.on('data', chunk => { total += chunk.length; if (total > 32 * 1024 * 1024) fail(Error('Own fixture archive too large.')); else chunks.push(chunk) })
        stream.on('end', () => { if (done) return; entries.set(entry.fileName, Buffer.concat(chunks)); zip.readEntry() })
      })
    })
    zip.on('end', () => { if (!done) { done = true; resolve(entries) } }); zip.readEntry()
  }))
}
async function allLibrary(t) {
  const items = []; let cursor
  do { const page = await read(t, 'listWorkbenchLibrary', { scope: { kind: 'local' }, limit: 100, ...(cursor ? { cursor } : {}) }); items.push(...page.items); cursor = page.nextCursor } while (cursor)
  return items
}
async function readEvents(t, { projectId, afterSequence = 0 } = {}) {
  const events = []; let cursor = afterSequence
  for (let page = 0; page < 100; page++) {
    const response = await t.api({ type: 'snapshot', ...(projectId ? { projectId } : {}), afterSequence: cursor })
    assert(response.snapshot, 'Production event page is required.')
    const rows = response.snapshot.events
    events.push(...rows)
    cursor = Math.max(cursor, response.snapshot.lastSequence)
    if (rows.length < 1000) return { events, lastSequence: cursor }
  }
  throw Error('Project archive event pagination exceeded 100 pages.')
}
async function projectEvidence(t, projectId) {
  const state = await t.s.snapshot(), project = state.projects.find(value => value.id === projectId)
  assert(project, 'Actual durable project missing: ' + projectId)
  const records = Object.fromEntries(['sessions', 'tasks', 'documents', 'work', 'links'].map(kind => [kind, state[kind].filter(value => value.projectId === projectId)]))
  const library = await allLibrary(t), originals = []
  for (const link of records.links.filter(value => value.value.objectKind === 'library_entry')) {
    const entry = library.find(row => row.entry.id === link.value.objectId); assert(entry, 'Linked archive library entry must exist.')
    const preview = await read(t, 'previewWorkbenchLibrary', entry.entry.id, entry.placement.id)
    assert(preview.mediaUrl)
    originals.push({ linkId: link.id, entryId: entry.entry.id, placementId: entry.placement.id, ...await probeOriginal(t, preview.mediaUrl) })
  }
  const chat = []
  for (const task of records.tasks.filter(value => value.value.taskKind === 'chat')) chat.push({ workspaceItemId: task.value.workspaceItemId, messages: (await read(t, 'listChatTextMessages', { workspaceItemId: task.value.workspaceItemId, limit: 100 })).items })
  return { project, ...records, originals, chat, directoryGrants: (await t.api({ type: 'directoryGrants', projectId })).result }
}

// Also exported so the caller can repeat the exact reads after its own restart.
// This helper never owns or restarts the caller's App.
async function verify(t, facts = t.report.projectArchive) {
  assert(facts?.source?.projectId && facts?.imported?.projectId)
  const source = await projectEvidence(t, facts.source.projectId), imported = await projectEvidence(t, facts.imported.projectId)
  assert.notEqual(source.project.id, imported.project.id)
  assert.equal(imported.project.value.title, facts.fixture.projectTitle)
  assert.equal(imported.project.value.brief, facts.fixture.brief)
  assert.equal(imported.sessions.filter(value => value.value.role === 'primary').length, source.sessions.filter(value => value.value.role === 'primary').length)
  const sourceIds = new Set([...source.sessions, ...source.tasks, ...source.documents, ...source.links].map(value => value.id))
  for (const record of [...imported.sessions, ...imported.tasks, ...imported.documents, ...imported.links]) assert(!sourceIds.has(record.id), 'Imported project must allocate new object identities.')
  for (const original of source.sessions.filter(value => value.value.role === 'primary')) {
    const match = imported.sessions.find(value => value.value.title === original.value.title && value.value.draft === original.value.draft)
    assert(match, 'Actual primary title/draft must survive archive import.')
    assert.deepEqual(match.value.messages.map(message => ({ role: message.role, text: message.text })), original.value.messages.map(message => ({ role: message.role, text: message.text })))
    assert(!match.value.runtimeSessionId && !match.value.runtimeBinding && !match.value.modelId, 'Import must not restore executable runtime/model bindings.')
    assert(match.value.messages.every(message => !original.value.messages.some(prior => prior.id === message.id)), 'Imported message identities must be fresh.')
  }
  assert(imported.documents.some(value => value.value.title === facts.fixture.documentTitle && value.value.text === facts.fixture.documentText))
  assert(imported.chat.some(value => value.messages.some(message => message.text === facts.fixture.chatText)))
  assert(imported.chat.every(value => !source.chat.some(original => original.workspaceItemId === value.workspaceItemId)))
  assert(source.originals.length > 0 && imported.originals.length === source.originals.length)
  for (const original of imported.originals) {
    assert.equal(original.sha256, facts.fixture.imageSha256); assert.equal(original.sizeBytes, facts.fixture.imageBytes)
    assert(!source.originals.some(prior => prior.entryId === original.entryId), 'Library import must remap entry identity while preserving shared managed bytes.')
  }
  assert.equal(imported.directoryGrants.length, 0, 'Archive import must require fresh directory permission.')
  assert(source.directoryGrants.some(grant => grant.id === facts.source.grantId && grant.active), 'Source grant remains scoped to source fixture project.')
  let denied = false
  try {
    const response = await t.api({ type: 'directoryEntries', projectId: imported.project.id, grantId: facts.source.grantId, limit: 1 })
    denied = !!response.error
  } catch { denied = true }
  assert(denied, 'Imported project cannot reuse a source-project local directory grant.')
  const extensions = (await t.api({ type: 'extensions' })).result
  assert.deepEqual(extensions, facts.extensionsBefore, 'Archive import must not enable, install, or transfer extension authorization.')
  assert.equal(fs.readFileSync(facts.fixture.imageFile).length, facts.fixture.imageBytes)
  assert.equal(digest(fs.readFileSync(facts.fixture.imageFile)), facts.fixture.imageSha256)
  return { source, imported, crossProjectSourceGrantDenied: true, extensionAuthorizationUnchanged: true, sourceFixtureBytesUnchanged: true }
}

async function run(t) {
  assert(t?.s?.page && t?.s?.app && t?.ux?.selectCalls && t?.report?.identity, 'Reuse root caller packaged App and local fixture.')
  const p = t.s.page, identity = structuredClone(t.report.identity), token = randomUUID().slice(0, 8)
  const temporary = fs.mkdtempSync(path.join(root, 'tmp', 'creative-archive-ui-')), directory = path.join(temporary, 'granted-originals')
  within(path.join(root, 'tmp'), temporary); fs.mkdirSync(directory)
  const imageFile = path.join(directory, 'archive-fixture.png'), archiveFile = path.join(temporary, 'actual-ui-export.hoodcreative')
  const fixture = {
    projectTitle: 'UX 归档专用项目 ' + token, brief: '仅用于生产 Main 归档往返的独立项目简报 ' + token,
    documentTitle: '归档中的人工可续改文档 ' + token, documentText: '这份项目文档与真实本地图原件一起归档，导入时分配新身份。 ' + token,
    chatTitle: '归档中的原生 Chat ' + token, chatText: '原生 Chat 可编辑文本保持完整；本次没有媒体供应商调用。 ' + token,
    firstDraft: '未发送的第一会话草稿 ' + token, secondDraft: '未发送的第二会话草稿 ' + token,
    directory, imageFile, archiveFile,
  }
  const facts = { status: 'Unrun', startedAt: new Date().toISOString(), token, fixture, protectedIdentity: identity, source: {}, imported: {}, trace: [], pickerFixtures: [],
    boundary: 'Actual packaged UI export/import, production Main archive/hash validation/SQLite/native Chat and managed originals. One-shot native picker PATH fixture only; physical Windows file chooser Unrun. Official runtime with local scripted model seeds a dedicated fixture; no paid provider, remote upload, OAuth or private configuration access.',
    physicalNativePicker: 'Unrun', paidProvider: 'Unrun', businessPublicApiWrites: 0 }
  if (t.report.projectArchive) (t.report.projectArchiveAttempts ??= []).push(t.report.projectArchive)
  t.report.projectArchive = facts; t.save()
  const originalSelection = await p.evaluate(() => ({ projectId: sessionStorage.getItem('creative-project'), sessionId: sessionStorage.getItem('creative-session') }))
  const originalSelector = t.ux.selectCalls, dialogKey = '__hoodmagicUxArchivePicker_' + token
  const marker = 'UX_ARCHIVE_SEED_' + token, { creativeScenarioReplies } = await import(pathToFileURL(path.join(__dirname, 'creative-harness-e2e-scenario.mjs')).href)
  let baseline, runtimeState
  const click = (locator, label) => t.s.click(locator, 'project archive: ' + label)
  const ensureTree = async () => {
    const tree = p.locator('.creative-tree')
    if (!await tree.isVisible()) await click(p.locator('.creative-tree-toggle'), 'open sidebar')
    await tree.waitFor(); return tree
  }
  const select = async (projectId, sessionId) => {
    await click(button(p.locator('.app-navigation-rail'), labels.assistant), 'open assistant')
    await p.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
    let tree = await ensureTree()
    await click(button(tree.locator('.creative-sidebar-views'), labels.projects), 'active projects')
    await tree.getByRole('textbox', { name: /^(搜索项目|Search projects)$/u, exact: true }).fill('')
    await click(tree.locator(`[data-project-id="${projectId}"]`), 'select dedicated exact project')
    if (sessionId) { tree = await ensureTree(); await click(tree.locator(`[data-session-id="${sessionId}"]`), 'select exact session') }
    await p.getByTestId('creative-composer').waitFor()
    if (sessionId) await waitFor(async () => await p.getByTestId('creative-assistant').getAttribute('data-session-id') === sessionId, 'exact session selected')
  }
  const menu = async (projectId, name) => {
    const tree = await ensureTree(), trigger = projectId ? tree.locator(`[data-project-id="${projectId}"]`).locator('..').locator('.action-menu-trigger') : button(tree, /^(项目栏菜单|Projects menu)$/u)
    await click(trigger, 'open actual project menu')
    await click(p.getByRole('menuitem', { name, exact: true }), 'actual menu action ' + name)
  }
  const picker = async (method, selectedPath, title, invoke, property) => {
    within(temporary, selectedPath)
    if (method === 'showSaveDialog') assert(!fs.existsSync(selectedPath), 'Never overwrite a previous archive.')
    else assert(fs.existsSync(selectedPath), 'Picker fixture path must exist.')
    await t.s.app.evaluate(({ dialog }, input) => {
      if (globalThis[input.key]?.armed) throw Error('Existing archive picker fixture is still armed.')
      const prior = dialog[input.method], state = { armed: true, consumed: false, selectedPath: input.selectedPath, method: input.method, title: input.title }
      const replacement = async (...args) => {
        dialog[input.method] = prior; state.armed = false
        const options = args.at(-1)
        state.actualTitle = options?.title; state.actualProperties = options?.properties; state.consumed = true
        if (options?.title !== input.title || input.property && !options.properties?.includes(input.property)) { state.rejected = true; throw Error('Unexpected native picker scope; restored original handler.') }
        return input.method === 'showSaveDialog' ? { canceled: false, filePath: input.selectedPath } : { canceled: false, filePaths: [input.selectedPath] }
      }
      state.restore = () => { if (dialog[input.method] === replacement) dialog[input.method] = prior; state.armed = false }
      globalThis[input.key] = state; dialog[input.method] = replacement
    }, { key: dialogKey, method, selectedPath, title, property })
    try {
      await invoke()
      await waitFor(async () => await t.s.app.evaluate((_electron, key) => !!globalThis[key]?.consumed, dialogKey), 'exact UI consumed one native picker path fixture')
      const evidence = await t.s.app.evaluate((_electron, key) => { const { restore: _restore, ...facts } = globalThis[key]; return facts }, dialogKey)
      assert(evidence.consumed && !evidence.armed && !evidence.rejected); facts.pickerFixtures.push({ ...evidence, interaction: 'Actual UI action + one-shot native path fixture; physical OS chooser Unrun' }); t.save()
    } finally {
      await t.s.app.evaluate((_electron, key) => { globalThis[key]?.restore?.(); delete globalThis[key] }, dialogKey)
    }
  }
  t.ux.selectCalls = async request => {
    if (!request.userText.includes(marker)) return originalSelector.call(t.ux, request)
    runtimeState ??= { iterator: seed(facts), done: false }
    if (runtimeState.failure) throw Error(runtimeState.failure)
    if (runtimeState.done) return []
    try {
      let replies
      if (runtimeState.pending) {
        const available = creativeScenarioReplies(request.body)
        if (!runtimeState.pending.every(item => available.has(item.id))) return runtimeState.pending
        replies = runtimeState.pending.map(item => checked(item.function.name, available.get(item.id)))
        runtimeState.pending.forEach((item, index) => facts.trace.push({ tool: item.function.name, callId: item.id, input: JSON.parse(item.function.arguments), operationId: replies[index].operationId, phase: replies[index].phase ?? replies[index].state, result: receiptValue(replies[index]) }))
        runtimeState.pending = undefined; t.save()
      }
      const step = runtimeState.iterator.next(replies)
      if (step.done) { runtimeState.done = true; t.save(); return [] }
      runtimeState.pending = step.value.map(item => request.call(item.name, item.args)); return runtimeState.pending
    } catch (error) { runtimeState.failure = String(error.stack || error); t.save(); throw error }
  }
  try {
    await t.check('B01-project-archive-dedicated-real-ui-fixture-and-scoped-permission', async () => {
      await appRequire('sharp')({ create: { width: 96, height: 96, channels: 3, background: '#' + token.slice(0, 6) } })
        .composite([{ input: Buffer.from('<svg width="96" height="96"><circle cx="48" cy="48" r="28" fill="#ffffff"/><text x="48" y="53" text-anchor="middle" font-size="12">' + token + '</text></svg>') }]).png().toFile(imageFile)
      fs.writeFileSync(path.join(directory, 'grant-only.txt'), 'Own project directory permission sentinel ' + token + '\n')
      fixture.imageBytes = fs.statSync(imageFile).size; fixture.imageSha256 = digest(fs.readFileSync(imageFile))
      await p.keyboard.press('Escape')
      await click(button(p.locator('.app-navigation-rail'), labels.assistant), 'open actual assistant')
      await p.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
      const context = p.locator('.creative-context'); if (await context.isVisible()) await click(button(context, labels.close).first(), 'close prior auxiliary panel')
      baseline = await t.s.snapshot(); facts.extensionsBefore = (await t.api({ type: 'extensions' })).result
      const ids = new Set(baseline.projects.map(value => value.id)), tree = await ensureTree()
      await click(button(tree, /^(新建项目|New project)$/u), 'create dedicated archive fixture project')
      const form = tree.locator('.creative-create'); await form.getByRole('textbox', { name: /^(项目名称|Project name)$/u, exact: true }).fill(fixture.projectTitle)
      await click(button(form, /^(建立项目|Create project)$/u), 'create dedicated project')
      const project = await waitFor(async () => (await t.s.snapshot()).projects.find(value => !ids.has(value.id) && value.value.title === fixture.projectTitle), 'new dedicated archive project')
      const session = await waitFor(async () => (await t.s.snapshot()).sessions.find(value => value.projectId === project.id && value.value.role === 'primary'), 'dedicated primary session')
      facts.source.projectId = project.id; facts.source.sessionId = session.id; t.report.identity = { projectId: project.id, sessionId: session.id }
      await select(project.id, session.id)
      await menu(project.id, labels.materials)
      const materials = p.locator('.creative-context[data-context-kind="materials"]'); await materials.waitFor()
      await materials.getByRole('textbox', { name: /^(创作简报|Brief)$/u, exact: true }).fill(fixture.brief)
      await click(button(materials, /^(保存简报|Save brief)$/u), 'persist actual project brief')
      await waitFor(async () => (await t.s.snapshot()).projects.find(value => value.id === project.id)?.value.brief === fixture.brief, 'persisted brief')
      await click(button(materials, labels.close).first(), 'close materials')
      await menu(project.id, labels.permissions)
      const permissions = p.locator('.creative-dialog').filter({ has: p.locator('#creative-permissions-title') }); await permissions.waitFor()
      await picker('showOpenDialog', directory, '授权项目素材目录 / Grant project directory', () => click(button(permissions, /^(授权素材目录|Grant local directory)$/u), 'grant only dedicated tmp fixture directory'), 'openDirectory')
      const grant = await waitFor(async () => ((await t.api({ type: 'directoryGrants', projectId: project.id })).result).find(value => value.active && value.name === path.basename(directory)), 'durable scoped fixture grant')
      facts.source.grantId = grant.id
      await t.capture('27-project-archive-fixture-directory-permission')
      await click(button(permissions, labels.close).first(), 'close dedicated permission dialog')
      return { projectId: project.id, sessionId: session.id, grantId: grant.id, fixtureImage: { file: imageFile, sizeBytes: fixture.imageBytes, sha256: fixture.imageSha256 }, physicalNativePicker: 'Unrun' }
    })
    await t.check('B01-project-archive-real-runtime-native-original-document-chat-seed', async () => {
      const result = await sendAssistantUxScenario(t, marker + ' 将授权目录中的单张图片导入项目，写项目文档与原生 Chat 文本，不生成收费媒体。', { timeout: 180000 })
      assert(runtimeState?.done && !runtimeState.failure)
      const source = await projectEvidence(t, facts.source.projectId)
      assert(source.originals.some(original => original.sha256 === fixture.imageSha256))
      assert(source.documents.some(value => value.value.title === fixture.documentTitle && value.value.text === fixture.documentText))
      assert(source.chat.some(value => value.messages.some(message => message.text === fixture.chatText)))
      const input = p.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true })
      await input.fill(fixture.firstDraft)
      await click(button(p.locator('.creative-header'), /^(新会话|New chat)$/u), 'save first draft and create second fixture session')
      const second = await waitFor(async () => (await t.s.snapshot()).sessions.find(value => value.projectId === facts.source.projectId && value.value.role === 'primary' && value.id !== facts.source.sessionId), 'second dedicated primary session')
      facts.source.secondSessionId = second.id
      await input.fill(fixture.secondDraft); await select(facts.source.projectId, facts.source.sessionId)
      await waitFor(async () => (await t.s.snapshot()).sessions.find(value => value.id === second.id)?.value.draft === fixture.secondDraft, 'second draft saved by real navigation barrier')
      const first = (await t.s.snapshot()).sessions.find(value => value.id === facts.source.sessionId)
      assert.equal(first.value.draft, fixture.firstDraft)
      facts.source.beforeExport = await projectEvidence(t, facts.source.projectId)
      facts.modelRequestsAfterSeed = await t.s.modelRequestCount()
      await t.capture('28-project-archive-source-actual-main-objects')
      return { projectId: facts.source.projectId, answerId: result.answer.id, source: facts.source.beforeExport, runtimeTrace: facts.trace, paidProvider: 'Unrun' }
    })
    t.ux.selectCalls = originalSelector
    await t.check('B01-project-export-actual-ui-production-archive-and-hash-closure', async () => {
      await select(facts.source.projectId, facts.source.sessionId)
      const beforeEvents = await readEvents(t, { projectId: facts.source.projectId })
      await picker('showSaveDialog', archiveFile, '导出创作项目 / Export creative project', () => menu(facts.source.projectId, /^(导出项目|Export project)$/u))
      const event = await waitFor(async () => (await readEvents(t, { projectId: facts.source.projectId, afterSequence: beforeEvents.lastSequence })).events.find(value => value.projectId === facts.source.projectId && value.type === 'project_exported'), 'production export receipt event')
      assert(fs.existsSync(archiveFile)); const bytes = fs.readFileSync(archiveFile), entries = await zipEntries(archiveFile)
      const manifest = JSON.parse(entries.get('manifest.json').toString('utf8')), payload = JSON.parse(entries.get('project.json').toString('utf8'))
      assert.equal(manifest.format, 'hoodmagic-creative'); assert.equal(manifest.version, 1); assert.equal(entries.size, manifest.files.length + 1)
      for (const expected of manifest.files) { const actual = entries.get(expected.path); assert(actual); assert.equal(actual.length, expected.sizeBytes); assert.equal(digest(actual), expected.sha256) }
      assert.equal(payload.project.sourceId, facts.source.projectId); assert.equal(payload.project.brief, fixture.brief)
      assert(payload.originals.some(original => original.sha256 === fixture.imageSha256)); assert.equal(event.data.originalCount, payload.originals.length)
      assert(payload.sessions.length >= 2 && payload.documents.length >= 1 && payload.tasks.some(task => task.kind === 'chat'))
      const serialized = JSON.stringify(payload)
      assert(!serialized.includes(directory) && !serialized.includes(directory.replaceAll('\\', '/')))
      const forbidden = /^(apiKey|api_key|authorization|credentials?|password|token|accessToken|refreshToken|secret|clientSecret|privateKey|filePath|localFilePath|directory|runtimeSessionId|providerBaseUrl|baseUrl|endpoint|headers|providerProfileId|providerConnectionId|modelConfigId|settings|permissions|grants|extensions|mcp)$/iu
      const inspect = value => { if (Array.isArray(value)) value.forEach(inspect); else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) { assert(!forbidden.test(key), 'Archive must omit execution settings: ' + key); inspect(item) } }; inspect(payload)
      assert.equal(await t.s.modelRequestCount(), facts.modelRequestsAfterSeed)
      facts.archive = { file: archiveFile, sizeBytes: bytes.length, sha256: digest(bytes), manifest, sourceProjectId: payload.project.sourceId, originalCount: payload.originals.length, taskCount: payload.tasks.length, fileCount: entries.size, receipt: event.data, exportEventSequence: event.sequence }
      fs.writeFileSync(path.join(t.output, 'project-archive-manifest.json'), JSON.stringify({ ...facts.archive, physicalNativePicker: 'Unrun' }, null, 2))
      return facts.archive
    })
    await t.check('B01-project-import-actual-ui-remapped-native-content-and-permission-reset', async () => {
      const oldIds = new Set((await t.s.snapshot()).projects.map(value => value.id))
      const beforeEvents = await readEvents(t, { afterSequence: facts.archive.exportEventSequence })
      await picker('showOpenDialog', archiveFile, '导入创作项目 / Import creative project', () => menu(undefined, /^(导入项目|Import project)$/u), 'openFile')
      const event = await waitFor(async () => (await readEvents(t, { afterSequence: beforeEvents.lastSequence })).events.find(value => value.type === 'project_imported' && !oldIds.has(value.projectId)), 'production import receipt event', 120000)
      assert(event.data.imported && event.data.projectId === event.projectId)
      assert.equal(event.data.originalCount, facts.archive.originalCount); assert.equal(event.data.taskCount, facts.archive.taskCount)
      facts.imported = { projectId: event.projectId, receipt: event.data, importEventSequence: event.sequence }
      const proof = await verify(t, facts); facts.verified = proof
      await select(event.projectId, proof.imported.sessions.find(value => value.value.role === 'primary').id)
      await menu(event.projectId, labels.materials)
      const materials = p.locator('.creative-context[data-context-kind="materials"]'); await materials.waitFor()
      assert.equal(await materials.getByRole('textbox', { name: /^(创作简报|Brief)$/u, exact: true }).inputValue(), fixture.brief)
      assert((await materials.innerText()).includes(fixture.documentText))
      await t.capture('29-project-archive-imported-native-content')
      await click(button(materials, labels.close).first(), 'close imported materials')
      await menu(event.projectId, labels.permissions)
      const permissions = p.locator('.creative-dialog').filter({ has: p.locator('#creative-permissions-title') }); await permissions.waitFor()
      assert.equal(await button(permissions, /^(撤销|Revoke)$/u).count(), 0, 'Imported project requires new local directory grant.')
      await t.capture('30-project-archive-imported-permissions-reset')
      await click(button(permissions, labels.close).first(), 'close imported permission readback')
      assert.equal(await t.s.modelRequestCount(), facts.modelRequestsAfterSeed, 'Export/import must not automatically execute imported runtime history.')
      return { importedProjectId: event.projectId, receipt: event.data, proof, autoRuntimeRequests: 0, physicalNativePicker: 'Unrun', mainArchiveRoundtrip: 'Passed' }
    })
    await t.check('B01-project-archive-protected-records-and-source-originals-preserved', async () => {
      const after = await t.s.snapshot()
      for (const kind of ['projects', 'sessions', 'tasks', 'documents', 'work', 'links']) for (const previous of baseline[kind]) assert.deepEqual(after[kind].find(value => value.id === previous.id), previous, 'Preserve baseline ' + kind + ' ' + previous.id)
      const sourceAfter = await projectEvidence(t, facts.source.projectId)
      assert.deepEqual(sourceAfter, facts.source.beforeExport, 'Export/import preserves the entire source fixture object records and readable originals.')
      assert.equal(digest(fs.readFileSync(archiveFile)), facts.archive.sha256)
      facts.preserved = { baselineCounts: Object.fromEntries(['projects', 'sessions', 'tasks', 'documents', 'work', 'links'].map(kind => [kind, baseline[kind].length])), sourceUnchanged: true, originalsReadable: true }
      return facts.preserved
    })
    facts.status = 'Passed'; return facts
  } catch (error) { facts.status = 'Failed'; facts.error = String(error.stack || error); throw error }
  finally {
    t.ux.selectCalls = originalSelector; t.report.identity = structuredClone(identity)
    try {
      await t.s.app.evaluate((_electron, key) => { globalThis[key]?.restore?.(); delete globalThis[key] }, dialogKey)
      await p.keyboard.press('Escape')
      const state = await t.s.snapshot(), previous = state.sessions.find(value => value.id === originalSelection.sessionId && value.value.lifecycle === 'active')
      await select(previous?.projectId ?? identity.projectId, previous?.id ?? identity.sessionId)
      facts.restoredSelection = { projectId: previous?.projectId ?? identity.projectId, sessionId: previous?.id ?? identity.sessionId }
    } catch (error) { const failed = facts.status === 'Failed'; facts.status = 'Failed'; facts.restoreError = String(error.stack || error); if (!failed) { t.save(); throw error } }
    facts.callerIdentityRestored = JSON.stringify(t.report.identity) === JSON.stringify(identity)
    facts.modelRouterRestored = t.ux.selectCalls === originalSelector
    facts.finishedAt = new Date().toISOString(); t.save()
  }
}

module.exports = { run, verify }
