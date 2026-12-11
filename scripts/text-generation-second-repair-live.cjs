'use strict'
// Explicit invocation only. Credentials stay in the diagnostic process or Main.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto')
const assert = require('node:assert/strict'), { createRequire } = require('node:module')
const { readConnection, safeError, redactRequestIdentifiers } = require('./text-generation-live-acceptance.cjs')
const root = path.resolve(__dirname, '..'), appRoot = path.join(root, 'apps/video-tool')
const appRequire = createRequire(path.join(appRoot, 'package.json'))
const evidence = path.join(root, 'output/text-generation-second-repair-2026-10-20')
const digest = value => crypto.createHash('sha256').update(value).digest('hex')
const GPT_LABEL = 'GPT API （Codex反代中转线路）', ARK_LABEL = '火山引擎 API'

function reserveCall(caseId, facts, ledgerFile) {
  fs.mkdirSync(evidence, { recursive: true })
  const file = ledgerFile || path.join(evidence, 'real-call-ledger.json')
  const ledger = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { budget: 12, calls: [] }
  assert(ledger.calls.length < ledger.budget, 'Authorized generation POST budget exhausted')
  assert(!ledger.calls.some(call => call.caseId === caseId), 'Do not repeat an unchanged request')
  ledger.calls.push({ index: ledger.calls.length + 1, caseId, reservedAt: new Date().toISOString(), ...facts })
  fs.writeFileSync(file, JSON.stringify(ledger, null, 2))
  return update => {
    const current = JSON.parse(fs.readFileSync(file, 'utf8'))
    Object.assign(current.calls.find(call => call.caseId === caseId), redactRequestIdentifiers(update))
    fs.writeFileSync(file, JSON.stringify(current, null, 2))
  }
}

function classifyResult(state, adopted, httpStatus) {
  if (state === 'succeeded') return adopted ? 'Passed' : 'Failed'
  return httpStatus && httpStatus !== 200 ? 'Blocked' : 'Failed'
}

async function referenceRequest(credentialsFile) {
  const route = readConnection(credentialsFile, GPT_LABEL), url = new URL('/v1/responses', route.url)
  const body = { model: 'gpt-5.5', store: false, stream: true, input: [{ role: 'user', content: [{ type: 'input_text',
    text: '请用中文写一段约三百字的桌面创作工具使用建议，包含素材整理、生成与历史版本三个方面。' }] }], max_output_tokens: 2048 }
  const report = { model: body.model, protocol: 'responses', path: url.pathname, originHash: digest(url.origin).slice(0, 16),
    bodyKeys: Object.keys(body).sort(), stream: true, store: false, tokenParameter: 'max_output_tokens', tokenValue: 2048, temperatureApplied: false,
    inputParts: [{ type: 'input_text', characters: body.input[0].content[0].text.length }], networkStack: 'Node fetch, independent diagnostic process', status: 'Unrun' }
  const finish = reserveCall('gpt-original-reference-chinese-2048', report), start = Date.now()
  try {
    const response = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + route.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(180000) })
    report.httpStatus = response.status
    const bytes = Buffer.from(await response.arrayBuffer()); report.receivedBytes = bytes.length
    const requestId = response.headers.get('x-request-id'); if (requestId) report.requestIdHash = digest(requestId).slice(0, 16)
    if (!response.ok) {
      let error; try { error = JSON.parse(bytes.toString()).error } catch {}
      report.error = { code: 'http', ...(error?.type === 'api_error' ? { type: 'api_error' } : {}),
        ...(error?.message === 'Service temporarily unavailable' ? { safeMessage: 'Service temporarily unavailable' } : {}) }
      report.status = 'Blocked'
    } else {
      report.eventTypes = [...new Set([...bytes.toString().matchAll(/"type":\s*"(response\.[a-z_.]+)"/gu)].map(match => match[1]))].filter(type => type.length <= 96)
      report.completed = report.eventTypes.includes('response.completed'); report.status = report.completed ? 'Passed' : 'Failed'
    }
  } catch (error) { report.status = 'Blocked'; report.error = safeError(error) }
  finally {
    route.key = ''; report.elapsedMs = Date.now() - start
    fs.writeFileSync(path.join(evidence, 'gpt-reference.json'), JSON.stringify(report, null, 2)); finish(report)
  }
  return report
}

