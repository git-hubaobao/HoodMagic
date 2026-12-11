'use strict'

// Reuse the caller's unique packaged App. Business writes below are exclusively
// native UI actions; public preload APIs are used only for read assertions.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const digest = value => createHash('sha256').update(value).digest('hex')
const labels = {
  assistant: /^(创作助手|Creative Assistant)$/u,
  context: /^(项目上下文|Project context)$/u,
  request: /^(创作需求|Creative request)$/u,
  send: /^(发送|Send)$/u,
  close: /^(关闭|Close)$/u,
}
const reads = new Set(['getSessionState', 'getWorkflowForCanvasItem', 'getWorkflowRuntimeSnapshot', 'listChatTextMessages', 'getChatTextMessage', 'listChatTextVersions', 'listChatTextGenerations', 'listChatAudioMessages', 'listImageTasks', 'listImageArtifacts', 'listVideoTasks', 'getStoryboardBook', 'previewStoryboardShot', 'getDirectorScene', 'getDirectorExport', 'listDirectorExports', 'listWorkbenchLibrary', 'previewWorkbenchLibrary'])
async function read(s, name, ...args) {
  assert(reads.has(name), 'The acceptance read bridge rejects business writes: ' + name)
  return s.page.evaluate(({ name, args }) => window.videoTool[name](...args), { name, args })
}
async function creativeRead(s, request) {
  assert(['snapshot', 'directoryGrants', 'directoryEntries'].includes(request.type), 'Only public creative reads are permitted here.')
  return s.page.evaluate(request => window.videoTool.creative(request), request)
}
async function snapshot(s, projectId) { return (await creativeRead(s, { type: 'snapshot', ...(projectId ? { projectId } : {}) })).snapshot }
async function click(s, locator, label) {
  if (s.click) return s.click(locator, label)
  await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded(); await locator.click()
}
async function openAssistantProject(s, projectId) {
  const state = await snapshot(s, projectId), project = state.projects.find(item => item.id === projectId)
  assert(project, 'The real parent project must already exist.')
  if (!await s.page.getByTestId('creative-assistant').isVisible()) await click(s, s.page.locator('.app-navigation-rail').getByRole('button', { name: labels.assistant, exact: true }), 'cases12 open Creative Assistant')
  await s.page.getByTestId('creative-assistant').waitFor({ state: 'visible' })
  await waitFor(() => s.page.evaluate(() => { const stage = document.querySelector('.view-stage'); return !!stage && !stage.inert }), 'assistant route navigation and save barrier finished')
  const row = s.page.locator('.creative-project-row').filter({ hasText: project.value.title })
  await row.waitFor({ state: 'attached' })
  assert.equal(await row.count(), 1, 'The requested existing parent row must be unambiguous.')
  if (!await row.isVisible()) await click(s, s.page.locator('.creative-tree-toggle'), 'cases12 open project tree')
  const changed = await row.getAttribute('aria-pressed') !== 'true'
  if (changed) await click(s, row, 'cases12 select existing parent project')
  const settled = async () => {
    const current = await snapshot(s, projectId)
    const ui = await s.page.evaluate(() => {
      const workspace = document.querySelector('[data-testid="creative-assistant"]'), stage = document.querySelector('.view-stage')
      const parent = workspace?.querySelector('.creative-project-row[aria-pressed="true"]'), section = parent?.parentElement
      const session = section?.querySelector('.creative-children > button[aria-pressed="true"]')
      return { ready: !!workspace && !!stage && !stage.inert, projectId: sessionStorage.getItem('creative-project'), sessionId: sessionStorage.getItem('creative-session'), projectTitle: parent?.querySelector('span')?.textContent,
        sessionTitle: session?.querySelector('span')?.textContent, headerProject: workspace?.querySelector('.creative-header > div > strong')?.textContent, headerSession: workspace?.querySelector('.creative-header > div > small')?.textContent }
    })
    const sessions = current.sessions.filter(item => item.projectId === projectId && item.value.role === 'primary'), session = sessions.find(item => item.id === ui.sessionId)
    if (!ui.ready || ui.projectId !== projectId || !session || changed && session.id !== sessions[0]?.id || ui.projectTitle !== project.value.title || ui.headerProject !== project.value.title || ui.sessionTitle !== session.value.title || ui.headerSession !== session.value.title) return false
    return { projectId, sessionId: session.id }
  }
  await waitFor(settled, 'selected parent, primary session, storage and header agree after navigation')
  // Workspace navigation keeps the stage inert through its owning write and
  // next frame. Let the resulting React effects/render commit before typing.
  await s.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert(await settled(), 'Project/session identity must remain settled after the selection render completes.')
  const treeToggle = s.page.locator('.creative-tree-toggle')
  if (await treeToggle.getAttribute('aria-expanded') === 'true') await click(s, treeToggle, 'cases12 close settled project drawer')
  await s.page.getByRole('textbox', { name: labels.request, exact: true }).waitFor({ state: 'visible' })
  return project
}
async function openContext(s) {
  const context = s.page.locator('.creative-context')
  if (!await context.isVisible()) await click(s, s.page.getByRole('button', { name: labels.context, exact: true }), 'cases12 open project permissions')
  await context.waitFor({ state: 'visible' }); return context
}
async function closeContext(s) {
  const context = s.page.locator('.creative-context')
  if (await context.isVisible()) await click(s, context.getByRole('button', { name: labels.close, exact: true }), 'cases12 close project context')
}

