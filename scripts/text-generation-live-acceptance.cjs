'use strict'

// Explicitly invoked, bounded paid acceptance. Credentials are read from the
// caller's file, held in memory, and passed through the production settings IPC.
// This module never runs on import and never writes credentials to evidence.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const assert = require('node:assert/strict')
const root = path.resolve(__dirname, '..')
const appRoot = path.join(root, 'apps/video-tool')
const appRequire = createRequire(path.join(appRoot, 'package.json'))
const hash = value => crypto.createHash('sha256').update(value).digest('hex')

function readConnection(file, label) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/u)
  const index = lines.findIndex(line => line.trim() === label)
  if (index < 0) throw Error('Requested connection label is absent')
  const url = lines[index + 1]?.match(/https?:\/\/[^\s]+/u)?.[0]
  const key = lines[index + 2]?.replace(/^\s*(?:API\s*Key|api_key|密钥|秘钥)\s*[:：]\s*/iu, '').trim()
  if (!url || !key || /[\s：]/u.test(key)) throw Error('Connection fields are invalid')
  const endpoint = new URL(url)
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search) throw Error('Connection endpoint is invalid')
  return { label, url, key }
}

function safeError(error) {
  // Do not serialize raw supplier or IPC exceptions, even for failed tests.
  return { name: /^[A-Za-z]{1,40}$/u.test(error?.name) ? error.name : 'Error',
    code: typeof error?.code === 'string' && /^[A-Za-z0-9_.:-]{1,80}$/u.test(error.code) ? error.code : 'acceptance_check_failed' }
}

function redactRequestIdentifiers(value) {
  return JSON.parse(JSON.stringify(value, (name, item) =>
    ['requestId', 'providerRequestId'].includes(name) && typeof item === 'string' && !item.startsWith('sha256:')
      ? 'sha256:' + hash(item).slice(0, 16) : item))
}

function readRoutes(credentialsFile, routeIds = ['original-gpt', 'original-ark']) {
  const supported = [
    { label: 'GPT API （Codex反代中转线路）', id: 'original-gpt', model: 'gpt-5.5', protocol: 'responses', definition: 'openai-compatible' },
    { label: '火山引擎 API', id: 'original-ark', model: 'doubao-seed-2-1-pro-260628', protocol: 'chat-completions', definition: 'volcengine' },
    { label: 'DeepSeek API', id: 'deepseek', model: 'deepseek-flash', protocol: 'chat-completions', definition: 'deepseek' },
  ]
  return routeIds.map(id => {
    const route = supported.find(value => value.id === id)
    assert(route, 'Unknown live text route')
    return { ...route, ...readConnection(credentialsFile, route.label) }
  })
}

async function createSession(electronLauncher, credentialsFile, routeIds) {
  const routes = readRoutes(credentialsFile, routeIds)
  const temporaryRoot = path.join(root, 'tmp/text-generation-live')
  const outputRoot = path.join(root, 'output/text-generation-repair-2026-10-20/live')
  fs.mkdirSync(temporaryRoot, { recursive: true }); fs.mkdirSync(outputRoot, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(temporaryRoot, 'run-'))
  const output = fs.mkdtempSync(path.join(outputRoot, 'run-'))
  const profile = path.join(temporary, 'profile')
  fs.mkdirSync(profile)
  const image = await appRequire('sharp')({ create: { width: 96, height: 72, channels: 3, background: '#ed2525' } }).png().toBuffer()
  const imageFile = path.join(temporary, 'red.png'); fs.writeFileSync(imageFile, image)
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL; delete env.HOODMAGIC_PROVIDER_CHAIN_FIXTURE
  delete env.HOODMAGIC_CREATIVE_FIXTURE_URL
  const electronApp = await electronLauncher.launch({ executablePath: appRequire('electron'), args: [appRoot, '--user-data-dir=' + profile, '--use-angle=d3d11-warp'], cwd: root, env, timeout: 60000 })
  const page = await electronApp.firstWindow()
  await page.waitForFunction(() => Boolean(window.videoTool && document.querySelector('.app-settings-button')), { timeout: 60000 })
  const runtime = await electronApp.evaluate(({ app, BrowserWindow }) => ({ profile: app.getPath('userData'), appPath: app.getAppPath(), packaged: app.isPackaged,
    bounds: BrowserWindow.getAllWindows()[0].getBounds(), contentBounds: BrowserWindow.getAllWindows()[0].getContentBounds(), versions: process.versions }))
  assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(profile).toLowerCase())
  const report = { startedAt: new Date().toISOString(), status: 'Unrun', output, profile, runtime,
    evidenceClass: 'Actual built App, real Main/preload/SQLite and authorized live suppliers',
    build: Object.fromEntries(['main/index.js', 'preload/index.cjs', 'renderer/index.html'].map(file => [file, hash(fs.readFileSync(path.join(appRoot, 'out', file)))])),
    inputImage: { bytes: image.length, sha256: hash(image), width: 96, height: 72 }, cases: [], calls: [], credentialsRemoved: false }
  await electronApp.evaluate((_electron, allowed) => {
    const dc = process.getBuiltinModule('diagnostics_channel')
    const entries = []; globalThis.__textLiveAcceptance = { entries }
    dc.channel('undici:request:create').subscribe(({ request }) => {
      const match = allowed.find(route => new URL(route.url).origin === String(request.origin))
      if (request.method === 'POST' && match && /\/(?:responses|chat\/completions)$/u.test(request.path.split('?')[0]))
        entries.push({ at: Date.now(), routeId: match.id, protocol: match.protocol, method: 'POST', path: request.path.split('?')[0] })
    })
    dc.channel('undici:request:headers').subscribe(({ request, response }) => {
      const match = entries.findLast(entry => !entry.httpStatus && entry.path === request.path.split('?')[0])
      if (match) match.httpStatus = response.statusCode
    })
  }, routes.map(({ id, url, protocol }) => ({ id, url, protocol })))
  const save = () => fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
  const capture = async name => { const file = path.join(output, name + '.png'); await page.screenshot({ path: file }); return file }
  save(); await capture('app-initial')
  return { electronApp, page, routes, report, output, temporary, profile, imageFile, save, capture }
}