async function launchSession(electronLauncher, credentialsFile, options = {}) {
  const temporaryRoot = path.join(root, 'tmp/text-generation-second-live')
  fs.mkdirSync(temporaryRoot, { recursive: true }); fs.mkdirSync(evidence, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(temporaryRoot, 'run-')), profile = path.join(temporary, 'profile'); fs.mkdirSync(profile)
  const output = fs.mkdtempSync(path.join(evidence, 'live-app-'))
  const executablePath = options.packaged ? path.join(appRoot, 'release/win-unpacked/HoodMagic.exe') : appRequire('electron')
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL; delete env.HOODMAGIC_PROVIDER_CHAIN_FIXTURE
  const launch = { executablePath, cwd: root, env, args: [...(options.packaged ? [] : [appRoot]), '--user-data-dir=' + profile, '--use-angle=d3d11-warp'], timeout: 60000 }
  const app = await electronLauncher.launch(launch), page = await app.firstWindow()
  await page.waitForFunction(() => Boolean(window.videoTool && document.querySelector('.app-settings-button')), { timeout: 60000 })
  const runtime = await app.evaluate(({ app, BrowserWindow }) => ({ packaged: app.isPackaged, appPath: app.getAppPath(), profile: app.getPath('userData'),
    executablePath: process.execPath, bounds: BrowserWindow.getAllWindows()[0].getBounds(), contentBounds: BrowserWindow.getAllWindows()[0].getContentBounds() }))
  assert.equal(path.resolve(runtime.profile).toLowerCase(), profile.toLowerCase())
  const network = await page.evaluate(async () => { const value = await window.videoTool.getNetworkConfiguration(); return { mode: value.mode, revision: value.revision } })
  const report = { status: 'Unrun', startedAt: new Date().toISOString(), runtime, output, cases: [],
    network,
    build: { executableSha256: digest(fs.readFileSync(executablePath)), ...(options.packaged ? { asarSha256: digest(fs.readFileSync(path.join(appRoot, 'release/win-unpacked/resources/app.asar'))) } : {}) } }
  await app.evaluate(() => {
    const dc = process.getBuiltinModule('diagnostics_channel'); globalThis.__secondTextLive = { contracts: [], requests: [] }
    dc.channel('hoodmagic:text-request-contract').subscribe(value => globalThis.__secondTextLive.contracts.push(value))
    dc.channel('undici:request:create').subscribe(({ request }) => {
      if (request.method === 'POST' && /\/(?:responses|chat\/completions)$/u.test(request.path.split('?')[0]))
        globalThis.__secondTextLive.requests.push({ method: request.method, path: request.path.split('?')[0], at: Date.now() })
    })
    dc.channel('undici:request:headers').subscribe(({ request, response }) => {
      const last = globalThis.__secondTextLive.requests.findLast(value => value.path === request.path.split('?')[0] && !value.httpStatus)
      if (last) last.httpStatus = response.statusCode
    })
  })
  const session = { app, page, report, output, temporary, profile, credentialsFile, launch, routes: new Map(), save() {
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(redactRequestIdentifiers(report), null, 2))
  } }
  session.save(); await page.screenshot({ path: path.join(output, 'initial.png') }); return session
}