/** Selects an in-run directory through the real UI/native chooser and grants
 * cloud transfer using its visible control. It never invokes grant APIs itself.
 * The one-shot chooser response is fixture selection, not a business mutation.
 */
async function grantCases12ProjectAccess({ s, media, projectId = s.report?.identity?.projectId, grantId, allowCloudUpload = true }) {
  assert(s?.app && s?.page && projectId, 'An already running packaged App and parent project are required.')
  await openAssistantProject(s, projectId); const context = await openContext(s)
  let grants = (await creativeRead(s, { type: 'directoryGrants', projectId })).result
  let grant = grantId ? grants.find(item => item.id === grantId && item.active) : undefined
  if (grantId) assert(grant, 'The supplied directory grant is not active in the selected project.')
  if (!grant) {
    const selected = fs.realpathSync(media.referenceDirectory), temporary = fs.realpathSync(media.temporary)
    const relative = path.relative(temporary, selected)
    assert(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), 'Fixture chooser selection must stay inside this run temporary directory.')
    assert(fs.statSync(selected).isDirectory())
    const before = new Set(grants.map(item => item.id))
    await s.app.evaluate(({ dialog }, directory) => { const prior = dialog.showOpenDialog; dialog.showOpenDialog = async () => { dialog.showOpenDialog = prior; return { canceled: false, filePaths: [directory] } } }, selected)
    await click(s, context.getByRole('button', { name: /^(授权素材目录|Grant local directory)$/u, exact: true }), 'cases12 grant fixture directory through native UI')
    grant = await waitFor(async () => { grants = (await creativeRead(s, { type: 'directoryGrants', projectId })).result; return grants.find(item => item.active && !before.has(item.id)) }, 'native directory authorization receipt')
  }
  const listing = (await creativeRead(s, { type: 'directoryEntries', projectId, grantId: grant.id, limit: 100 })).result
  assert(listing.entries.filter(item => item.kind === 'file' && /\.(png|jpe?g|webp)$/iu.test(item.name)).length >= 3, 'The actual grant must expose three product originals.')
  if (allowCloudUpload) {
    const details = context.locator('.creative-permissions details')
    if (!await details.getAttribute('open').then(value => value !== null)) await click(s, details.locator('summary'), 'cases12 expand cloud transfer permission')
    const allow = details.getByRole('button', { name: /^(允许项目上传|Allow project upload)$/u, exact: true })
    await click(s, allow, 'cases12 explicitly allow project transfer to the local object-storage fixture')
    await waitFor(async () => !await allow.isDisabled(), 'cloud permission UI completion')
    assert.equal(await context.locator('.creative-permissions [role="alert"]').count(), 0)
  }
  const receipt = { projectId, grantId: grant.id, grantRevision: grant.revision, directoryGrantVia: 'visible UI and one-shot native chooser fixture selection', cloudPermissionVia: allowCloudUpload ? 'visible Allow project upload button' : 'Unrun', entries: listing.entries.map(item => ({ name: item.name, kind: item.kind })) }
  await closeContext(s); return receipt
}