async function configureRoute(session, routeId) {
  const route = session.routes.find(route => route.id === routeId)
  assert(route)
  const configured = await session.page.evaluate(async route => {
    const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
    const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: route.definition,
      connectionKind: 'custom', ...(route.definition === 'volcengine' ? { connectionScope: 'volcengine.ark-language-image-video' } : {}),
      displayName: 'Isolated live text acceptance ' + route.id, url: route.url, apiKey: route.key,
      ...(route.protocol === 'responses' ? { endpointValues: { textProtocol: 'responses', chatTokenParameter: 'max_tokens' } } : {}) })
    const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: route.model })
    await api.setManagedProviderModelEnabled({ registryFingerprint, modelConfigId: model.id, enabled: true })
    await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: 'text', modelConfigId: model.id })
    const ready = (await api.listManagedProviderModels()).find(value => value.id === model.id)
    if (!ready || ready.runtimeReadiness !== 'ready') throw Error('Exact requested model is unavailable in the local catalog')
    return { registryFingerprint, installationId: installation.id, modelId: model.id, readiness: ready.runtimeReadiness, inputPolicy: ready.textInputPolicy }
  }, route)
  route.configured = configured
  return configured
}

async function setupCase(session, routeId, input) {
  const route = session.routes.find(route => route.id === routeId), id = route.id + '-' + input
  assert(route.configured, 'Configure the route before generating')
  assert(['text', 'image'].includes(input))
  const prompt = input === 'text' ? 'Return only the word OK.' : 'Name the main color of this test image in one word.'
  let setup
  if (input === 'text') {
    setup = await session.page.evaluate(async ({ model, modelId, id, prompt }) => {
      const api = window.videoTool
      await api.createWorkspaceItem({ kind: 'canvas', title: 'Live ' + id })
      const item = (await api.getSessionState()).workspaceItems.find(value => value.title === 'Live ' + id)
      const graph = await api.getWorkflowForCanvasItem(item.id)
      const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision,
        operations: [{ type: 'add_nodes', nodes: [{ id: 'live-text', type: 'text_generation', position: { x: 150, y: 140 },
          data: { label: 'Live ' + id, prompt, generationPrompt: prompt, modelConfigId: modelId, model,
            temperature: 0.3, maxTokens: 512, documentText: '' } }] }] })
      if (!receipt.ok) throw Error('Canvas fixture setup rejected')
      const saved = await api.getWorkflowForCanvasItem(item.id)
      await api.setActiveWorkspaceItem(item.id)
      return { surface: 'canvas', itemId: item.id, workflowId: graph.id, nodeId: saved.nodes.find(value => value.type === 'text_generation').id }
    }, { model: route.model, modelId: route.configured.modelId, id, prompt })
  } else {
    setup = await session.page.evaluate(async ({ modelId, id, prompt }) => {
      const api = window.videoTool
      const doc = await api.createStoryboardBook({ commandId: crypto.randomUUID(), title: 'Live ' + id })
      const column = doc.columns.find(value => value.kind === 'text' && value.binding.role === 'visual')
      const cell = doc.cells.find(value => value.columnId === column.columnId && value.rowId === doc.rows[0].rowId)
      const target = { bookId: doc.book.bookId, cellId: cell.cellId, rowId: cell.rowId, columnId: cell.columnId }
      await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'live-acceptance', bookId: target.bookId,
        guard: { cells: [{ cellId: cell.cellId, expectedDraftRevision: cell.draftRevision }] }, operation: { kind: 'saveCellDraft', cellId: cell.cellId,
          draft: { prompt, modelConfigId: modelId, parameters: { maxTokens: 512 }, contextSelections: [], mediaSelections: [] } } })
      await api.saveStoryboardViewPreferences({ bookId: target.bookId, hostId: 'storyboard-main', preferences: {
        columns: doc.columns.map(value => ({ columnId: value.columnId, width: 300, hidden: value.columnId !== column.columnId })), rowHeight: 'media', search: '', sort: 'manual' } })
      return { surface: 'storyboard', target, title: 'Live ' + id }
    }, { modelId: route.configured.modelId, id, prompt })
    await session.electronApp.evaluate(({ dialog }, imageFile) => {
      const original = dialog.showOpenDialog
      dialog.showOpenDialog = async () => { dialog.showOpenDialog = original; return { canceled: false, filePaths: [imageFile] } }
    }, session.imageFile)
    await session.page.evaluate(async target => {
      const api = window.videoTool, doc = await api.getStoryboardBook(target.bookId), cell = doc.cells.find(value => value.cellId === target.cellId)
      await api.importStoryboardDraftReference({ commandId: crypto.randomUUID(), target, expectedDraftRevision: cell.draftRevision, mediaKind: 'image' })
      const previews = await api.getStoryboardDraftReferencePreviews(target)
      if (previews.length !== 1 || previews[0].source.mediaKind !== 'image') throw Error('Image draft reference was not retained')
    }, setup.target)
  }
  await session.page.reload(); await session.page.waitForSelector('.app-settings-button')
  const result = { id, routeId, model: route.model, protocol: route.protocol, input, status: 'Unrun', setup, callBudget: 1 }
  session.report.cases.push(result); session.save()
  return result
}

