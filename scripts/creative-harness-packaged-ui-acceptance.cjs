'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const root = path.resolve(__dirname, '..')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

async function waitFor(read, label, timeout = 60000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const result = await read()
    if (result) return result
    await delay(100)
  }
  throw new Error('Timeout: ' + label)
}

async function createCreativeHarnessPackagedSession(electronLauncher, options = {}) {
  assert(options.env?.HOODMAGIC_CREATIVE_FIXTURE_URL, 'A local model protocol fixture is required.')
  const executable = path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe')
  const asar = path.join(path.dirname(executable), 'resources/app.asar')
  const temporary = options.temporary ?? fs.mkdtempSync(path.join(root, 'tmp/creative-harness-app-'))
  const profile = options.profile ?? path.join(temporary, 'profile')
  const output = options.output ?? path.join(root, 'output/creative-harness/app-' + path.basename(temporary))
  fs.mkdirSync(profile, { recursive: true }); fs.mkdirSync(output, { recursive: true })
  const fixture = path.join(temporary, 'provider-chain.json')
  const transportLog = path.join(output, 'media-transport.ndjson')
  if (!options.env.HOODMAGIC_PROVIDER_CHAIN_FIXTURE) fs.writeFileSync(fixture, JSON.stringify({ routes: [], captureNativeRequests: true, logPath: transportLog }))
  const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixture, ...options.env }
  const modelFixtureOrigin = options.modelFixtureOrigin ?? env.HOODMAGIC_CREATIVE_FIXTURE_URL
  delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
  const report = { status: 'Running', startedAt: new Date().toISOString(), profile, output,
    packageIdentity: { executable, executableSha256: hash(executable), asar, asarSha256: hash(asar) },
    evidenceClass: 'Packaged Windows App, production Main/preload/SQLite, official native OpenCode and local model protocol fixture. No real supplier requests.',
    inventory: [
      { claim: 'Parent workspace, separate sessions and native Canvas/Chat tasks', controls: 'Project create/tree/context/task buttons/session create', check: 'UI create/open/edit and Main identity assertions', capture: 'project-tree-and-children' },
      { claim: 'Two real workers with independent contexts and deliveries', controls: 'Creative request/send/work list/results', check: 'Real native runtime, overlap intervals, two durable project documents', capture: 'parallel-deliveries' },
      { claim: 'Manual edit and save barriers', controls: 'Document takeover/edit/save/release and navigation', check: 'Revision increments, persistent edited text and draft across route/restart', capture: 'human-document-edit' },
      { claim: 'Themes, languages and narrow windows', controls: 'General preferences, project drawer', check: 'Native window geometry, visible controls and no horizontal overflow', capture: 'assistant-en-light/assistant-zh-dark/assistant-narrow' },
      { claim: 'Restart without automatic duplicate submissions', controls: 'Close/relaunch same isolated profile', check: 'Model request count unchanged; project/session/document/task IDs retained', capture: 'restart-restored' },
      { claim: 'Archive and restore', controls: 'Project archive/restore', check: 'Same identities/content; no automatic submission', capture: 'project-restored' },
      { claim: 'Off-path stale manual write', controls: 'Main formal document API', check: 'Old revision rejected with content unchanged', capture: 'stored-receipt-evidence' },
      { claim: 'Off-path duplicate create', controls: 'Main idempotent create', check: 'Same operation returns same parent/workspace/session IDs', capture: 'stored-receipt-evidence' },
    ], checks: [], actions: [], captures: [], realPaidRequests: 0 }
  const session = { temporary, profile, output, env, report, app: undefined, page: undefined, options }
  session.save = () => fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
  session.check = async (id, run) => {
    const row = { id, status: 'Running', startedAt: new Date().toISOString() }; report.checks.push(row); session.save()
    try { Object.assign(row, await run()); row.status = 'Passed' }
    catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); throw error }
    finally { row.finishedAt = new Date().toISOString(); session.save() }
  }
  session.capture = async label => { const file = path.join(output, label + '.png'); await session.page.screenshot({ path: file }); report.captures.push(file); session.save(); return file }
  session.click = async (locator, label) => { await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded(); await locator.click(); report.actions.push({ via: 'Playwright native pointer', label }); session.save() }
  session.close = async () => { const app = session.app; session.app = undefined; session.page = undefined; if (app) await app.close() }
  session.launch = async () => {
    session.app = await electronLauncher.launch({ executablePath: executable, cwd: root, env, args: ['--user-data-dir=' + profile, ...(options.providerChainTest === false ? [] : ['--provider-chain-test']), '--use-angle=d3d11-warp'] })
    session.page = await waitFor(async () => (await session.app.windows()).find(window => window.url().includes('/renderer/index.html')), 'packaged App window')
    session.page.setDefaultTimeout(12000)
    await session.page.locator('.app-settings-button').waitFor()
    const identity = await session.app.evaluate(({ app, BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('/renderer/index.html'))
      return { packaged: app.isPackaged, executable: process.execPath, profile: app.getPath('userData'), appPath: app.getAppPath(), bounds: window?.getBounds(), zoom: window?.webContents.getZoomFactor() }
    })
    assert(identity.packaged); assert.equal(path.resolve(identity.profile).toLowerCase(), profile.toLowerCase())
    assert.equal(path.resolve(identity.executable).toLowerCase(), executable.toLowerCase())
    report.runtime = identity; session.save()
  }
  session.setSize = async (width, height) => session.app.evaluate(({ BrowserWindow }, size) => {
    const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('/renderer/index.html')); window.setSize(size.width, size.height)
  }, { width, height })
  session.snapshot = async () => (await session.page.evaluate(() => window.videoTool.creative({ type: 'snapshot' }))).snapshot
  session.modelRequestCount = async () => (await (await fetch(new URL('/health', modelFixtureOrigin))).json()).requests
  session.modelEvidence = async () => (await fetch(new URL('/evidence', modelFixtureOrigin))).json()
  session.save(); await session.launch(); return session
}