async function probeOriginal(s, url) {
  assert(typeof url === 'string' && /^(?:hoodmagic-[a-z-]+:|file:)/u.test(url), 'Only Main-controlled local originals may be probed: ' + url)
  // The renderer intentionally has connect-src 'self'. Read through Electron's
  // production Main protocol handler without relaxing CSP for an acceptance probe.
  const result = await s.app.evaluate(async ({ net }, url) => {
    const response = await net.fetch(url)
    if (!response.ok) throw Error('Original read failed: ' + response.status)
    const bytes = await response.arrayBuffer()
    const hash = await crypto.subtle.digest('SHA-256', bytes)
    return { sizeBytes: bytes.byteLength, sha256: [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2, '0')).join(''), mimeType: response.headers.get('content-type') }
  }, url)
  assert(result.sizeBytes > 0); assert.match(result.sha256, /^[a-f0-9]{64}$/u)
  return { url, ...result }
}
async function proveArtifact(s, artifact, run) {
  assert.equal(artifact.runId, run.id); assert.equal(artifact.mediaKind, run.mediaKind); assert.equal(artifact.availability, 'available')
  assert(run.artifactIds.includes(artifact.id), 'The original must belong to the actual completed run.')
  let original
  if (artifact.locator.kind === 'inline_text') { assert(artifact.locator.text.trim()); original = { sizeBytes: Buffer.byteLength(artifact.locator.text), sha256: digest(artifact.locator.text), kind: 'inline_text' } }
  else { assert.equal(artifact.locator.kind, 'controlled_local'); original = await probeOriginal(s, artifact.locator.url) }
  if (/^sha256:[a-f0-9]{64}$/u.test(artifact.contentIdentity)) assert.equal(original.sha256, artifact.contentIdentity.slice(7))
  return { artifactId: artifact.id, runId: run.id, mediaKind: artifact.mediaKind, owner: run.owner, contentIdentity: artifact.contentIdentity, ...original }
}
async function sendScenario(s, marker) {
  await closeContext(s)
  const request = s.page.getByRole('textbox', { name: labels.request, exact: true }), send = s.page.locator('.creative-composer').getByRole('button', { name: labels.send, exact: true })
  await request.fill(marker)
  await waitFor(async () => await request.inputValue() === marker && !await send.isDisabled(), 'single filled scenario marker retained and Send enabled')
  await click(s, send, 'cases12 send ' + marker)
}
function fixtureState(scenarios) { return scenarios.e2e.snapshot() }
function assertFixtureHealthy(scenarios, before) {
  const state = fixtureState(scenarios), added = state.contexts.filter(item => !before.has(item.key))
  const failed = added.find(item => item.failure)
  if (failed) throw Error('Real OpenCode model scenario failed: ' + failed.key + ': ' + failed.failure)
  return { state, added }
}

async function openExactNativeChatTask(s, projectId, workspaceItemId) {
  await openAssistantProject(s, projectId)
  const tree = s.page.locator('.creative-tree')
  if (!await tree.isVisible()) await click(s, s.page.locator('.creative-tree-toggle'), 'cases12 open task tree')
  const children = tree.locator('.creative-tree-list > section:has(> .creative-project-row[aria-pressed="true"]) > .creative-children')
  await children.waitFor({ state: 'visible' })
  assert.equal(await children.count(), 1, 'Exactly the selected parent project must expose its child task tree.')
  const buttons = children.locator('button:has(> small)')
  for (;;) {
    const mapped = await waitFor(async () => {
      const state = await snapshot(s, projectId), native = await read(s, 'getSessionState')
      const tasks = state.tasks.filter(task => task.projectId === projectId)
      assert.equal(new Set(tasks.map(task => task.value.workspaceItemId)).size, tasks.length, 'Native child identities must be unique in the selected parent.')
      const rows = tasks.map(task => {
        const matches = native.workspaceItems.filter(item => item.id === task.value.workspaceItemId)
        assert.equal(matches.length, 1, 'Every parent relation must resolve to exactly one real native workspace: ' + task.value.workspaceItemId)
        assert.equal(matches[0].kind, task.value.taskKind, 'The native workspace kind must match its parent relation.')
        return { taskRelationId: task.id, workspaceItemId: matches[0].id, title: matches[0].title, kind: matches[0].kind }
      })
      const index = rows.findIndex(row => row.workspaceItemId === workspaceItemId)
      assert(index >= 0, 'The exact requested native Chat must belong to the selected parent.')
      assert.equal(rows[index].kind, 'chat')
      const actualRows = await buttons.evaluateAll(elements => elements.map(element => ({ title: element.querySelector(':scope > span')?.textContent, kind: element.querySelector(':scope > small')?.textContent })))
      const titles = actualRows.map(row => row.title), kinds = actualRows.map(row => row.kind)
      if (!titles.length || titles.length !== kinds.length || titles.length > rows.length || titles.some((title, offset) => title !== rows[offset].title) || kinds.some((kind, offset) => kind !== rows[offset].kind)) return false
      if (titles.length < rows.length) {
        const more = children.getByRole('button', { name: /^(加载更多任务|Load more tasks)$/u, exact: true })
        if (!await more.isVisible()) return false
        return { loadMore: true }
      }
      return { index, taskRelationId: rows[index].taskRelationId, workspaceItemId, title: rows[index].title, rows }
    }, 'actual native task titles/kinds/order mapped to parent snapshot workspace identities')
    if (mapped.loadMore) {
      await click(s, children.getByRole('button', { name: /^(加载更多任务|Load more tasks)$/u, exact: true }), 'cases12 expose all exact native task rows')
      continue
    }
    await click(s, buttons.nth(mapped.index), 'cases12 open exact native Chat child ' + workspaceItemId)
    const selected = await waitFor(async () => { const native = await read(s, 'getSessionState'); return native.activeWorkspaceItem?.id === workspaceItemId && native.activeWorkspaceItem.kind === 'chat' && native }, 'exact native Chat workspace selected')
    assert(selected.workspaceItems.some(item => item.id === workspaceItemId && item.kind === 'chat'))
    return mapped
  }
}