async function runCase(session, result) {
  const { page } = session, before = (await session.electronApp.evaluate(() => globalThis.__textLiveAcceptance.entries)).length
  assert(before < 4, 'The four-call live budget is exhausted')
  result.startedAt = new Date().toISOString(); result.status = 'Running'; session.save()
  let observedCompletedAt
  try {
    if (result.setup.surface === 'canvas') {
      await page.locator('.nav-list').getByRole('button', { name: /^(画板|Canvas)$/u }).click()
      await page.locator('.react-flow__node[data-id="' + result.setup.nodeId + '"] .workflow-generator-preview').click()
      await page.locator('.canvas-node-composer button.media-composer__send').click()
    } else {
      await page.locator('.nav-list button').filter({ hasText: /^(分镜本|Storyboards)$/u }).click()
      await page.locator('.storyboard-book-open').filter({ has: page.getByRole('heading', { name: result.setup.title, exact: true }) }).click()
      await page.locator('[data-grid-address="' + result.setup.target.cellId + '"]').click()
      await page.locator('.storyboard-cell-composer button.media-composer__send').click()
    }
    const started = Date.now()
    for (;;) {
      const snapshot = await page.evaluate(async setup => {
        const api = window.videoTool
        if (setup.surface === 'canvas') {
          const view = await api.getTextGenerationNodeView({ workflowId: setup.workflowId, nodeId: setup.nodeId })
          const run = view.runs[0]
          return run ? { state: run.status, run, artifacts: view.artifacts.filter(value => value.runId === run.id), activeText: view.activeText,
            workflow: await api.getWorkflowForCanvasItem(setup.itemId) } : undefined
        }
        const generations = await api.listStoryboardCellGenerations(setup.target), current = generations[0]
        return current ? { state: current.state, generation: current, versions: await api.listStoryboardCellVersions(setup.target), document: await api.getStoryboardBook(setup.target.bookId) } : undefined
      }, result.setup)
      if (snapshot && ['succeeded', 'failed', 'cancelled', 'submission_unknown', 'interrupted', 'expired'].includes(snapshot.state)) {
        result.elapsedMs = Date.now() - started; result.state = snapshot.state
        result.runId = snapshot.run?.id || snapshot.generation?.runId
        result.commandId = snapshot.run?.commandId || snapshot.generation?.commandId
        result.error = snapshot.run?.error || (snapshot.generation?.errorCode ? { code: snapshot.generation.errorCode, textDiagnostic: snapshot.generation.textDiagnostic } : undefined)
        const text = snapshot.activeText || snapshot.versions?.find(value => snapshot.generation.versionIds.includes(value.versionId))?.text
        result.output = text ? { text, chars: text.length, sha256: hash(text) } : undefined
        result.usage = snapshot.artifacts?.[0]?.metadata?.usage
        result.requestId = snapshot.artifacts?.[0]?.metadata?.requestId
        result.resultInOriginalTarget = result.setup.surface === 'canvas'
          ? snapshot.workflow.nodes.find(value => value.id === result.setup.nodeId)?.data.documentText === text && !!text
          : snapshot.document.cells.find(value => value.cellId === result.setup.target.cellId)?.value.text === text && !!text
        // The success event and the guarded node-document commit use separate
        // acknowledged local writes. Observe that write before signing off.
        if (snapshot.state === 'succeeded' && !result.resultInOriginalTarget) {
          observedCompletedAt ??= Date.now()
          if (Date.now() - observedCompletedAt < 10000) { await new Promise(resolve => setTimeout(resolve, 100)); continue }
        }
        result.versionCount = snapshot.generation?.versionIds.length || snapshot.artifacts?.length || 0
        result.status = snapshot.state === 'succeeded' && result.resultInOriginalTarget ? 'Passed' : 'Blocked'
        break
      }
      if (Date.now() - started > 660000) { result.status = 'Failed'; result.error = { code: 'live_acceptance_bound_exceeded' }; break }
      await new Promise(resolve => setTimeout(resolve, 300))
    }
    if (result.runId) {
      result.persisted = await session.electronApp.evaluate(({ app }, runId) => {
        const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
        const { join } = process.getBuiltinModule('node:path')
        const database = new DatabaseSync(join(app.getPath('userData'), 'creative-home/generation-storage/generation-runtime.sqlite'), { readOnly: true })
        try {
          const row = database.prepare('SELECT status,error_json FROM generation_runs WHERE id=?').get(runId)
          const artifacts = database.prepare('SELECT id,metadata_json FROM artifacts WHERE run_id=?').all(runId)
          return { status: row?.status, error: row?.error_json ? JSON.parse(row.error_json) : undefined,
            artifacts: artifacts.map(value => { const metadata = JSON.parse(value.metadata_json); return { id: value.id, usage: metadata.usage, requestId: metadata.requestId } }) }
        } finally { database.close() }
      }, result.runId)
      result.usage ??= result.persisted.artifacts[0]?.usage
      result.requestId ??= result.persisted.artifacts[0]?.requestId
      result.error ??= result.persisted.error
    }
    result.capture = await session.capture(result.id + '-' + result.state)
  } catch (error) { result.status = 'Failed'; result.error = safeError(error); result.capture = await session.capture(result.id + '-harness-failed').catch(() => undefined) }
  const calls = await session.electronApp.evaluate(() => globalThis.__textLiveAcceptance.entries)
  session.report.calls = calls; result.calls = calls.slice(before)
  if (result.calls.length !== 1) { result.status = 'Failed'; result.callCountMismatch = result.calls.length }
  Object.assign(result, redactRequestIdentifiers(result))
  session.report.status = session.report.cases.some(value => value.status === 'Failed') ? 'Failed' : session.report.cases.some(value => value.status === 'Blocked') ? 'Blocked' : 'Passed'
  session.save(); return result
}

