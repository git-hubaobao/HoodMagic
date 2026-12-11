'use strict'
// Actual packaged App / Main / preload / SQLite and production identity verifier.
// Only provider transport is simulated behind the isolated test switch.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict'), cp = require('node:child_process')
const { createRequire } = require('node:module')
const { prepareSession } = require('./text-generation-app-support/session.cjs')
const MODEL = 'doubao-seedance-2-5-260628', API_KEY = 'test-provider-chain-synthetic-portrait-inference'
const AK = 'provider-chain-synthetic-portrait-ak', SK = 'provider-chain-synthetic-portrait-sk', GROUP = 'synthetic-portrait-group', ASSET = 'asset-synthetic-portrait'
const TASK = '/api/v3/contents/generations/tasks', delay = ms => new Promise(resolve => setTimeout(resolve, ms)), hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
async function wait(read, label, timeout = 45000) { const end = Date.now() + timeout; while (Date.now() < end) { const value = await read(); if (value) return value; await delay(100) } throw Error('Timeout: ' + label) }
async function runOfficialPortraitAppAcceptance(launcher, options = {}) {
  assert.equal(options.packaged, true)
  const session = await prepareSession('official-portrait-app'), req = createRequire(path.join(session.appRoot, 'package.json'))
  const out = path.join(session.root, 'output/moyu-implementation-2026-10-28', path.basename(session.temporary)); fs.mkdirSync(out, { recursive: true })
  const original = path.join(session.temporary, 'synthetic-portrait-original.png'), video = path.join(session.temporary, 'synthetic-result.mp4')
  await req('sharp')({ create: { width: 1024, height: 1024, channels: 3, background: '#378B87' } }).png().toFile(original)
  const encoding = cp.spawnSync(req.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'), ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=640x360:d=5', '-pix_fmt', 'yuv420p', '-n', video], { windowsHide: true, timeout: 30000 })
  assert.equal(encoding.status, 0)
  const transportLog = path.join(out, 'transport.ndjson'), result = value => ({ Result: value }), manage = (action, value) => ({ host: 'ark.cn-beijing.volcengineapi.com', method: 'POST', path: '/', queryMatch: { Action: action, Version: '2024-01-01' }, json: result(value) })
  fs.writeFileSync(path.join(session.temporary, 'provider.json'), JSON.stringify({ logPath: transportLog, captureNativeRequests: true, localObjectStorage: true,
    routes: [
      manage('ListAssetGroups', { Items: [{ Id: GROUP, Name: 'Synthetic owned group', GroupType: 'LivenessFace', ProjectName: 'default' }] }),
      manage('GetAssetGroup', { Id: GROUP, Name: 'Synthetic owned group', GroupType: 'LivenessFace', ProjectName: 'default' }),
      manage('CreateAsset', { Id: ASSET }), manage('GetAsset', { Id: ASSET, GroupId: GROUP, ProjectName: 'default', AssetType: 'Image', Status: 'Active' }),
      { host: 'sts.volcengineapi.com', method: 'GET', path: '/', queryMatch: { Action: 'GetCallerIdentity', Version: '2018-01-01' }, json: result({ AccountId: 2000000000, Trn: 'trn:iam::2000000000:root', IdentityType: 'Account', IdentityId: '2000000000' }) },
      { host: 'open.volcengineapi.com', method: 'POST', path: '/', queryMatch: { Action: 'ListApiKeys', Version: '2024-01-01' }, json: result({ Items: [{ Id: 1 }] }) },
      { host: 'open.volcengineapi.com', method: 'POST', path: '/', queryMatch: { Action: 'GetRawApiKey', Version: '2024-01-01' }, json: result({ ApiKey: API_KEY }) },
      ...['chat', 'canvas', 'storyboard'].flatMap((surface, index) => [
        { host: 'ark.cn-beijing.volces.com', method: 'POST', path: TASK, model: MODEL, requestIndex: index + 1, json: { id: 'portrait-' + surface } },
        { host: 'ark.cn-beijing.volces.com', method: 'GET', path: TASK + '/portrait-' + surface, json: { id: 'portrait-' + surface, status: 'succeeded', model: MODEL, content: { video_url: 'https://portrait-result.invalid/' + surface + '.mp4' } } },
        { host: 'portrait-result.invalid', method: 'GET', path: '/' + surface + '.mp4', contentType: 'video/mp4', base64: fs.readFileSync(video).toString('base64') },
      ]),
    ] }))
  const executable = path.join(session.appRoot, 'release/win-unpacked/HoodMagic.exe'), asar = path.join(session.appRoot, 'release/win-unpacked/resources/app.asar')
  session.launch = { ...session.launch, executablePath: executable, args: session.launch.args.filter(arg => arg !== session.appRoot) }
  const report = { status: 'Running', evidenceClass: 'Packaged Windows App; actual UI/preload/Main/SQLite and production ownership verifier; simulated official transport responses', realSupplierCalls: 0, realUploads: 0, paidCalls: 0, profile: session.profile, output: out,
    packageIdentity: { executable, executableSha256: hash(executable), asar, asarSha256: hash(asar) }, fixture: { originalSha256: hash(original), resultSha256: hash(video), model: MODEL, group: GROUP, asset: ASSET }, checks: [], captures: [] }
  const save = () => fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2))
  const phase = name => { report.phase = name; save() }
  let app, page, identity
  const snapshot = modelConfigId => page.evaluate(modelConfigId => window.videoTool.arkPortraitOperation({ operation: 'list', ...(modelConfigId ? { modelConfigId } : {}) }).then(result => result.snapshot), modelConfigId)
  const capture = async label => { const file = path.join(out, label + '.png'); await page.screenshot({ path: file }); report.captures.push(file); save() }
  const select = async (scope, label, option) => { await scope.locator('label').filter({ hasText: label }).getByRole('button').click(); await page.getByRole('option', { name: option, exact: true }).click() }
  const launch = async () => { app = await launcher.launch(session.launch); page = await wait(async () => (await app.windows()).find(window => window.url().includes('/renderer/index.html')), 'window'); await page.locator('.app-settings-button').waitFor(); const runtime = await app.evaluate(({ app }) => ({ packaged: app.isPackaged, profile: app.getPath('userData'), appPath: app.getAppPath() })); assert(runtime.packaged); assert.equal(path.resolve(runtime.profile), path.resolve(session.profile)); report.runtime = runtime }
  const requests = () => fs.existsSync(transportLog) ? fs.readFileSync(transportLog, 'utf8').trim().split(/\r?\n/u).filter(Boolean).map(JSON.parse) : []
  const choosePortrait = async (scope, surface) => {
    if (surface === 'chat' || surface === 'canvas') await scope.getByRole('button', { name: '视频参数', exact: true }).click()
    const control = page.locator('.generation-specialized-control').filter({ hasText: '官方人像素材' })
    await select(control, '官方人像素材', 'synthetic-portrait-original.png')
    await wait(async () => (await control.innerText()).includes('synthetic-portrait-original.png'), 'official reference selected')
    if (surface !== 'storyboard') await page.keyboard.press('Escape')
  }
  try {
    phase('launch-and-provider-preparation'); await launch()
    identity = await page.evaluate(async ({ modelName, apiKey }) => {
      const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions(), settings = await api.getSettings()
      await api.saveObjectStorageConfig({ ...settings.objectStorage, enabled: true, name: 'Synthetic storage', vendor: 'aliyun-oss', authMode: 'long_term_key', accessKeyId: 'test-provider-chain-synthetic-access', accessKeySecret: 'test-provider-chain-synthetic-secret', region: 'cn-beijing', bucket: 'synthetic', publicDomain: 'https://storage.provider-chain.invalid', generatePublicUrl: true })
      const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'volcengine', connectionKind: 'official', connectionScope: 'volcengine.ark-language-image-video', url: 'https://ark.cn-beijing.volces.com', apiKey })
      const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: modelName })
      await api.setDefaultManagedProviderModel({ registryFingerprint, modelConfigId: model.id, mediaKind: 'video' })
      return { modelConfigId: model.id }
    }, { modelName: MODEL, apiKey: API_KEY })
    const ready = await snapshot(identity.modelConfigId); assert.equal(ready.models.length, 1)
    identity.inferenceConnectionId = ready.models[0].providerConnectionId
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
      globalThis.__portraitSyntheticDialogs = []
      dialog.showMessageBox = async options => {
        if (options.title !== '公开存储 / Public storage' || options.message !== '上传原件至 Synthetic storage？' || options.buttons?.[1] !== '确认上传 / Upload') throw Error('Unexpected native confirmation in isolated portrait acceptance')
        globalThis.__portraitSyntheticDialogs.push({ title: options.title, target: 'Synthetic storage', response: 1 })
        return { response: 1, checkboxChecked: false }
      }
    }, original)
    const batch = await page.evaluate(() => window.videoTool.importWorkbenchLibrary({ operationId: crypto.randomUUID(), target: { scope: { kind: 'local' }, folderId: null, category: 'portrait' }, source: { kind: 'native_picker' } }))
    await wait(async () => page.evaluate(id => window.videoTool.listWorkbenchImports().then(rows => rows.find(row => row.id === id)?.state === 'completed'), batch.id), 'original import')
    identity.entryId = await page.evaluate(() => window.videoTool.listWorkbenchLibrary({ scope: { kind: 'local' }, collection: 'portrait' }).then(page => page.items[0].entry.id))
    phase('native-portrait-management-and-upload')
    await page.getByRole('button', { name: '素材库', exact: true }).click(); await page.locator('[data-library-tab="portrait"]').click()
    await page.locator('[data-library-entry]').first().locator('input[type="checkbox"]').check()
    await page.locator('.library-heading-actions').getByRole('button', { name: '上传至厂商', exact: true }).click()
    let panel = page.locator('.ark-portrait-panel'); await panel.waitFor()
    await panel.getByLabel('名称', { exact: true }).fill('Synthetic official management')
    await panel.getByLabel('Access Key ID', { exact: true }).fill(AK); await panel.getByLabel('Secret Access Key', { exact: true }).fill(SK)
    await select(panel, '关联推理连接（生成时需要）', ready.models[0].label)
    await panel.getByRole('button', { name: '保存设置', exact: true }).click()
    identity.managementConnectionId = (await wait(async () => (await snapshot()).connections.find(row => row.name === 'Synthetic official management'), 'management save')).id
    await select(panel, '管理连接', 'Synthetic official management · default')
    await panel.getByRole('button', { name: '同步真人组', exact: true }).click()
    await wait(async () => (await snapshot()).groups.some(row => row.id === GROUP && row.writable), 'production verifier over simulated official Account and own-group responses')
    await select(panel, '本账户自有可写组', 'Synthetic owned group')
    const storage = await page.evaluate(() => window.videoTool.getWorkbenchLibraryStatus().then(value => value.connections[0]))
    await select(panel, '媒体传输存储', storage.name)
    await panel.getByRole('button', { name: '上传所选素材', exact: true }).click()
    const registration = await wait(async () => {
      const current = await snapshot(identity.modelConfigId)
      if (current.uploadFailures?.length) throw Error('Upload rejected: ' + JSON.stringify(current.uploadFailures))
      const failure = current.registrations.find(row => ['failed', 'submission_unknown', 'stale'].includes(row.status))
      if (failure) throw Error('Registration failed: ' + JSON.stringify({ status: failure.status, errorCode: failure.errorCode, restriction: failure.restriction }))
      return current.registrations.find(row => row.status === 'active' && row.executionEligible)
    }, 'actual upload and registration')
    report.nativeConfirmationFixture = await app.evaluate(() => globalThis.__portraitSyntheticDialogs)
    assert.equal(report.nativeConfirmationFixture.length, 1)
    identity.registrationId = registration.registrationId; report.identity = identity
    assert.equal(registration.remoteAssetId, ASSET); report.checks.push('native-management-upload-real-original-hash-and-mock-official-registration')
    await capture('01-registered-original'); await panel.getByRole('button', { name: '关闭', exact: true }).click()
    // Fixture preparation uses public APIs. Reference selection and generation use UI.
    phase('Chat-reference-and-generation')
    await page.evaluate(async ({ modelConfigId }) => {
      const api = window.videoTool
      await api.createWorkspaceItem({ kind: 'chat', title: 'Official portrait Chat' })
      const chat = (await api.getSessionState()).workspaceItems.find(row => row.title === 'Official portrait Chat')
      await api.setChatGenerationMode(chat.id, 'video')
      await api.setChatVideoDraft(chat.id, { modelConfigId, videoGenerationMode: 'reference', resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false, useWebSearch: false, returnLastFrame: false, watermark: false, seed: '' })
      await api.setActiveWorkspaceItem(chat.id)
    }, identity)
    await page.reload(); await page.locator('.app-settings-button').waitFor(); await page.getByRole('button', { name: '工作台', exact: true }).click()
    await choosePortrait(page.locator('.dream-composer-card'), 'chat')
    await page.locator('.dream-composer-card textarea').fill('Synthetic official portrait Chat motion')
    await page.locator('.dream-composer-card button.media-composer__send').click()
    const chatTask = await wait(async () => {
      const rows = await page.evaluate(() => window.videoTool.listVideoTasks())
      const failure = rows.find(row => ['failed', 'cancelled'].includes(row.status))
      if (failure) throw Error('Chat terminal failure: ' + JSON.stringify({ status: failure.status, error: failure.error }))
      return rows.find(row => row.status === 'succeeded' && row.localSaveStatus === 'saved')
    }, 'Chat official generation')
    // Renderer deliberately does not receive native paths. Inspect the isolated
    // persisted Main record for the original rather than weakening that DTO.
    const persistedChat = JSON.parse(fs.readFileSync(path.join(session.profile, 'video-tool/data.json'), 'utf8')).tasks.find(row => row.id === chatTask.id)
    assert(persistedChat.localFilePath && path.resolve(persistedChat.localFilePath).startsWith(path.resolve(session.profile) + path.sep) && fs.existsSync(persistedChat.localFilePath), 'Chat result must be saved as an actual local file')
    assert(JSON.stringify(chatTask).includes(identity.registrationId)); report.chat = { id: chatTask.id, status: chatTask.status }; report.checks.push('Chat-official-reference-real-Main-task-persistence'); await capture('02-chat-result')
    phase('Canvas-reference-and-generation')
    const canvas = await page.evaluate(async ({ modelConfigId }) => {
      const api = window.videoTool; await api.createWorkspaceItem({ kind: 'canvas', title: 'Official portrait Canvas' })
      const item = (await api.getSessionState()).workspaceItems.find(row => row.title === 'Official portrait Canvas'), graph = await api.getWorkflowForCanvasItem(item.id)
      const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: [{ id: 'official-video', type: 'video_generation', position: { x: 100, y: 80 }, data: { label: 'Official portrait video', modelConfigId, prompt: 'Synthetic official portrait Canvas motion', generationMode: 'reference', resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false } }] }] })
      if (!receipt.ok) throw Error(JSON.stringify(receipt)); await api.setActiveWorkspaceItem(item.id)
      const saved = await api.getWorkflowForCanvasItem(item.id); return { itemId: item.id, workflowId: saved.id, nodeId: saved.nodes.find(row => row.data.label === 'Official portrait video').id }
    }, identity)
    await page.reload(); await page.locator('.app-settings-button').waitFor(); await page.getByRole('button', { name: '工作台', exact: true }).click()
    await page.getByRole('button', { name: 'Fit View', exact: true }).click()
    await page.locator('.react-flow__node[data-id="' + canvas.nodeId + '"]').locator('.workflow-generator-preview').click()
    const canvasPanel = page.locator('.canvas-node-composer'); await canvasPanel.waitFor(); await choosePortrait(canvasPanel, 'canvas')
    await canvasPanel.locator('button.media-composer__send').click()
    const canvasView = await wait(async () => { const view = await page.evaluate(({ workflowId, nodeId }) => window.videoTool.getVideoGenerationNodeView({ workflowId, nodeId }), canvas); const failure = view.runs.find(row => ['failed', 'cancelled'].includes(row.status)); if (failure) throw Error('Canvas terminal failure: ' + JSON.stringify({ status: failure.status, error: failure.error })); return view.runs.some(row => row.status === 'succeeded') ? view : undefined }, 'Canvas official generation')
    assert(JSON.stringify(canvasView).includes(identity.registrationId)); assert(canvasView.artifacts.length > 0); report.canvas = { ...canvas, runId: canvasView.runs[0].id, artifacts: canvasView.artifacts.length }; report.checks.push('Canvas-official-reference-real-frozen-run-and-artifact'); await capture('03-canvas-result')
    phase('Storyboard-reference-and-generation')
    const storyBookId = await page.evaluate(() => window.videoTool.createStoryboardBook({ commandId: crypto.randomUUID(), title: 'Official portrait Storyboard' }).then(document => document.book.bookId))
    await page.getByRole('button', { name: '分镜本', exact: true }).click(); await page.getByText('Official portrait Storyboard', { exact: true }).click()
    await page.getByRole('button', { name: '加列', exact: true }).click()
    const columnDialog = page.locator('.storyboard-column-dialog')
    await columnDialog.getByLabel('名称', { exact: true }).fill('Official portrait video')
    await columnDialog.getByRole('button', { name: '类别', exact: true }).click()
    await page.getByRole('option', { name: '视频参考', exact: true }).click()
    await columnDialog.getByRole('button', { name: '保存', exact: true }).click(); await columnDialog.waitFor({ state: 'detached' })
    const storySetup = await page.evaluate(async ({ bookId }) => {
      const api = window.videoTool, document = await api.getStoryboardBook(bookId), column = document.columns.find(row => row.title === 'Official portrait video')
      if (column?.kind !== 'video' || column.binding.kind !== 'reference' || column.binding.role !== 'reference_video') throw Error('Native column editor did not create the supported video reference category')
      const cell = document.cells.find(row => row.columnId === column.columnId && row.rowId === document.rows[0].rowId)
      if (cell.draft.prompt || cell.draft.modelConfigId || cell.draft.mode || Object.keys(cell.draft.parameters).length) throw Error('Storyboard acceptance must start from an empty native draft')
      return { target: { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }, initialDraft: cell.draft }
    }, { bookId: storyBookId })
    const story = storySetup.target; report.storyboardNativeInitialDraft = storySetup.initialDraft
    report.checks.push('native-Storyboard-video-reference-column-created-through-supported-category')
    await page.locator('[data-grid-address="' + story.cellId + '"] .storyboard-media-cell').click()
    const storyPanel = page.locator('.storyboard-cell-composer'); await storyPanel.waitFor()
    await storyPanel.getByRole('button', { name: '选择视频模型', exact: true }).click()
    await page.locator('[role="option"][data-value="' + identity.modelConfigId + '"]').click()
    await storyPanel.getByRole('button', { name: '视频设置', exact: true }).click()
    const videoParameters = page.locator('.video-parameter-popover')
    await videoParameters.getByLabel('生成模式', { exact: true }).selectOption('reference')
    await videoParameters.getByLabel('比例', { exact: true }).selectOption(JSON.stringify('16:9'))
    await videoParameters.getByLabel('清晰度', { exact: true }).selectOption(JSON.stringify('720p'))
    const durationControl = videoParameters.getByLabel('时长（秒）', { exact: true })
    if (await durationControl.evaluate(element => element.tagName === 'SELECT')) await durationControl.selectOption('5')
    else await durationControl.fill('5')
    await videoParameters.getByLabel('生成声音', { exact: true }).selectOption('false')
    await storyPanel.getByRole('button', { name: '视频设置', exact: true }).click()
    await storyPanel.getByLabel('单元格生成提示词', { exact: true }).fill('Synthetic official portrait Storyboard motion')
    await choosePortrait(storyPanel, 'storyboard')
    report.storyboardNativeConfiguration = await wait(async () => page.evaluate(({ bookId, cellId, modelConfigId, registrationId }) => window.videoTool.getStoryboardBook(bookId).then(document => {
      const draft = document.cells.find(row => row.cellId === cellId)?.draft
      return draft?.modelConfigId === modelConfigId && draft.mode === 'reference' && draft.prompt === 'Synthetic official portrait Storyboard motion' && draft.parameters.durationSeconds === 5 && draft.parameters.aspectRatio === '16:9' && draft.parameters.resolution === '720p' && draft.parameters.generateAudio === false && JSON.stringify(draft.parameters.officialRegistrations ?? []).includes(registrationId) ? draft : undefined
    }), { ...story, ...identity }), 'native Storyboard model, mode, parameters, prompt and registration saved by production controller')
    report.checks.push('native-Storyboard-empty-draft-model-mode-parameters-prompt-and-official-selection')
    await storyPanel.locator('button.media-composer__send').click()
    const storyView = await wait(async () => { const rows = await page.evaluate(target => window.videoTool.listStoryboardCellGenerations(target), story); const failure = rows.find(row => ['failed', 'cancelled'].includes(row.state)); if (failure) throw Error('Storyboard terminal failure: ' + JSON.stringify({ state: failure.state, errorCode: failure.errorCode })); return rows.find(row => row.state === 'succeeded') }, 'Storyboard official generation')
    const storyVersion = (await page.evaluate(target => window.videoTool.listStoryboardCellVersions(target), story)).find(row => storyView.versionIds.includes(row.versionId))
    assert.equal(storyVersion?.mediaSource?.mediaKind, 'video'); assert.equal(storyVersion.mediaSource.availability, 'available')
    assert(storyVersion.mediaSource.previewUrl.startsWith('hoodmagic-media:'))
    const adoptedInitially = await page.evaluate(({ bookId, cellId, versionId }) => window.videoTool.getStoryboardBook(bookId).then(document => document.cells.find(row => row.cellId === cellId)?.value.slots?.some(slot => slot.selectedVersionId === versionId)), { ...story, versionId: storyVersion.versionId })
    if (adoptedInitially) {
      // The unchanged cell legitimately auto-adopts. Remove only this isolated
      // cell's selected slot through native UI, then explicitly restore history.
      await storyPanel.getByRole('button', { name: '关闭单元格编辑器', exact: true }).click()
      await page.locator('[data-grid-address="' + story.cellId + '"]').getByRole('button', { name: /^移除素材 /u }).click()
      await wait(async () => page.evaluate(({ bookId, cellId }) => window.videoTool.getStoryboardBook(bookId).then(document => document.cells.find(row => row.cellId === cellId)?.value.slots?.length === 0), story), 'native cell slot removal retained history')
      await page.locator('[data-grid-address="' + story.cellId + '"] .storyboard-media-cell').click()
    }
    await storyPanel.getByRole('button', { name: '历史', exact: true }).click()
    const versionCard = page.locator('[data-version-id="' + storyVersion.versionId + '"]')
    await versionCard.waitFor()
    await versionCard.getByRole('button', { name: /^预览 /u }).click()
    const historyPreview = page.locator('.storyboard-history-preview')
    const videoFacts = await wait(async () => historyPreview.locator('video').evaluate(video => video.readyState >= 1 ? { width: video.videoWidth, height: video.videoHeight, duration: video.duration } : undefined), 'Storyboard actual managed video decode')
    assert.equal(videoFacts.width, 640); assert.equal(videoFacts.height, 360); assert(Math.abs(videoFacts.duration - 5) < 0.2)
    await historyPreview.getByRole('button', { name: '关闭预览', exact: true }).click()
    await versionCard.getByRole('button', { name: '采用', exact: true }).click()
    await wait(async () => page.evaluate(({ bookId, cellId, versionId }) => window.videoTool.getStoryboardBook(bookId).then(document => document.cells.find(row => row.cellId === cellId)?.value.slots?.some(slot => slot.selectedVersionId === versionId)), { ...story, versionId: storyVersion.versionId }), 'Storyboard explicit result adoption')
    report.storyboard = { target: story, generation: storyView, versionId: storyVersion.versionId, videoFacts }; report.checks.push('Storyboard-official-reference-real-cell-task-managed-video-decode-and-explicit-adoption'); await capture('04-storyboard-result')
    const posts = requests().filter(row => row.method === 'POST' && row.path === TASK)
    assert.equal(posts.length, 3); for (const row of posts) assert(JSON.stringify(row).includes('asset://' + ASSET), 'Official adapter must serialize the registered asset URI')
    assert(requests().every(row => row.matched === true), 'All provider requests must be handled by the isolated fixture')
    const before = await snapshot(identity.modelConfigId); assert(!/encryptedCredentials|managementScope|provider-chain-synthetic-portrait-(ak|sk|inference)/u.test(JSON.stringify(before)))
    phase('cold-restart-recovery')
    await app.close(); app = undefined; await launch()
    assert.equal((await snapshot(identity.modelConfigId)).registrations.find(row => row.registrationId === identity.registrationId)?.executionEligible, true)
    assert.equal(requests().filter(row => row.action === 'CreateAsset').length, 1, 'Restart must never duplicate registration')
    assert.equal((await page.evaluate(() => window.videoTool.listVideoTasks())).find(row => row.id === chatTask.id)?.status, 'succeeded')
    assert((await page.evaluate(({ workflowId, nodeId }) => window.videoTool.getVideoGenerationNodeView({ workflowId, nodeId }), canvas)).runs.some(row => row.status === 'succeeded'))
    assert((await page.evaluate(target => window.videoTool.listStoryboardCellGenerations(target), story)).length > 0)
    assert(await page.evaluate(({ bookId, cellId, versionId }) => window.videoTool.getStoryboardBook(bookId).then(document => document.cells.find(row => row.cellId === cellId)?.value.slots?.some(slot => slot.selectedVersionId === versionId)), { ...story, versionId: storyVersion.versionId }))
    report.checks.push('three-surface-requests-use-official-asset-uri', 'cold-restart-preserves-registration-and-three-surface-results-without-create-replay')
    report.requests = requests(); report.status = 'Passed'
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error); if (page) await capture('failure').catch(() => {}); throw Object.assign(error, { evidenceOutput: out }) }
  finally { report.requests = requests(); if (app) await app.close().catch(() => {}); await session.close(); save() }
  return report
}
module.exports = { runOfficialPortraitAppAcceptance }
if (require.main === module) runOfficialPortraitAppAcceptance(require(process.env.HOODMAGIC_PLAYWRIGHT_MODULE || 'playwright')._electron, { packaged: process.argv.includes('--packaged') }).then(report => console.log(JSON.stringify(report)), error => { console.error(JSON.stringify({ error: String(error.stack || error), output: error.evidenceOutput })); process.exitCode = 1 })