async function configure(session, routeId, model) {
  const label = routeId === 'ark' ? ARK_LABEL : GPT_LABEL
  const installation = await session.app.evaluate(async ({ ipcMain, BrowserWindow }, { file, label, routeId }) => {
    const lines = process.getBuiltinModule('fs').readFileSync(file, 'utf8').split(/\r?\n/u)
    const index = lines.findIndex(line => line.trim() === label); if (index < 0) throw Error('Authorized connection absent')
    const url = lines[index + 1].match(/https?:\/\/[^\s]+/u)?.[0]
    const apiKey = lines[index + 2].replace(/^\s*(?:API\s*Key|api_key|密钥|秘钥)\s*[:：]\s*/iu, '').trim()
    if (!url || !apiKey || /[\s：]/u.test(apiKey)) throw Error('Invalid authorized configuration')
    const contents = BrowserWindow.getAllWindows()[0].webContents, event = { sender: contents, senderFrame: contents.mainFrame }
    const call = (channel, request) => ipcMain._invokeHandlers.get(channel)(event, ...(request ? [request] : []))
    const { registryFingerprint } = await call('video-tool:list-provider-installation-definitions')
    return call('video-tool:upsert-provider-installation', { registryFingerprint, providerDefinitionId: routeId === 'ark' ? 'volcengine' : 'openai-compatible',
      connectionKind: 'custom', displayName: 'Second repair isolated ' + routeId, url, apiKey,
      ...(routeId === 'ark' ? { connectionScope: 'volcengine.ark-language-image-video' } : { endpointValues: { textProtocol: 'responses', chatTokenParameter: 'max_tokens' } }) })
  }, { file: session.credentialsFile, label, routeId })
  const configured = await session.page.evaluate(async ({ installationId, model }) => {
    const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
    const value = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installationId, upstreamModel: model })
    await api.setManagedProviderModelEnabled({ registryFingerprint, modelConfigId: value.id, enabled: true })
    await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: 'text', modelConfigId: value.id })
    return { modelId: value.id, inputPolicy: value.textInputPolicy }
  }, { installationId: installation.id, model })
  const route = { routeId, model, ...configured }; session.routes.set(routeId + ':' + model, route); return route
}

