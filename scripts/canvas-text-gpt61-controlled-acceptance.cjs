'use strict'

// Production Electron/Main/preload/SQLite with an explicit .invalid HTTP fixture.
// The exact model identity is intentional; no real supplier receives requests.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const { prepareSession } = require('./text-generation-app-support/session.cjs')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const digest = value => crypto.createHash('sha256').update(value).digest('hex')
async function waitFor(read, label, timeout = 25000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) { const value = await read(); if (value) return value; await delay(80) }
  throw Error('Timeout: ' + label)
}

async function runCanvasControlledAcceptance(electronLauncher, options = {}) {
  const responseText = '受控结果：已收到最新提示词、原始附件图片、素材库图片与上游文字。'
  const session = await prepareSession('canvas-gpt61-controlled', { modelId: 'gpt-6.1-sol', responseText })
  let packageIdentity
  if (options.packaged) {
    const executable = path.join(session.appRoot, 'release/win-unpacked/HoodMagic.exe')
    const asar = path.join(session.appRoot, 'release/win-unpacked/resources/app.asar')
    packageIdentity = { executable, executableSha256: digest(fs.readFileSync(executable)), asar, asarSha256: digest(fs.readFileSync(asar)) }
    session.launch = { ...session.launch, executablePath: executable, args: session.launch.args.filter(value => value !== session.appRoot) }
  }
  const appRequire = createRequire(path.join(session.appRoot, 'package.json'))
  const images = []
  for (const [name, color] of [['upload-original', '#ed4455'], ['library-original', '#1a9bce']]) {
    const bytes = await appRequire('sharp')({ create: { width: 120, height: 80, channels: 3, background: color } }).png().toBuffer()
    const file = path.join(session.temporary, name + '.png'); fs.writeFileSync(file, bytes)
    images.push({ name, file, mimeType: 'image/png', bytes: bytes.length, sha256: digest(bytes), base64: bytes.toString('base64') })
  }
  const report = { status: 'Running', evidenceClass: 'Actual Windows Electron App + production Main/preload/SQLite + controlled HTTP',
    exactModel: session.modelId, realSupplierCalls: 0, paidCalls: 0, output: session.output, profile: session.profile, build: session.build,
    startedAt: new Date().toISOString(), checks: [], actions: [], captures: [], requests: session.requests,
    ...(packageIdentity ? { packageIdentity } : {}),
    inputs: images.map(({ base64, ...facts }) => facts) }
  let app, page, identity
  const save = () => fs.writeFileSync(path.join(session.output, 'canvas-report.json'), JSON.stringify(report, null, 2))
  const capture = async name => { const file = path.join(session.output, name + '.png'); await page.screenshot({ path: file }); report.captures.push(file); save() }
  const phase = name => { report.phase = name; save() }
  const click = async (locator, double = false) => {
    await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded()
    const hit = await locator.evaluate(element => { const r = element.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
      return { x, y, clear: element.contains(document.elementFromPoint(x, y)), inert: Boolean(element.closest('[inert]')), disabled: element instanceof HTMLButtonElement && element.disabled } })
    assert.equal(hit.clear, true, 'Native target covered: ' + JSON.stringify(hit)); assert.equal(hit.inert, false); assert.equal(hit.disabled, false)
    if (double) await page.mouse.dblclick(hit.x, hit.y); else await page.mouse.click(hit.x, hit.y)
  }
  const action = async (label, operation) => { const start = Date.now(); await operation(); const elapsedMs = Date.now() - start; report.actions.push({ label, elapsedMs }); save(); assert(elapsedMs < 2000, label + ' exceeded two seconds') }
  const node = id => page.locator('.react-flow__node[data-id=' + JSON.stringify(id) + ']')
  const composer = () => page.locator('.canvas-node-composer[data-node-type=text_generation]')
  const graph = () => page.evaluate(itemId => window.videoTool.getWorkflowForCanvasItem(itemId), identity.itemId)
  const view = id => page.evaluate(target => window.videoTool.getTextGenerationNodeView(target), { workflowId: identity.workflowId, nodeId: id })
  const summarize = value => ({ runId: value.runs[0]?.id, status: value.runs[0]?.status, textAdoption: value.runs[0]?.textAdoption,
    selection: value.selection, execution: value.runs[0]?.execution, artifacts: value.artifacts.map(a => ({ id: a.id, runId: a.runId, kind: a.kind })),
    activeTextSha256: digest(value.activeText || '') })
  const launch = async () => {
    app = await electronLauncher.launch(session.launch)
    page = await waitFor(async () => (await app.windows()).find(value => value.url().includes('/renderer/index.html')), 'actual App window', 60000)
    await page.locator('.app-settings-button').waitFor()
    const runtime = await app.evaluate(({ app }) => ({ profile: app.getPath('userData'), packaged: app.isPackaged, appPath: app.getAppPath() }))
    assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(session.profile).toLowerCase()); report.runtime = runtime
    assert.equal(runtime.packaged, options.packaged === true)
    await app.evaluate(() => { const channel = process.getBuiltinModule('node:diagnostics_channel').channel;
      globalThis.__canvasSolControlled = { contracts: [], timings: [] };
      channel('hoodmagic:text-request-contract').subscribe(value => globalThis.__canvasSolControlled.contracts.push(value)); channel('hoodmagic:text-stage-timing').subscribe(value => globalThis.__canvasSolControlled.timings.push(value)) })
  }
  const showCanvas = async () => {
    await page.evaluate(itemId => window.videoTool.setActiveWorkspaceItem(itemId), identity.itemId)
    await page.reload(); await click(page.getByRole('button', { name: '工作台', exact: true })); await node(identity.target).waitFor()
    await click(page.getByRole('button', { name: 'Fit View', exact: true }))
  }
  const dismiss = async () => { for (let index = 0; index < 12 && await page.locator('.notification-dismiss:visible').count(); index++) await click(page.locator('.notification-dismiss:visible').first()) }
  const select = async id => { await click(node(id).locator('.workflow-generator-preview')); await composer().locator('textarea').waitFor() }
  const edit = async (id, text) => {
    await click(node(id).locator('.workflow-generator-preview'), true); await page.locator('dialog textarea').fill(text)
    await click(page.getByRole('button', { name: '保存并关闭', exact: true })); await page.locator('dialog').waitFor({ state: 'detached' })
    await waitFor(async () => (await graph()).nodes.find(value => value.id === id)?.data.documentText === text, 'native body edit persisted')
  }
  const clean = async () => {
    assert.equal(await composer().locator('[data-text-task-history],.storyboard-generation-status,.storyboard-version-history,[data-generation-versions-dialog]').count(), 0)
    assert.doesNotMatch(await composer().innerText(), /正在核对提交|查询任务状态|提交结果待确认|response\.metadata|responses_stream_/u)
  }
  const drag = async id => {
    await page.keyboard.press('Escape'); await dismiss()
    const before = (await graph()).nodes.find(value => value.id === id).position
    const box = await node(id).locator('.workflow-generator-preview').boundingBox(); assert(box)
    const start = { x: box.x + box.width / 2, y: box.y + box.height * 0.7 }, at = Date.now()
    await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(start.x + 65, start.y + 35, { steps: 12 }); await page.mouse.up()
    const after = await waitFor(async () => { const p = (await graph()).nodes.find(value => value.id === id).position; return p.x !== before.x || p.y !== before.y ? p : undefined }, 'native drag persisted')
    const elapsedMs = Date.now() - at; assert(elapsedMs < 2000); report.actions.push({ label: 'drag-' + id, elapsedMs, before, after }); save(); return after
  }
  const terminal = async (previous, adoption) => waitFor(async () => { const value = await view(identity.target), run = value.runs[0];
    if (!run || run.id === previous || run.status !== 'succeeded' || run.textAdoption !== adoption || run.execution.localActive) return undefined
    return value }, 'successful final artifact and adoption ' + adoption)
  const check = async (id, operation) => {
    phase(id); const value = { id, status: 'Running', startedAt: new Date().toISOString() }; report.checks.push(value); save()
    try { Object.assign(value, await operation()); value.status = 'Passed' }
    catch (error) { value.status = 'Failed'; value.error = String(error.stack || error); await capture(id + '-failure').catch(() => {}); throw error }
    finally { value.finishedAt = new Date().toISOString(); save() }
  }
  try {
    phase('launch-and-stage'); await launch()
    identity = await page.evaluate(async ({ upstreamModel, image }) => {
      const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
      const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'custom', displayName: 'Controlled Canvas Sol', url: 'https://text-repair-app.invalid/v1', apiKey: 'test-provider-chain-synthetic-test' })
      await api.upsertProviderInstallation({ registryFingerprint, providerInstallationId: installation.id, endpointValues: { baseUrl: 'https://text-repair-app.invalid/v1', textProtocol: 'responses' } })
      const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel })
      await api.setDefaultManagedProviderModel({ registryFingerprint, modelConfigId: model.id, mediaKind: 'text' })
      const uploaded = await api.uploadLocalAssetFile({ targetLibrary: 'local', assetType: 'Image', name: 'Library controlled original', fileName: 'library-original.png', mimeType: 'image/png', bytes: Uint8Array.from(atob(image), c => c.charCodeAt(0)).buffer })
      if (!uploaded.asset) throw Error('Owned library original import failed')
      const asset = uploaded.asset
      await api.createWorkspaceItem({ kind: 'canvas', title: 'GPT61 controlled Canvas' })
      const item = (await api.getSessionState()).workspaceItems.find(value => value.title === 'GPT61 controlled Canvas'), graph = await api.getWorkflowForCanvasItem(item.id)
      const makeText = (label, x, y) => ({ type: 'text_generation', position: { x, y }, data: { label, prompt: 'OLD-DRAFT', generationPrompt: 'OLD-DRAFT', modelConfigId: model.id, model: upstreamModel, temperature: 0.3, maxTokens: 256, documentText: 'Original ' + label } })
      const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: [
        { id: 'target', ...makeText('Controlled original target', 100, 120) },
        { id: 'unrelated', ...makeText('Unrelated editable body', 540, 120) },
        { id: 'source-image', type: 'image_asset', position: { x: 100, y: 550 }, data: { assetId: asset.id, assetUrl: asset.assetUrl, name: asset.name, status: asset.status, namespace: 'hoodmagic' } },
        { id: 'source-prompt', type: 'prompt', position: { x: 540, y: 550 }, data: { label: 'Upstream prompt sentinel', text: 'UPSTREAM-CODE: fir-826' } },
      ] }] })
      if (!receipt.ok) throw Error(JSON.stringify(receipt))
      const current = await api.getWorkflowForCanvasItem(item.id)
      await api.setActiveWorkspaceItem(item.id)
      return { itemId: item.id, workflowId: current.id, modelConfigId: model.id, target: current.nodes.find(n => n.data.label === 'Controlled original target').id,
        unrelated: current.nodes.find(n => n.data.label === 'Unrelated editable body').id, sourceImage: current.nodes.find(n => n.data.assetId === asset.id).id,
        sourcePrompt: current.nodes.find(n => n.data.label === 'Upstream prompt sentinel').id, assetId: asset.id }
    }, { upstreamModel: session.modelId, image: images[1].base64 })
    report.canvas = identity; save(); await showCanvas(); await capture('canvas-initial')
    await check('native-attachments-library-upstream-final-main-request', async () => {
      await select(identity.target)
      const latest = 'CASE:gated-success LATEST-DRAFT: birch-214 请依据两个图片和上游文字回答。'
      await composer().locator('textarea').fill(latest)
      await composer().locator('input[aria-label="上传参考文件"],input[aria-label="Upload reference files"]').setInputFiles(images[0].file)
      await waitFor(async () => (await graph()).nodes.find(n => n.id === identity.target)?.data.attachments?.length === 1, 'prompt original attachment saved')
      await click(composer().locator('.canvas-composer-pick-materials__add'))
      await click(node(identity.sourceImage).locator('.workflow-node-thumbnail')); await page.keyboard.press('Escape')
      await waitFor(async () => (await graph()).edges.some(e => e.sourceNodeId === identity.sourceImage && e.targetNodeId === identity.target), 'library reference selected through native Canvas UI')
      await select(identity.target); await click(composer().locator('.canvas-composer-pick-materials__add'))
      await click(node(identity.sourcePrompt).locator('.workflow-node-header')); await page.keyboard.press('Escape')
      await waitFor(async () => (await graph()).edges.some(e => e.sourceNodeId === identity.sourcePrompt && e.targetNodeId === identity.target), 'upstream prompt reference selected through native Canvas UI')
      await select(identity.target); await clean(); await capture('latest-draft-and-three-source-paths')
      const before = session.requests.length
      await click(composer().locator('button.media-composer__send'))
      await waitFor(() => session.requests.length === before + 1, 'held final Main submission')
      const held = await view(identity.target), run = held.runs[0]
      assert.equal(run.configurationSnapshot.modelConfigId, identity.modelConfigId); assert(run.inputSnapshot.prompt.includes('LATEST-DRAFT: birch-214')); assert(run.inputSnapshot.prompt.includes('UPSTREAM-CODE: fir-826')); assert(!run.inputSnapshot.prompt.includes('OLD-DRAFT'))
      const contracts = await app.evaluate(() => globalThis.__canvasSolControlled.contracts), contract = contracts.find(v => v.correlationId === run.id)
      assert(contract); assert.equal(contract.model, session.modelId); assert.equal(contract.protocol, 'responses'); assert.equal(contract.path, '/v1/responses')
      const parts = contract.orderedInputParts, imageParts = parts.filter(v => v.type === 'input_image'), textPart = parts.find(v => v.type === 'input_text')
      assert.equal(textPart.sha256, digest('user: ' + run.inputSnapshot.prompt)); assert.equal(imageParts.length, 2)
      assert.deepEqual(imageParts.map(({ sha256, bytes, mimeType }) => ({ sha256, bytes, mimeType })), images.map(({ sha256, bytes, mimeType }) => ({ sha256, bytes, mimeType })))
      assert.deepEqual(run.inputSnapshot.attachments.map(v => v.contentHash), images.map(v => v.sha256))
      report.contracts = contracts; report.stageTimings = await app.evaluate(() => globalThis.__canvasSolControlled.timings); save()
      return { runId: run.id, immutableTarget: { workflowId: identity.workflowId, nodeId: identity.target }, originalSources: { promptAttachment: images[0].sha256, libraryAsset: identity.assetId, graphSourceNode: identity.sourceImage, upstreamPrompt: identity.sourcePrompt }, finalContract: contract, latestSavedPrompt: true, exactModel: contract.model }
    })
    let targetPosition, unrelatedPosition
    await check('waiting-canvas-drag-edit-page-switch-direct-original-body', async () => {
      assert.equal((await view(identity.target)).runs[0].execution.localActive, true)
      targetPosition = await drag(identity.target); unrelatedPosition = await drag(identity.unrelated)
      await action('edit-unrelated-while-waiting', () => edit(identity.unrelated, 'Unrelated manual edit remains while target generates.'))
      await action('open-library-while-waiting', () => click(page.getByRole('button', { name: '素材库', exact: true })))
      await action('return-canvas-while-waiting', () => click(page.getByRole('button', { name: '工作台', exact: true })))
      await select(identity.target); await clean(); await capture('waiting-remains-interactive')
      assert.equal(session.releaseScenario('gated-success'), 1)
      const value = await terminal(undefined, 'applied'), currentGraph = await graph()
      assert.equal(currentGraph.nodes.find(v => v.id === identity.target).data.documentText, responseText); assert.equal(value.activeText, responseText)
      assert.equal(currentGraph.nodes.find(v => v.id === identity.unrelated).data.documentText, 'Unrelated manual edit remains while target generates.')
      assert.deepEqual(currentGraph.nodes.find(v => v.id === identity.target).position, targetPosition); assert.deepEqual(currentGraph.nodes.find(v => v.id === identity.unrelated).position, unrelatedPosition)
      assert.equal(value.artifacts.filter(v => v.runId === value.runs[0].id).length, 1)
      await waitFor(() => node(identity.target).locator('.workflow-generator-preview').innerText().then(v => v.includes(responseText)), 'visible direct body')
      await clean(); await capture('result-direct-original-node'); return { result: summarize(value), targetBodySha256: digest(responseText), unrelatedBodyPreserved: true, layoutPreserved: true }
    })
    await check('T07-T09-controlled-pure-and-image-stage-comparison-and-cancel', async () => {
      const comparisons = []
      for (const [kind, target] of [['pure-text', identity.unrelated], ['with-images', identity.target]]) {
        await dismiss(); await select(target)
        const before = (await view(target)).runs[0]?.id
        await composer().locator('textarea').fill('CASE:delayed 同一个连接的受控等待比较。')
        await click(composer().locator('button.media-composer__send'))
        await action(kind + '-scroll-during-first-token-wait', () => page.mouse.wheel(0, 100))
        const completed = await waitFor(async () => { const current = await view(target); return current.runs[0]?.id !== before && current.runs[0]?.status === 'succeeded' ? current : undefined }, kind + ' completed')
        const run = completed.runs[0], timings = await app.evaluate((_electron, id) => globalThis.__canvasSolControlled.timings.filter(item => item.runId === id), run.id)
        assert(timings.some(item => item.stage === 'preparation')); assert(timings.some(item => item.stage === 'first_text')); assert(timings.some(item => item.stage === 'persist'))
        comparisons.push({ kind, runId: run.id, stages: timings, controlledProviderDelayMs: 1600 })
      }
      await select(identity.unrelated); const count = session.requests.length
      await composer().locator('textarea').fill('CASE:hang Cancel this controlled request.')
      await click(composer().locator('button.media-composer__send'))
      await waitFor(() => session.requests.length > count, 'cancel request received by local fixture')
      await click(composer().getByRole('button', { name: '停止本地等待', exact: true }))
      await waitFor(async () => (await view(identity.unrelated)).runs[0]?.status === 'cancelled', 'cancel locally settles')
      assert.equal(session.requests.length, count + 1)
      return { comparisons, cancellation: true, automaticRetries: 0, scope: 'controlled server delay; no real supplier latency claim' }
    })
    const manualBody = '目标用户新编辑必须保留，生成候选只进入历史。'
    await check('target-manual-edit-protected-late-result-history', async () => {
      await dismiss(); const previous = (await view(identity.target)).runs[0].id, before = session.requests.length
      await select(identity.target); await composer().locator('textarea').fill('CASE:gated-success LATEST-DRAFT: protected-533 保留用户编辑。'); await click(composer().locator('button.media-composer__send'))
      await waitFor(() => session.requests.length === before + 1, 'held user conflict submission')
      await action('edit-target-while-waiting', () => edit(identity.target, manualBody)); assert.equal(session.releaseScenario('gated-success'), 1)
      const value = await terminal(previous, 'user_edited')
      assert.equal((await graph()).nodes.find(v => v.id === identity.target).data.documentText, manualBody); assert.notEqual(value.selection?.runId, value.runs[0].id)
      assert.equal(value.artifacts.filter(v => v.runId === value.runs[0].id).length, 1)
      await dismiss(); await click(node(identity.target).locator('button[aria-label^="版本管理"]')); const dialog = page.locator('[data-generation-versions-dialog]'); await dialog.waitFor()
      const lateArtifact = value.artifacts.find(v => v.runId === value.runs[0].id)
      await dialog.locator('[data-artifact-id=' + JSON.stringify(lateArtifact.id) + ']').waitFor()
      assert.equal(await dialog.locator('[data-generation-version-card=text]').count(), 3)
      assert((await dialog.innerText()).includes(responseText)); await capture('protected-user-body-and-late-history'); await page.keyboard.press('Escape')
      await select(identity.target); await clean(); return { result: summarize(value), bodySha256: digest(manualBody), lateArtifactRetained: true, historyOpenedNatively: true }
    })
    await check('cold-start-body-layout-history-no-repost', async () => {
      report.stageTimings = await app.evaluate(() => globalThis.__canvasSolControlled.timings)
      const beforeCalls = session.requests.length, beforeGraph = await graph(), beforeView = await view(identity.target)
      await app.close(); app = undefined; await launch(); await showCanvas()
      const afterGraph = await graph(), afterView = await view(identity.target); await delay(700)
      assert.equal(session.requests.length, beforeCalls); assert.deepEqual(afterGraph.nodes, beforeGraph.nodes); assert.deepEqual(afterGraph.edges, beforeGraph.edges)
      assert.equal(afterGraph.nodes.find(v => v.id === identity.target).data.documentText, manualBody); assert.deepEqual(afterView.runs.map(v => [v.id, v.status, v.textAdoption]), beforeView.runs.map(v => [v.id, v.status, v.textAdoption]))
      assert.deepEqual(afterView.artifacts.map(v => [v.id, v.runId]), beforeView.artifacts.map(v => [v.id, v.runId])); assert.deepEqual(afterView.selection, beforeView.selection)
      await click(node(identity.target).locator('button[aria-label^="版本管理"]')); const dialog = page.locator('[data-generation-versions-dialog]'); await dialog.waitFor()
      for (const artifact of beforeView.artifacts) await dialog.locator('[data-artifact-id=' + JSON.stringify(artifact.id) + ']').waitFor()
      assert.equal(await dialog.locator('[data-generation-version-card=text]').count(), 3)
      assert((await dialog.innerText()).includes(responseText)); await capture('cold-start-history-and-protected-body'); await page.keyboard.press('Escape')
      return { result: summarize(afterView), generationPostsAfterRestart: session.requests.length - beforeCalls, bodyRestored: true, originalLayoutRestored: true, historyRestored: true }
    })
    assert.deepEqual(session.requests.map(request => request.scenario), ['gated-success', 'delayed', 'delayed', 'hang', 'gated-success']); assert(session.requests.every(v => v.model === session.modelId)); report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'; report.error = String(error.stack || error); if (page) { await capture('failure').catch(() => {}); fs.writeFileSync(path.join(session.output, 'failure-dom.txt'), await page.locator('body').innerText().catch(() => 'Unavailable')) }
  } finally {
    session.releaseScenario('gated-success'); if (app) await app.close().catch(() => {}); await session.close(); report.finishedAt = new Date().toISOString(); report.totalLocalFixturePosts = session.requests.length; save()
  }
  return { status: report.status, report: path.join(session.output, 'canvas-report.json'), output: session.output, checks: report.checks.map(({ id, status }) => ({ id, status })), realSupplierCalls: 0, localFixturePosts: session.requests.length, error: report.error }
}

module.exports = { runCanvasControlledAcceptance }
if (require.main === module) {
  const playwrightPath = process.env.HOODMAGIC_PLAYWRIGHT_MODULE || 'playwright'
  runCanvasControlledAcceptance(require(playwrightPath)._electron, { packaged: process.argv.includes('--packaged') }).then(result => { process.stdout.write(JSON.stringify(result, null, 2) + '\n'); if (result.status !== 'Passed') process.exitCode = 1 }, error => { process.stderr.write(String(error.stack || error) + '\n'); process.exitCode = 1 })
}