/** Resume only the manual native edit and Agent continuation of an existing
 * four-media Case2. Its separate report never overwrites cases12-report.json.
 */
async function runCase2HumanPackagedAcceptance({ s, scenarios, projectId, case2, output = s?.output, cfg = {}, savedHumanMessage, initialHumanMessage }) {
  if (savedHumanMessage !== undefined) savedHumanMessage = JSON.parse(JSON.stringify(savedHumanMessage))
  if (initialHumanMessage !== undefined) initialHumanMessage = JSON.parse(JSON.stringify(initialHumanMessage))
  assert(s?.app && s?.page && s?.profile && scenarios?.e2e && projectId && case2?.workspaceItemId && case2?.textMessageId && output, 'Pass the sole packaged App, existing project, exact Case2 workspace/message identities and output directory.')
  fs.mkdirSync(output, { recursive: true })
  const reportFile = path.join(output, 'case2-human-report.json')
  const report = { status: 'Running', startedAt: new Date().toISOString(), reportFile, projectId, case2: { ...case2 }, resumedFromSavedHumanVersion: !!savedHumanMessage, evidenceClass: 'Existing unique packaged App + production native Chat UI + real OpenCode continuation + local model fixture; resumes completed four-media delivery without generating it again', publicBusinessWriteApiCalls: 0, paidRequests: 0, checks: [], captures: [] }
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const step = async (id, action) => {
    const row = { id, status: 'Running', startedAt: new Date().toISOString() }; report.checks.push(row); save()
    try { Object.assign(row, await action()); row.status = 'Passed' } catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); throw error }
    finally { row.finishedAt = new Date().toISOString(); save() }
  }
  const capture = async name => { const file = path.join(output, name + '.png'); await s.page.screenshot({ path: file }); report.captures.push(file); save() }
  const timeout = cfg.acceptanceTimeoutMs ?? 300000, suffix = randomUUID().slice(0, 8)
  try {
    save()
    const runtime = await s.app.evaluate(({ app }) => ({ packaged: app.isPackaged, executable: process.execPath, profile: app.getPath('userData') }))
    assert.equal(runtime.packaged, true); assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(s.profile).toLowerCase())
    assert.match(runtime.executable.replaceAll('\\', '/'), /\/apps\/video-tool\/release\/win-unpacked\/HoodMagic\.exe$/iu)
    report.runtime = runtime
    const currentHuman = await read(s, 'getChatTextMessage', { workspaceItemId: case2.workspaceItemId, messageId: case2.textMessageId })
    const human = initialHumanMessage ?? currentHuman
    assert(human && human.id === case2.textMessageId && human.workspaceItemId === case2.workspaceItemId && Number.isSafeInteger(human.revision) && typeof human.text === 'string' && human.text.trim(), 'Read the exact existing native message before editing it.')
    if (savedHumanMessage) {
      assert(initialHumanMessage, 'Resuming a saved human revision requires the original initial message evidence.')
      assert.deepEqual(currentHuman, savedHumanMessage, 'Resume only the exact still-current saved human message; do not overwrite or rebase it.')
      assert.equal(savedHumanMessage.id, human.id); assert.equal(savedHumanMessage.workspaceItemId, human.workspaceItemId)
      assert(savedHumanMessage.revision > human.revision && savedHumanMessage.text.startsWith('人工修改 '), 'The supplied saved message must be the already persisted human edit.')
      const versions = await read(s, 'listChatTextVersions', { workspaceItemId: case2.workspaceItemId, messageId: human.id })
      assert(versions.some(item => item.revision === human.revision && item.text === human.text), 'The original pre-edit immutable version must remain.')
      assert(versions.some(item => item.revision === savedHumanMessage.revision && item.text === savedHumanMessage.text), 'The previously saved human immutable version must remain.')
      report.savedHumanMessage = savedHumanMessage; save()
    } else assert.deepEqual(currentHuman, human, 'A new human edit must start from the exact current original message.')
    report.initialHumanMessage = human; save()
    await step('exact-native-chat-tree-selection', async () => {
      report.taskSelection = await openExactNativeChatTask(s, projectId, case2.workspaceItemId)
      if (case2.taskRelationId) assert.equal(report.taskSelection.taskRelationId, case2.taskRelationId)
      return report.taskSelection
    })
    await step('native-human-edit-and-agent-latest-version-continuation', async () => {
      await click(s, s.page.getByRole('button', { name: /^(聊天媒体|Chat media)$/u, exact: true }), 'cases12 choose native Chat medium')
      await click(s, s.page.getByRole('option', { name: /^(文本|Text)$/u, exact: true }), 'cases12 switch to native text workspace')
      const editor = s.page.locator('.chat-text-workspace')
      await editor.waitFor({ state: 'visible' })
      const exactField = editor.locator(`[data-message-id="${human.id}"] textarea`)
      assert.equal(await exactField.inputValue(), currentHuman.text, 'The native textarea must show the exact message read from Main.')
      const humanText = savedHumanMessage?.text ?? `人工修改 ${suffix}：已确认当前产品轮廓与真实材质；旁白使用这一人工版本，镜头二增加细节停留。`
      let saved = savedHumanMessage
      if (saved) assert.deepEqual(await read(s, 'getChatTextMessage', { workspaceItemId: case2.workspaceItemId, messageId: human.id }), saved, 'The saved human revision must still be unchanged immediately before continuation.')
      else {
        await exactField.fill(humanText)
        await click(s, editor.locator('.chat-text-toolbar').getByRole('button', { name: /^(保存修改|Save changes)$/u, exact: true }), 'cases12 save human native Chat edit through UI')
        saved = await waitFor(async () => { const current = await read(s, 'getChatTextMessage', { workspaceItemId: case2.workspaceItemId, messageId: human.id }); return current.revision > human.revision && current.text === humanText && current }, 'human native Chat persisted revision')
      }
      report.savedHumanMessage = saved; save()
      await capture('cases12-case2-human-native-chat-edit')
      const contexts = new Set(fixtureState(scenarios).contexts.map(item => item.key))
      await openAssistantProject(s, projectId); await sendScenario(s, 'CREATIVE_CASE2_AFTER_HUMAN ' + suffix)
      const merged = await waitFor(async () => { const observed = assertFixtureHealthy(scenarios, contexts), current = await read(s, 'getChatTextMessage', { workspaceItemId: case2.workspaceItemId, messageId: human.id }); return observed.added.some(item => item.key.startsWith('human:') && item.done) && current.revision > saved.revision && current }, 'Agent continues from actual human revision', timeout)
      assert(merged.text.startsWith(humanText)); assert.match(merged.text, /Agent 基于这次实际读取的人工版本补充/u)
      const versions = await read(s, 'listChatTextVersions', { workspaceItemId: case2.workspaceItemId, messageId: human.id })
      assert(versions.some(item => item.revision === saved.revision && item.text === humanText))
      const observed = assertFixtureHealthy(scenarios, contexts), contextIds = new Set(observed.added.filter(item => item.key.startsWith('human:') && item.done).map(item => item.key))
      report.toolReceipts = observed.state.trace.filter(item => contextIds.has(item.context))
      assert(report.toolReceipts.some(item => item.tool === 'chat_text_list' && item.operationId && item.phase === 'completed'))
      assert(report.toolReceipts.some(item => item.tool === 'chat_text_write' && item.operationId && item.phase === 'completed'))
      report.continuedMessage = merged; report.immutableVersions = versions
      await capture('cases12-case2-agent-after-human')
      report.receipt = { workspaceItemId: case2.workspaceItemId, messageId: human.id, initialRevision: human.revision, humanRevision: saved.revision, continuedRevision: merged.revision, humanText, continuedText: merged.text, immutableHumanVersionRetained: true, resumedFromSavedHumanVersion: !!savedHumanMessage, businessWritesVia: savedHumanMessage ? 'previously verified native Chat textarea/save; current assistant composer/send only' : 'native Chat textarea/save and assistant composer/send', publicBusinessWriteApiCalls: 0 }
      return report.receipt
    })
    report.status = 'Passed'; return report
  } catch (error) {
    report.status = 'Failed'; report.error = String(error.stack || error)
    try { report.lastSnapshot = await snapshot(s, projectId); await capture('cases12-case2-human-failure') } catch (captureError) { report.captureError = String(captureError) }
    throw error
  } finally {
    report.finishedAt = new Date().toISOString(); report.fixture = fixtureState(scenarios); save()
    if (s.report) { s.report.case2HumanReport = reportFile; s.save?.() }
  }
}