async function setupCase(session, route, surface, input = 'text') {
  const id = route.routeId + '-' + route.model + '-' + surface + '-' + input
  const prompt = input === 'image' ? '请用中文描述这张测试图片的主要颜色和视觉特点，约一百字。'
    : input === 'video' ? '请观察这份非敏感测试视频，用中文说明画面主色、是否有运动，约一百字。'
      : input === 'markdown' ? '请根据参考文档用中文归纳素材整理、生成和版本管理的三项约定，并准确引用文档内的验收短语。'
    : '请用中文写一段约三百字的桌面创作工具使用建议，包含素材整理、生成与历史版本三个方面。'
  let imageFile, imageBytes, extraInput
  if (input === 'markdown') {
    const text = '# 桌面创作流程约定\n素材按项目和来源整理；生成前确认输入与模型参数；已有结果由历史采用。\n验收短语：青色纸鹤穿过橙色拱门。\n'.repeat(30)
    extraInput = { kind: 'markdown', name: 'non-sensitive-creation-notes.md', mimeType: 'text/markdown', base64: Buffer.from(text).toString('base64') }
  }
  if (input === 'video') {
    const file = path.join(session.temporary, 'non-sensitive-blue-video.mp4')
    if (!fs.existsSync(file)) {
      const encoded = require('node:child_process').spawnSync(appRequire.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'),
        ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=640x360:r=12:d=5', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-n', file], { windowsHide: true, timeout: 30000 })
      assert.equal(encoded.status, 0, 'Non-sensitive video creation failed')
    }
    extraInput = { kind: 'video', name: path.basename(file), mimeType: 'video/mp4', base64: fs.readFileSync(file).toString('base64') }
  }
  if (input === 'image') {
    const pixels = Buffer.alloc(960 * 640 * 3); let seed = 19
    for (let index = 0; index < pixels.length; index++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; pixels[index] = index % 3 === 0 ? 160 + seed % 96 : seed % 64 }
    imageBytes = await appRequire('sharp')(pixels, { raw: { width: 960, height: 640, channels: 3 } }).png().toBuffer()
    imageFile = path.join(session.temporary, 'non-sensitive-red-noise.png'); fs.writeFileSync(imageFile, imageBytes)
  }
  let setup
  if (surface === 'canvas') {
    setup = await session.page.evaluate(async ({ model, modelId, prompt, id, image, extraInput }) => {
      const api = window.videoTool
      let attachments = []
      if (image) attachments = [await api.importTextGenerationInput({ kind: 'image', bytes: Uint8Array.from(atob(image), x => x.charCodeAt(0)), name: 'non-sensitive-red-noise.png', mimeType: 'image/png' })]
      if (extraInput) {
        const { base64, ...fields } = extraInput
        const imported = await api.importTextGenerationInput({ ...fields, bytes: Uint8Array.from(atob(base64), x => x.charCodeAt(0)) })
        attachments.push(imported.kind === 'video' ? { ...imported, processing: { mode: 'native', startSeconds: 0, endSeconds: imported.durationSeconds, maxFrames: 1 } } : imported)
      }
      await api.createWorkspaceItem({ kind: 'canvas', title: id })
      const item = (await api.getSessionState()).workspaceItems.find(value => value.title === id), graph = await api.getWorkflowForCanvasItem(item.id)
      const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision,
        operations: [{ type: 'add_nodes', nodes: [{ id: 'live-target', type: 'text_generation', position: { x: 140, y: 140 },
          data: { label: id, prompt, generationPrompt: prompt, modelConfigId: modelId, model, temperature: 0.3, maxTokens: 2048, documentText: '', ...(attachments.length ? { attachments } : {}) } }] }] })
      if (!receipt.ok) throw Error('Canvas setup rejected')
      const current = await api.getWorkflowForCanvasItem(item.id); await api.setActiveWorkspaceItem(item.id)
      return { surface: 'canvas', itemId: item.id, workflowId: graph.id, nodeId: current.nodes.find(value => value.type === 'text_generation').id }
    }, { model: route.model, modelId: route.modelId, prompt, id, image: imageBytes?.toString('base64'), extraInput })
  } else {
    setup = await session.page.evaluate(async ({ modelId, prompt, id }) => {
      const api = window.videoTool, doc = await api.createStoryboardBook({ commandId: crypto.randomUUID(), title: id })
      const column = doc.columns.find(value => value.kind === 'text' && value.binding.role === 'visual')
      const cell = doc.cells.find(value => value.columnId === column.columnId && value.rowId === doc.rows[0].rowId)
      const target = { bookId: doc.book.bookId, cellId: cell.cellId, rowId: cell.rowId, columnId: cell.columnId }
      await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'second-live', bookId: target.bookId,
        guard: { cells: [{ cellId: cell.cellId, expectedDraftRevision: cell.draftRevision }] }, operation: { kind: 'saveCellDraft', cellId: cell.cellId,
          draft: { prompt, modelConfigId: modelId, parameters: { maxTokens: 2048 }, contextSelections: [], mediaSelections: [] } } })
      await api.saveStoryboardViewPreferences({ bookId: target.bookId, hostId: 'storyboard-main', preferences: {
        columns: doc.columns.map(value => ({ columnId: value.columnId, width: 300, hidden: value.columnId !== column.columnId })), rowHeight: 'media', search: '', sort: 'manual' } })
      return { surface: 'storyboard', target, title: id }
    }, { modelId: route.modelId, prompt, id })
    if (imageFile) {
      await session.app.evaluate(({ dialog }, file) => { const original = dialog.showOpenDialog
        dialog.showOpenDialog = async () => { dialog.showOpenDialog = original; return { canceled: false, filePaths: [file] } }
      }, imageFile)
      await session.page.evaluate(async target => { const api = window.videoTool, doc = await api.getStoryboardBook(target.bookId), cell = doc.cells.find(value => value.cellId === target.cellId)
        await api.importStoryboardDraftReference({ commandId: crypto.randomUUID(), target, expectedDraftRevision: cell.draftRevision, mediaKind: 'image' })
      }, setup.target)
    }
  }
  await session.page.reload(); await session.page.waitForSelector('.app-settings-button')
  const result = { id, model: route.model, routeId: route.routeId, protocol: route.routeId === 'ark' ? 'chat-completions' : 'responses', input, setup, status: 'Unrun',
    ...(imageBytes ? { image: { bytes: imageBytes.length, sha256: digest(imageBytes), width: 960, height: 640 } } : {}) }
  if (extraInput) result.reference = { kind: extraInput.kind, bytes: Buffer.from(extraInput.base64, 'base64').length, sha256: digest(Buffer.from(extraInput.base64, 'base64')) }
  session.report.cases.push(result); session.save(); return result
}