async function closeSession(session) {
  await session.electronApp.close()
  // Only this run's disposable profile. Keep database and result evidence, remove
  // its temporary encrypted credential container after the process has stopped.
  const profile = fs.realpathSync(session.profile)
  const parent = fs.realpathSync(path.join(root, 'tmp/text-generation-live'))
  assert.equal(path.dirname(path.dirname(profile)), parent)
  assert.equal(path.basename(profile), 'profile')
  assert.match(path.basename(path.dirname(profile)), /^run-[a-zA-Z0-9]+$/u)
  for (const name of ['creative-home', 'video-tool']) {
    const directory = path.join(profile, name)
    if (!fs.existsSync(directory)) continue
    assert.equal(fs.realpathSync(directory), directory)
    const file = path.join(directory, 'image-credentials.json')
    if (fs.existsSync(file)) fs.unlinkSync(file)
    assert(!fs.existsSync(file))
  }
  session.report.credentialsRemoved = true; session.report.finishedAt = new Date().toISOString(); session.save()
  for (const name of fs.readdirSync(session.output).filter(name => /\.(?:json|log|txt|ndjson)$/u.test(name))) {
    const content = fs.readFileSync(path.join(session.output, name), 'utf8')
    assert(!session.routes.some(route => route.key && content.includes(route.key)), 'Live evidence must not contain credentials')
  }
  for (const route of session.routes) route.key = ''
  session.report.credentialEvidenceCheck = 'Passed'; session.save()
}

module.exports = { readConnection, readRoutes, safeError, redactRequestIdentifiers, createSession, configureRoute, setupCase, runCase, closeSession }