async function runBasicCreativeHarnessAcceptance(s, options = {}) {
  let identity
  const nav = label => s.page.locator('.app-navigation-rail').getByRole('button', { name: label, exact: true })
  const button = label => s.page.getByRole('button', { name: label, exact: true })
  await s.check('empty-profile-project-and-native-children', async () => {
    const p = s.page
    await p.getByTestId('creative-assistant').waitFor()
    assert.equal((await s.snapshot()).projects.length, 0)
    assert.equal(await s.modelRequestCount(), 0)
    await s.click(button('新建项目').first(), 'new creative project')
    await p.getByRole('textbox', { name: '项目名称', exact: true }).fill('本地产品创作验收')
    await s.click(button('建立项目'), 'create parent workspace')
    const snapshot = await waitFor(async () => { const state = await s.snapshot(); return state.projects.length === 1 && state }, 'created project')
    const project = snapshot.projects[0], session = snapshot.sessions[0]
    assert.notEqual(project.id, session.id); assert.notEqual(project.id, session.value.workspaceId)
    await s.click(button('项目上下文'), 'open project context')
    await s.click(button('画板任务'), 'create real Canvas child')
    await waitFor(async () => (await s.snapshot()).tasks.length === 1, 'Canvas child')
    await s.click(button('Chat 任务'), 'create real Chat child')
    await waitFor(async () => (await s.snapshot()).tasks.length === 2, 'Chat child')
    await s.click(button('新会话'), 'create second primary session')
    const after = await waitFor(async () => { const state = await s.snapshot(); return state.sessions.filter(session => session.value.role === 'primary').length === 2 && state }, 'two primary sessions')
    const native = await p.evaluate(() => window.videoTool.getSessionState())
    assert.equal(after.projects.length, 1)
    assert(after.tasks.every(task => native.workspaceItems.some(item => item.id === task.value.workspaceItemId && item.kind === task.value.taskKind)))
    identity = s.report.identity = { projectId: project.id, sessions: after.sessions.map(session => session.id), workspaceId: session.value.workspaceId, tasks: after.tasks.map(task => ({ relationId: task.id, workspaceItemId: task.value.workspaceItemId, kind: task.value.taskKind })) }
    assert.equal(await s.modelRequestCount(), 0)
    await s.capture('project-tree-and-children')
    return { identities: identity, modelRequests: 0 }
  })
  // Settings installation/probe may itself call the local model. Keep it after
  // the zero-request empty-profile claim, before any creative execution.
  if (options.afterEmptyProject) await options.afterEmptyProject({ s, identity })
  await s.check('official-runtime-two-workers-real-deliveries', async () => {
    const requestsBefore = await s.modelRequestCount()
    await s.page.getByRole('textbox', { name: '创作需求', exact: true }).fill('请把产品文案和素材整理分给两个工作 Agent 并行完成，各自保存真实项目文档。')
    await s.click(button('发送'), 'send to real OpenCode runtime')
    const state = await waitFor(async () => {
      const snapshot = await s.snapshot(), work = snapshot.work.filter(work => work.projectId === identity.projectId)
      if (work.some(work => ['failed', 'reconciliation_required'].includes(work.value.state))) throw new Error('Worker failed: ' + JSON.stringify(work))
      return work.length === 2 && work.every(work => work.value.state === 'succeeded') && snapshot
    }, 'two verified worker deliveries', 180000)
    const works = state.work.filter(work => work.projectId === identity.projectId), docs = state.documents.filter(document => document.projectId === identity.projectId)
    assert.equal(new Set(works.map(work => work.value.runtimeSessionId)).size, 2); assert.equal(docs.length, 2)
    assert(works.every(work => docs.some(document => document.value.sourceWorkItemId === work.id)))
    const intervals = works.map(work => ({ id: work.id, runtimeSessionId: work.value.runtimeSessionId, startedAt: work.value.startedAt, finishedAt: work.value.finishedAt, deliveries: work.value.deliveries }))
    assert(Math.max(...intervals.map(item => Date.parse(item.startedAt))) < Math.min(...intervals.map(item => Date.parse(item.finishedAt))))
    const modelEvidence = await s.modelEvidence()
    const requests = modelEvidence.requests.slice(requestsBefore).filter(request => request.finishedAt).map(({ requestIndex, contextKind, startedAt, finishedAt }) => ({ requestIndex, contextKind, startedAt, finishedAt }))
    const overlappingWorkerRequests = requests.filter(request => request.contextKind === 'copy').flatMap(copy => requests.filter(request => request.contextKind === 'assets' && Date.parse(copy.startedAt) < Date.parse(request.finishedAt) && Date.parse(request.startedAt) < Date.parse(copy.finishedAt)).map(assets => ({ copyRequestIndex: copy.requestIndex, assetsRequestIndex: assets.requestIndex })))
    assert(Number.isInteger(modelEvidence.maxActive) && modelEvidence.maxActive >= 2, 'The real local model HTTP server must observe at least two simultaneous requests.')
    assert(overlappingWorkerRequests.length > 0, 'Independent copy/assets model HTTP requests must actually overlap, rather than only work-item lifecycle timestamps.')
    const modelConcurrency = { maxActive: modelEvidence.maxActive, requests, overlappingWorkerRequests }
    identity.documents = docs.map(doc => doc.id); identity.work = works.map(work => work.id)
    await waitFor(() => s.page.locator('.creative-document').count().then(count => count === 2), 'rendered delivered documents')
    await s.capture('parallel-deliveries')
    return { intervals, modelConcurrency, documents: docs.map(doc => ({ id: doc.id, revision: doc.revision, title: doc.value.title, text: doc.value.text })) }
  })
  await s.check('human-takeover-cas-and-navigation-save', async () => {
    const article = s.page.locator('.creative-document').first(), before = (await s.snapshot()).documents.find(doc => doc.id === identity.documents[0])
    await s.click(article.getByRole('button', { name: '人工编辑', exact: true }), 'take over delivered document')
    await article.getByRole('textbox', { name: '编辑项目文档', exact: true }).fill('人工修改：保留正式作品身份，并从最新内容继续创作。')
    await s.click(article.getByRole('button', { name: '保存文档', exact: true }), 'save human edit')
    const edited = await waitFor(async () => { const doc = (await s.snapshot()).documents.find(doc => doc.id === before.id); return doc.revision > before.revision && doc }, 'human saved revision')
    const rejection = await s.page.evaluate(async input => { try { await window.videoTool.creative({ type: 'saveDocument', ...input }); return null } catch (error) { return String(error) } }, { operationId: crypto.randomUUID(), projectId: identity.projectId, documentId: before.id, expectedRevision: before.revision, title: before.value.title, text: 'Must not overwrite human edit' })
    assert(rejection); assert.equal((await s.snapshot()).documents.find(doc => doc.id === before.id).value.text, edited.value.text)
    await s.click(article.getByRole('button', { name: '交回助手', exact: true }), 'release document after human editing')
    await s.page.getByRole('textbox', { name: '创作需求', exact: true }).fill('保存屏障草稿：切页后继续，尚未提交模型。')
    await s.click(nav('素材库'), 'leave assistant through save barrier')
    await s.click(nav('创作助手'), 'return to assistant')
    await waitFor(() => s.page.getByRole('textbox', { name: '创作需求', exact: true }).inputValue().then(value => value.includes('保存屏障草稿')), 'draft restored after navigation')
    identity.humanDocument = { id: edited.id, revision: edited.revision, text: edited.value.text }
    await s.capture('human-document-edit')
    return { document: identity.humanDocument, staleWriteRejected: true, draftPreserved: true }
  })
  await s.check('restart-without-resubmission', async () => {
    const before = await s.modelRequestCount(), state = await s.snapshot()
    await s.close(); await s.launch(); await s.click(nav('创作助手'), 'restore assistant after restart')
    const after = await s.snapshot()
    const identityCollections = ['projects', 'tasks', 'sessions', 'work', 'documents', 'links']
    const collectIdentities = snapshot => Object.fromEntries(identityCollections.map(kind => [kind, snapshot[kind].map(item => item.id).sort()]))
    const identitiesBefore = collectIdentities(state), identitiesAfter = collectIdentities(after)
    assert.deepEqual(identitiesAfter, identitiesBefore, 'Restart must retain every project, native task relation, session, Agent work, document and link identity.')
    const collectWork = snapshot => snapshot.work.map(item => ({ id: item.id, runtimeSessionId: item.value.runtimeSessionId, inputId: item.value.inputId, attempt: item.value.attempt })).sort((a, b) => a.id.localeCompare(b.id))
    const workBefore = collectWork(state), workAfter = collectWork(after)
    assert.deepEqual(workAfter, workBefore, 'Restart must retain the actual native Agent execution identities.')
    const collectDocuments = snapshot => snapshot.documents.map(item => ({ id: item.id, revision: item.revision, title: item.value.title, text: item.value.text })).sort((a, b) => a.id.localeCompare(b.id))
    const documentsBefore = collectDocuments(state), documentsAfter = collectDocuments(after)
    assert.deepEqual(documentsAfter, documentsBefore, 'Restart must retain every completed and human-edited formal document version.')
    assert.equal(after.documents.find(doc => doc.id === identity.humanDocument.id).value.text, identity.humanDocument.text)
    await delay(2500); assert.equal(await s.modelRequestCount(), before)
    await s.capture('restart-restored')
    return { modelRequestsBefore: before, modelRequestsAfter: await s.modelRequestCount(), originalIdentitiesRetained: true,
      identityCollections, identitiesBefore, identitiesAfter, workBefore, workAfter, documentsBefore, documentsAfter }
  })
  s.report.status = 'Passed'; s.report.finishedAt = new Date().toISOString(); s.save()
  return s.report
}

module.exports = { createCreativeHarnessPackagedSession, runBasicCreativeHarnessAcceptance, waitFor }