async function snapshot(session, result) {
  return session.page.evaluate(async setup => {
    const api = window.videoTool
    if (setup.surface === 'canvas') {
      const view = await api.getTextGenerationNodeView({ workflowId: setup.workflowId, nodeId: setup.nodeId }), run = view.runs[0]
      const workflow = await api.getWorkflowForCanvasItem(setup.itemId)
      return run ? { state: run.status, run, text: view.activeText, body: workflow.nodes.find(value => value.id === setup.nodeId)?.data.documentText,
        artifacts: view.artifacts.filter(value => value.runId === run.id).length, historyCount: view.runs.length, selection: view.selection } : undefined
    }
    const current = (await api.listStoryboardCellGenerations(setup.target))[0], doc = await api.getStoryboardBook(setup.target.bookId)
    if (!current) return undefined
    const versions = await api.listStoryboardCellVersions(setup.target), text = versions.find(value => current.versionIds.includes(value.versionId))?.text
    return { state: current.state, generation: current, text, body: doc.cells.find(value => value.cellId === setup.target.cellId)?.value.text, artifacts: current.versionIds.length, historyCount: versions.length }
  }, result.setup)
}

async function runCase(session, result) {
  const finish = reserveCall(result.id, { model: result.model, protocol: result.protocol, input: result.input, surface: result.setup.surface })
  const before = await session.app.evaluate(() => ({ requests: globalThis.__secondTextLive.requests.length, contracts: globalThis.__secondTextLive.contracts.length }))
  const started = Date.now(); result.status = 'Running'; session.save()
  try {
    if (result.setup.surface === 'canvas') {
      await session.page.locator('.react-flow__node[data-id="' + result.setup.nodeId + '"] .workflow-generator-preview').click()
      await session.page.locator('.canvas-node-composer button.media-composer__send').click()
    } else {
      await session.page.locator('.nav-list button').filter({ hasText: /^(分镜本|Storyboards)$/u }).click()
      await session.page.locator('.storyboard-book-open').filter({ has: session.page.getByRole('heading', { name: result.setup.title, exact: true }) }).click()
      await session.page.locator('[data-grid-address="' + result.setup.target.cellId + '"]').click()
      await session.page.locator('.storyboard-cell-composer button.media-composer__send').click()
    }
    let terminalAt
    for (;;) {
      const current = await snapshot(session, result)
      if (current && ['succeeded', 'failed', 'cancelled', 'submission_unknown', 'interrupted', 'expired'].includes(current.state)) {
        const adopted = Boolean(current.text && current.body === current.text)
        if (current.state === 'succeeded' && !adopted && (!terminalAt || Date.now() - terminalAt < 10000)) terminalAt ??= Date.now()
        else {
          result.state = current.state; result.error = current.run?.error || (current.generation?.errorCode ? { code: current.generation.errorCode, textDiagnostic: current.generation.textDiagnostic } : undefined)
          result.adoption = current.run?.textAdoption; result.runId = current.run?.id || current.generation?.runId
          result.artifacts = current.artifacts; result.resultInOriginalTarget = adopted; result.historyCount = current.historyCount
          result.output = current.text ? { characters: current.text.length, sha256: digest(current.text) } : undefined
          result.execution = current.run?.execution
          const status = result.error?.textDiagnostic?.httpStatus
          result.status = classifyResult(current.state, adopted, status)
          break
        }
      }
      if (Date.now() - started > 660000) throw Object.assign(Error('Bound exceeded'), { code: 'acceptance_timeout' })
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    await session.page.screenshot({ path: path.join(session.output, result.id + '.png') })
  } catch (error) { result.status = 'Failed'; result.harnessError = safeError(error) }
  result.elapsedMs = Date.now() - started
  const traffic = await session.app.evaluate(() => globalThis.__secondTextLive)
  result.contracts = traffic.contracts.slice(before.contracts); result.requests = traffic.requests.slice(before.requests)
  if (result.requests.length !== 1) { result.status = 'Failed'; result.requestCountMismatch = result.requests.length }
  session.report.status = session.report.cases.some(value => value.status === 'Failed') ? 'Failed' : session.report.cases.some(value => value.status === 'Blocked') ? 'Blocked' : 'Passed'
  Object.assign(result, redactRequestIdentifiers(result)); session.save(); finish(result); return result
}

async function closeSession(session) {
  await session.app.close()
  const credentialFile = path.resolve(session.profile, 'video-tool/image-credentials.json')
  assert(credentialFile.startsWith(path.resolve(root, 'tmp/text-generation-second-live') + path.sep))
  if (fs.existsSync(credentialFile)) fs.unlinkSync(credentialFile)
  session.report.credentialsRemoved = true; session.report.finishedAt = new Date().toISOString(); session.save()
}

async function verifyPersistedResults(session, electronLauncher) {
  const cases = session.report.cases.filter(value => value.status === 'Passed' && value.state === 'succeeded')
  const inspect = async phase => {
    const results = []
    for (const result of cases) {
      const current = await snapshot(session, result)
      const bodyMatches = Boolean(current?.text && current.body === current.text && digest(current.text) === result.output.sha256)
      results.push({ caseId: result.id, status: bodyMatches && current.historyCount >= result.historyCount ? 'Passed' : 'Failed',
        state: current?.state, bodyMatchesArtifactAndOriginal: bodyMatches, historyCount: current?.historyCount,
        ...(result.input === 'image' ? { describesRedImage: /红/u.test(current?.text || '') } : {}),
        ...(result.input === 'markdown' ? { exactDocumentPhrase: (current?.text || '').includes('青色纸鹤穿过橙色拱门') } : {}),
        ...(result.input === 'video' ? { describesBlueVideo: /蓝/u.test(current?.text || ''), describesStaticScene: /静|无.{0,6}运动|没有.{0,6}运动/u.test(current?.text || '') } : {}) })
    }
    return { phase, status: results.every(value => value.status === 'Passed') ? 'Passed' : 'Failed', cases: results }
  }
  await session.page.reload(); await session.page.waitForSelector('.app-settings-button')
  const refresh = await inspect('refresh')
  await session.app.close()
  session.app = await electronLauncher.launch(session.launch); session.page = await session.app.firstWindow()
  await session.page.waitForFunction(() => Boolean(window.videoTool && document.querySelector('.app-settings-button')), { timeout: 60000 })
  await session.app.evaluate(() => {
    globalThis.__secondTextLive = { contracts: [], requests: [] }
    process.getBuiltinModule('diagnostics_channel').channel('undici:request:create').subscribe(({ request }) => {
      if (request.method === 'POST' && /\/(?:responses|chat\/completions)$/u.test(request.path.split('?')[0]))
        globalThis.__secondTextLive.requests.push({ method: request.method, path: request.path.split('?')[0] })
    })
  })
  const runtime = await session.app.evaluate(({ app }) => ({ packaged: app.isPackaged, appPath: app.getAppPath(), profile: app.getPath('userData') }))
  assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(session.profile).toLowerCase())
  const coldStart = await inspect('cold-start')
  const generationPosts = await session.app.evaluate(() => globalThis.__secondTextLive.requests.length)
  await session.page.screenshot({ path: path.join(session.output, 'real-results-after-cold-start.png') })
  const result = { status: refresh.status === 'Passed' && coldStart.status === 'Passed' && generationPosts === 0 ? 'Passed' : 'Failed',
    runtime, generationPostsObservedAfterColdStart: generationPosts,
    trafficCaptureScope: 'Subscription starts after cold Main initialization; zero startup POST recovery is independently covered by the controlled packaged acceptance.',
    refresh, coldStart }
  session.report.persistence = result; session.save(); return result
}