async function runCase2HumanContinuationPackagedAcceptance(options) {
  assert(options?.savedHumanMessage && options?.initialHumanMessage, 'Pass both immutable initial and already saved human message evidence from the failed report.')
  return runCase2HumanPackagedAcceptance(options)
}

/** Caller has already launched its sole packaged exe and prepared four-media
 * installations. No App launch, business write API, or paid request is made here.
 */
async function runCases12PackagedAcceptance({ s, media, scenarios, cfg, grantId }) {
  assert(s?.app && s?.page && media?.referenceDirectory && scenarios?.e2e && cfg?.models?.video)
  const output = s.output; fs.mkdirSync(output, { recursive: true })
  const reportFile = path.join(output, 'cases12-report.json')
  const report = { status: 'Running', startedAt: new Date().toISOString(), evidenceClass: 'Unique packaged Windows App + production Main/preload/SQLite + real OpenCode runtime + local model/media protocol fixtures; all business writes via actual UI or Agent tools', publicBusinessWriteApiCalls: 0, paidRequests: 0, checks: [], captures: [] }
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const check = async (id, action) => {
    const row = { id, status: 'Running', startedAt: new Date().toISOString() }; report.checks.push(row); report.phase = id; save()
    try { Object.assign(row, s.check ? await (async () => { let result; await s.check('cases12-' + id, async () => { result = await action(); return result }); return result })() : await action()); row.status = 'Passed' }
    catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); throw error }
    finally { row.finishedAt = new Date().toISOString(); save() }
  }
  const capture = async name => { const file = path.join(output, name + '.png'); await s.page.screenshot({ path: file }); report.captures.push(file); save() }
  const timeout = cfg.acceptanceTimeoutMs ?? 300000, suffix = randomUUID().slice(0, 8)
  let case1Task, case2Task
  try {
    save()
    const runtime = await s.app.evaluate(({ app }) => ({ packaged: app.isPackaged, executable: process.execPath, profile: app.getPath('userData') }))
    assert.equal(runtime.packaged, true); assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(s.profile).toLowerCase())
    assert.match(runtime.executable.replaceAll('\\', '/'), /\/apps\/video-tool\/release\/win-unpacked\/HoodMagic\.exe$/iu)
    report.runtime = runtime
    report.projectId = cfg.projectId ?? s.report?.identity?.projectId
    assert(report.projectId, 'Pass cfg.projectId or run the basic UI acceptance first.')
    await check('project-directory-and-cloud-permissions-ui', async () => { const permissions = await grantCases12ProjectAccess({ s, media, projectId: report.projectId, grantId }); grantId = permissions.grantId; return permissions })
    scenarios.configure({ ...cfg, grantId })
    await check('case1-two-runtime-workers-and-formal-six-shot-deliveries', async () => {
      const before = await snapshot(s, report.projectId), contexts = new Set(fixtureState(scenarios).contexts.map(item => item.key)), workIds = new Set(before.work.map(item => item.id)), taskIds = new Set(before.tasks.map(item => item.id)), documentIds = new Set(before.documents.map(item => item.id))
      const marker = 'CREATIVE_CASE1 ' + suffix
      await sendScenario(s, marker)
      const state = await waitFor(async () => {
        const observed = assertFixtureHealthy(scenarios, contexts), current = await snapshot(s, report.projectId)
        const works = current.work.filter(item => !workIds.has(item.id))
        const failure = works.find(item => ['failed', 'reconciliation_required', 'cancelled', 'interrupted'].includes(item.value.state))
        if (failure) throw Error('Case1 worker did not deliver: ' + JSON.stringify(failure))
        return observed.added.some(item => item.key.startsWith('canvas:') && item.done) && current.documents.some(item => !documentIds.has(item.id) && item.value.title === '完整案例一交付') && current
      }, 'Case1 real OpenCode complete formal delivery', timeout)
      const native = await read(s, 'getSessionState'), works = state.work.filter(item => !workIds.has(item.id))
      assert.equal(works.length, 2); assert(works.every(item => item.value.state === 'succeeded' && item.value.deliveries?.length))
      assert.equal(new Set(works.map(item => item.value.runtimeSessionId)).size, 2)
      const intervals = works.map(item => ({ workItemId: item.id, sessionId: item.value.sessionId, runtimeSessionId: item.value.runtimeSessionId, startedAt: item.value.startedAt, finishedAt: item.value.finishedAt, deliveries: item.value.deliveries }))
      assert(Math.max(...intervals.map(item => Date.parse(item.startedAt))) < Math.min(...intervals.map(item => Date.parse(item.finishedAt))), 'Both actual worker execution intervals must overlap.')
      case1Task = state.tasks.find(item => !taskIds.has(item.id) && item.value.taskKind === 'canvas' && native.workspaceItems.some(task => task.id === item.value.workspaceItemId && task.title === '产品短片画板'))
      assert(case1Task, 'The delivered Canvas must be a real native child task.')
      const graph = await read(s, 'getWorkflowForCanvasItem', case1Task.value.workspaceItemId), generation = await read(s, 'getWorkflowRuntimeSnapshot', { workflowId: graph.id })
      assert.notEqual(graph.id, report.projectId); assert.notEqual(case1Task.id, case1Task.value.workspaceItemId); assert.notEqual(graph.id, case1Task.value.workspaceItemId)
      const nodes = graph.nodes.filter(item => /^完整案例-/u.test(item.data?.label ?? ''))
      assert.equal(nodes.length, 5)
      const originals = []
      for (const node of nodes) {
        const run = generation.runs.find(item => item.nodeId === node.id && item.status === 'succeeded')
        assert(run, 'Missing successful actual Canvas run: ' + node.id)
        assert.equal(run.owner?.kind, 'canvas'); assert.equal(run.owner.workspaceItemId, case1Task.value.workspaceItemId)
        const artifacts = generation.artifacts.filter(item => item.runId === run.id && run.artifactIds.includes(item.id))
        assert(artifacts.length); for (const artifact of artifacts) originals.push(await proveArtifact(s, artifact, run))
      }
      const video = nodes.find(item => item.data.label === '完整案例-正式首镜视频'), shotRun = generation.runs.find(item => item.nodeId === video.id && item.status === 'succeeded'), frozen = shotRun.graphSnapshot
      assert(frozen?.storyboard?.snapshotId)
      const book = await read(s, 'getStoryboardBook', frozen.storyboard.bookId), rows = book.rows.filter(item => !item.deletedAt).sort((a, b) => a.orderKey - b.orderKey)
      assert.equal(rows.length, 6); assert.equal(rows[0].rowId, frozen.storyboard.rowId)
      const preview = await read(s, 'previewStoryboardShot', { bookId: book.book.bookId, rowId: rows[0].rowId, overrides: video.data.storyboardInput.overrides })
      assert.equal(preview.state, 'ready')
      const directorRef = preview.references.find(item => item.role === 'reference_image' && item.source.director)
      assert(directorRef); assert(frozen.references.some(item => item.source.kind === 'workbench_content' && item.source.contentId === directorRef.source.contentId && item.role === 'reference_image'))
      const director = await read(s, 'getDirectorExport', directorRef.source.director.exportId), scene = await read(s, 'getDirectorScene', directorRef.source.director.sceneId)
      assert.equal(director.state, 'completed'); assert(scene.content.objects.length && scene.content.shots.length)
      const library = await read(s, 'listWorkbenchLibrary', { scope: { kind: 'local' }, limit: 100 })
      const importedIds = new Set(state.links.filter(item => item.value.objectKind === 'library_entry').map(item => item.value.objectId))
      const imported = library.items.filter(item => importedIds.has(item.entry.id) && item.entry.contentKind === 'image' && item.entry.source.kind !== 'director_export')
      assert(imported.length >= 3)
      const imports = []
      for (const item of imported.slice(0, 3)) { assert.equal(item.entry.availability, 'available'); const original = await read(s, 'previewWorkbenchLibrary', item.entry.id, item.placement.id); assert(original.mediaUrl); imports.push({ entryId: item.entry.id, placementId: item.placement.id, ...await probeOriginal(s, original.mediaUrl) }) }
      const summary = state.documents.find(item => !documentIds.has(item.id) && item.value.title === '完整案例一交付')
      await openContext(s); await capture('cases12-case1-actual-deliveries'); await closeContext(s)
      report.case1 = { workspaceItemId: case1Task.value.workspaceItemId, workflowId: graph.id, bookId: book.book.bookId, rowId: rows[0].rowId, directorExportId: director.id, sceneId: scene.id, shotNodeId: video.id, shotRunId: shotRun.id, snapshotId: frozen.storyboard.snapshotId }
      return { marker, ...report.case1, intervals, originals, importedOriginals: imports, documentId: summary.id, formalSourceAndDirectorOriginalInFrozenHistory: true }
    })
    await check('case2-real-native-chat-four-media-originals', async () => {
      const before = await snapshot(s, report.projectId), contexts = new Set(fixtureState(scenarios).contexts.map(item => item.key)), taskIds = new Set(before.tasks.map(item => item.id)), documentIds = new Set(before.documents.map(item => item.id))
      await sendScenario(s, 'CREATIVE_CASE2 ' + suffix)
      const state = await waitFor(async () => { const observed = assertFixtureHealthy(scenarios, contexts), current = await snapshot(s, report.projectId); return observed.added.some(item => item.key.startsWith('chat:') && item.done) && current.documents.some(item => !documentIds.has(item.id) && item.value.title === '完整案例二交付') && current }, 'Case2 native Chat four-media completion', timeout)
      case2Task = state.tasks.find(item => !taskIds.has(item.id) && item.value.taskKind === 'chat')
      assert(case2Task); const workspaceItemId = case2Task.value.workspaceItemId
      const native = await read(s, 'getSessionState'); assert(native.workspaceItems.some(item => item.id === workspaceItemId && item.kind === 'chat'))
      const messages = await read(s, 'listChatTextMessages', { workspaceItemId, limit: 100 }), textRuns = await read(s, 'listChatTextGenerations', { workspaceItemId }), audio = await read(s, 'listChatAudioMessages', { workspaceItemId, limit: 100 })
      assert(messages.items.length >= 2); assert.equal(textRuns.length, 1); assert.equal(textRuns[0].run.status, 'succeeded'); assert.equal(textRuns[0].run.owner.kind, 'chat'); assert.equal(textRuns[0].run.owner.workspaceItemId, workspaceItemId); assert.equal(textRuns[0].run.graphSnapshot, undefined)
      const originals = []
      for (const artifact of textRuns[0].artifacts) originals.push(await proveArtifact(s, artifact, textRuns[0].run))
      assert.equal(audio.items.length, 1)
      const audioRun = audio.items[0].generation.runs.find(item => item.status === 'succeeded')
      assert(audioRun); assert.equal(audioRun.owner.kind, 'chat'); assert.equal(audioRun.owner.workspaceItemId, workspaceItemId)
      for (const artifact of audio.items[0].generation.artifacts.filter(item => item.runId === audioRun.id)) originals.push(await proveArtifact(s, artifact, audioRun))
      const images = (await read(s, 'listImageTasks')).filter(item => item.request.origin.kind === 'chat' && item.request.origin.workspaceItemId === workspaceItemId)
      assert.equal(images.length, 1); assert.equal(images[0].status, 'succeeded')
      const imageArtifacts = await read(s, 'listImageArtifacts', { taskId: images[0].id }); assert(imageArtifacts.length)
      for (const artifact of imageArtifacts) originals.push({ mediaKind: 'image', taskId: images[0].id, artifactId: artifact.id, ...await probeOriginal(s, artifact.fileUrl) })
      const videos = (await read(s, 'listVideoTasks')).filter(item => item.conversationId === workspaceItemId)
      assert.equal(videos.length, 1); assert.equal(videos[0].status, 'succeeded'); assert(videos[0].localFileUrl)
      originals.push({ mediaKind: 'video', taskId: videos[0].id, ...await probeOriginal(s, videos[0].localFileUrl) })
      assert.deepEqual([...new Set(originals.map(item => item.mediaKind))].sort(), ['audio', 'image', 'text', 'video'])
      const human = messages.items.find(item => item.text.includes('可以人工编辑'))
      assert(human); report.case2 = { workspaceItemId, taskRelationId: case2Task.id, textMessageId: human.id, textRunId: textRuns[0].run.id, audioMessageId: audio.items[0].message.id, audioRunId: audioRun.id, imageTaskId: images[0].id, videoTaskId: videos[0].id }
      return { ...report.case2, originals, nativeChatHasNoHiddenCanvasGraph: true }
    })
    await check('case2-real-ui-human-edit-and-agent-latest-version-continuation', async () => {
      const result = await runCase2HumanPackagedAcceptance({ s, scenarios, projectId: report.projectId, case2: report.case2, output: path.join(output, 'case2-human'), cfg })
      report.captures.push(...result.captures)
      return { ...result.receipt, reportFile: result.reportFile, taskSelection: result.taskSelection, toolReceipts: result.toolReceipts }
    })
    report.status = 'Passed'; return report
  } catch (error) {
    report.status = 'Failed'; report.error = String(error.stack || error)
    try { report.lastSnapshot = await snapshot(s, report.projectId); report.fixture = fixtureState(scenarios); await capture('cases12-failure') } catch (captureError) { report.captureError = String(captureError) }
    throw error
  } finally {
    report.finishedAt = new Date().toISOString(); report.fixture = fixtureState(scenarios); save()
    if (s.report) { s.report.cases12Report = reportFile; s.save?.() }
  }
}

module.exports = { runCases12PackagedAcceptance, runCase2HumanPackagedAcceptance, runCase2HumanContinuationPackagedAcceptance, grantCases12ProjectAccess }