async function verifyAudioPreflight(session, route) {
  const wav = Buffer.alloc(44 + 32000)
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28)
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(32000, 40)
  for (let index = 0; index < 16000; index++) wav.writeInt16LE(Math.round(Math.sin(index * Math.PI * 2 * 440 / 16000) * 6000), 44 + index * 2)
  const before = await session.app.evaluate(() => globalThis.__secondTextLive.requests.length)
  const facts = await session.page.evaluate(async ({ modelId, model, base64 }) => {
    const api = window.videoTool
    const audio = await api.importTextGenerationInput({ kind: 'audio', name: 'non-sensitive-tone.wav', mimeType: 'audio/wav', bytes: Uint8Array.from(atob(base64), value => value.charCodeAt(0)) })
    const title = 'Exact model audio preflight ' + Date.now()
    await api.createWorkspaceItem({ kind: 'canvas', title })
    const item = (await api.getSessionState()).workspaceItems.find(value => value.title === title), workflow = await api.getWorkflowForCanvasItem(item.id)
    const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: workflow.id, expectedGraphRevision: workflow.revision,
      operations: [{ type: 'add_nodes', nodes: [{ id: 'audio-preflight', type: 'text_generation', position: { x: 100, y: 100 },
        data: { label: title, prompt: '请描述这段测试音频。', generationPrompt: '请描述这段测试音频。', modelConfigId: modelId, model, temperature: 0.3, maxTokens: 2048, documentText: '', attachments: [audio] } }] }] })
    if (!receipt.ok) throw Error('Audio preflight setup rejected')
    const current = await api.getWorkflowForCanvasItem(item.id), node = current.nodes.find(value => value.type === 'text_generation')
    let code
    try { await api.startCanvasNodeGeneration({ commandId: crypto.randomUUID(), workflowId: workflow.id, nodeId: node.id, expectedWorkflowRevision: current.revision }) }
    catch (error) { code = error.code || (/text_audio_transcription_required/u.test(error.message || '') ? 'text_audio_transcription_required' : 'unclassified_preflight') }
    const retained = await api.getWorkflowForCanvasItem(item.id), view = await api.getTextGenerationNodeView({ workflowId: workflow.id, nodeId: node.id })
    return { code, localRuns: view.runs.length, retainedAudio: retained.nodes.find(value => value.id === node.id).data.attachments?.[0]?.contentHash === audio.contentHash }
  }, { modelId: route.modelId, model: route.model, base64: wav.toString('base64') })
  const generationPosts = await session.app.evaluate(() => globalThis.__secondTextLive.requests.length) - before
  const result = { model: route.model, ...facts, generationPosts, status: facts.code === 'text_audio_transcription_required' && facts.localRuns === 0 && facts.retainedAudio && generationPosts === 0 ? 'Passed' : 'Failed',
    scope: 'Exact model has no declared native audio understanding; unsupported audio is retained and rejected locally rather than silently dropped or sent to another model.' }
  session.report.audioPreflight = result; session.save(); return result
}

module.exports = { referenceRequest, launchSession, configure, setupCase, runCase, snapshot, closeSession, verifyPersistedResults, verifyAudioPreflight, reserveCall, classifyResult, evidence, digest }
