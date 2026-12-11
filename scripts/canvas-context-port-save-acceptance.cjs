'use strict'

// Native Canvas gestures, production Main/preload/persistence, local HTTP only.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { prepareSession } = require('./text-generation-app-support/session.cjs')
const { createFixtures } = require('./gpt61-multimodal-app-acceptance.cjs')
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(read, label, timeout = 20000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await Promise.race([read(), delay(3000).then(() => { throw Error('Pending App read: ' + label) })])
    if (value) return value
    await delay(80)
  }
  throw Error('Timeout: ' + label)
}
async function run(electronLauncher, options = {}) {
  const answer = 'PORT-RESULT: 已依据图片生成新的画面提示词。'
  const session = await prepareSession('canvas-context-port-save', { modelId: 'gpt-6.1-sol', responseText: answer })
  const fixtures = await createFixtures(path.join(session.temporary, 'materials'))
  const report = { status: 'Running', evidenceClass: 'Actual Electron/Main/preload/SQLite; local controlled HTTP; no real inference', startedAt: new Date().toISOString(), exactModel: session.modelId, realCalls: 0, profile: session.profile, output: session.output, checks: [], requests: session.requests, captures: [] }
  if (options.packaged) {
    const executable = path.join(session.appRoot, 'release/win-unpacked/HoodMagic.exe'), asar = path.join(session.appRoot, 'release/win-unpacked/resources/app.asar')
    session.launch = { ...session.launch, executablePath: executable, args: session.launch.args.filter(a => a !== session.appRoot) }
    report.package = { executable, executableSha256: digest(fs.readFileSync(executable)), asarSha256: digest(fs.readFileSync(asar)) }
  }
  const save = () => fs.writeFileSync(path.join(session.output, 'context-port-report.json'), JSON.stringify(report, null, 2))
  let app, page, identity, target, downstream
  const node = id => page.locator('.react-flow__node[data-id=' + JSON.stringify(id) + ']')
  const graph = () => page.evaluate(item => window.videoTool.getWorkflowForCanvasItem(item), identity.itemId)
  const view = id => page.evaluate(target => window.videoTool.getTextGenerationNodeView(target), { workflowId: identity.workflowId, nodeId: id })
  const panel = () => page.locator('.canvas-node-composer[data-node-type=text_generation]')
  const capture = async name => { const file = path.join(session.output, name + '.png'); await page.screenshot({ path: file }); report.captures.push(file); save() }
  const click = async locator => { await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded(); await locator.click({ timeout: 3000 }) }
  const launch = async () => {
    app = await electronLauncher.launch(session.launch)
    page = await until(async () => (await app.windows()).find(w => w.url().includes('/renderer/index.html')), 'App window', 60000)
    await page.locator('.app-settings-button').waitFor()
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setSize(1600, 1000) })
    await app.evaluate(() => { globalThis.__contextPortContracts = []; process.getBuiltinModule('diagnostics_channel').channel('hoodmagic:text-request-contract').subscribe(c => globalThis.__contextPortContracts.push(c)) })
  }
  const show = async () => { await page.evaluate(item => window.videoTool.setActiveWorkspaceItem(item), identity.itemId); await page.reload(); await node(identity.source).waitFor(); await click(page.getByRole('button', { name: 'Fit View', exact: true })) }
  const select = async id => { await click(node(id).locator('.workflow-generator-preview')); await panel().locator('textarea').waitFor() }
  const dismiss = async () => { for (let i = 0; i < 10 && await page.locator('.notification-dismiss:visible').count(); i++) await click(page.locator('.notification-dismiss:visible').first()) }
  const check = async (id, operation) => {
    const item = { id, status: 'Running' }; report.checks.push(item); report.phase = id; save()
    try { Object.assign(item, await operation()); item.status = 'Passed' } catch (error) { item.status = 'Failed'; item.error = String(error.stack || error); throw error } finally { save() }
  }
  const createFromPort = async source => {
    await page.keyboard.press('Escape'); await dismiss(); await click(page.getByRole('button', { name: 'Fit View', exact: true }))
    await delay(400) // Fit View animates the viewport; gestures need its final coordinates.
    const before = new Set(await page.locator('.react-flow__node').evaluateAll(nodes => nodes.map(n => n.getAttribute('data-id'))))
    await node(source).hover(); await delay(150) // Ports become interactive on node hover.
    const handle = await node(source).locator('[data-handleid=reference-out]').boundingBox(); assert(handle)
    const stage = await page.locator('.react-flow__pane').boundingBox(); assert(stage)
    const drop = await page.evaluate(({ stage, handle }) => {
      const candidates = [[handle.x + 350, handle.y + 80], [handle.x + 100, handle.y + 350]]
      for (let y = stage.y + stage.height - 100; y > stage.y + 100; y -= 120)
        for (let x = stage.x + stage.width - 100; x > stage.x + 100; x -= 180) candidates.push([x, y])
      return candidates.map(([x, y]) => ({ x, y })).find(({ x, y }) => {
        if (x < stage.x + 40 || x > stage.x + stage.width - 40 || y < stage.y + 80 || y > stage.y + stage.height - 60 || Math.hypot(x - handle.x, y - handle.y) < 150) return false
        return document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')
      })
    }, { stage, handle })
    assert(drop, 'A visible blank Canvas drop point is required'); const { x, y } = drop
    const hit = await page.evaluate(handle => document.elementFromPoint(handle.x + handle.width / 2, handle.y + handle.height / 2)?.closest('[data-handleid]')?.getAttribute('data-handleid'), handle)
    assert.equal(hit, 'reference-out', 'The native drag must start on the settled output handle')
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2); await page.mouse.down(); await page.mouse.move(x, y, { steps: 16 }); await page.mouse.up()
    await click(page.locator('.canvas-port-create-menu').getByRole('menuitem').filter({ hasText: /^(文本生成|Text generation)/u }))
    await until(async () => (await page.locator('.react-flow__node-text_generation').evaluateAll(nodes => nodes.map(n => n.getAttribute('data-id')))).find(id => !before.has(id)), 'native new text node')
    return await until(async () => { const g = await graph(); return g.edges.find(e => e.sourceNodeId === source && !before.has(e.targetNodeId) && g.nodes.some(n => n.id === e.targetNodeId && n.type === 'text_generation'))?.targetNodeId }, 'native new text identity saved')
  }
  const drag = async id => {
    await page.keyboard.press('Escape'); await dismiss(); const before = (await graph()).nodes.find(n => n.id === id).position
    const box = await node(id).locator('.workflow-node-thumbnail').boundingBox(); assert(box)
    const x = box.x + box.width / 2, y = box.y + box.height / 2, start = Date.now()
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 36, y + 24, { steps: 8 }); await page.mouse.up()
    const after = await until(async () => { const p = (await graph()).nodes.find(n => n.id === id).position; return p.x !== before.x || p.y !== before.y ? p : undefined }, 'drag persisted')
    return { nodeId: id, before, after, elapsedMs: Date.now() - start }
  }
  try {
    await launch()
    identity = await page.evaluate(async image => {
      const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
      const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'custom', displayName: 'Context port fixture', url: 'https://text-repair-app.invalid/v1', apiKey: 'test-provider-chain-synthetic-test' })
      await api.upsertProviderInstallation({ registryFingerprint, providerInstallationId: installation.id, endpointValues: { baseUrl: 'https://text-repair-app.invalid/v1', textProtocol: 'responses' } })
      const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: 'gpt-6.1-sol' })
      await api.setDefaultManagedProviderModel({ registryFingerprint, modelConfigId: model.id, mediaKind: 'text' })
      const imported = await api.uploadLocalAssetFile({ targetLibrary: 'local', assetType: 'Image', name: 'Legacy source original', fileName: 'source.png', mimeType: 'image/png', bytes: Uint8Array.from(atob(image), c => c.charCodeAt(0)).buffer })
      if (!imported.asset) throw Error('Fixture original upload failed'); const asset = imported.asset
      await api.createWorkspaceItem({ kind: 'canvas', title: 'Existing Canvas context-port regression' })
      const item = (await api.getSessionState()).workspaceItems.find(i => i.title === 'Existing Canvas context-port regression'), graph = await api.getWorkflowForCanvasItem(item.id)
      const data = { assetId: asset.id, assetUrl: asset.assetUrl, name: asset.name, status: asset.status, namespace: 'hoodmagic' }
      const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: [
        { id: 'source', type: 'image_asset', position: { x: 0, y: 0 }, data },
        { id: 'unrelated-image', type: 'image_asset', position: { x: 0, y: 500 }, data: { ...data, name: 'Unrelated image' } },
      ] }] })
      if (!receipt.ok) throw Error('Fixture graph rejected')
      return { itemId: item.id, workflowId: graph.id, source: receipt.result.workflow.nodes.find(n => n.data.name === 'Legacy source original').id, unrelated: receipt.result.workflow.nodes.find(n => n.data.name === 'Unrelated image').id, assetId: asset.id }
    }, fs.readFileSync(fixtures.first.file).toString('base64'))
    report.identity = identity; await app.close(); app = undefined
    // Only this disposable test profile is edited to represent an old local asset.
    const dataFile = path.join(session.profile, 'video-tool/data.json'), data = JSON.parse(fs.readFileSync(dataFile))
    const source = data.assetCache.items.find(a => a.id === identity.assetId); assert(source); delete source.videoInputMediaFacts
    fs.writeFileSync(dataFile, JSON.stringify(data, null, 2)); await launch(); await show()
    await check('native-image-output-port-to-new-text-context', async () => {
      const created = await createFromPort(identity.source); await select(created); await panel().locator('textarea').fill('CASE:gated-success LATEST-PORT-PROMPT 分析参考图片并写新的提示词。')
      await click(panel().locator('button.media-composer__send')); await until(() => Promise.resolve(session.requests.length === 1), 'first generation request')
      const g = await graph(), edge = g.edges.find(e => e.sourceNodeId === identity.source); assert(edge); target = edge.targetNodeId
      assert.equal(edge.targetHandle, 'referenceImages'); assert.equal(edge.sourceHandle, 'image'); assert(!target.startsWith('draft-'))
      const contracts = await app.evaluate(() => globalThis.__contextPortContracts), image = contracts[0].orderedInputParts.find(p => p.type === 'input_image')
      assert.equal(image.sha256, fixtures.first.sha256); assert.equal(contracts[0].model, session.modelId)
      const moved = await drag(identity.unrelated); assert(moved.elapsedMs < 3000); await click(page.getByRole('button', { name: 'Fit View', exact: true })); await capture('01-connected-image-wait-and-drag')
      assert.equal(session.releaseScenario('gated-success'), 1)
      const result = await until(async () => { const v = await view(target); return v.runs[0]?.status === 'succeeded' && v.activeText === answer ? v : undefined }, 'original target adoption')
      assert.equal((await graph()).nodes.find(n => n.id === target).data.documentText, answer)
      return { target, runId: result.runs[0].id, originalImageSha256: image.sha256, adopted: true, moved }
    })
    await check('text-output-port-to-another-text-node', async () => {
      downstream = await createFromPort(target); await select(downstream); await panel().locator('textarea').fill('CASE:success 按上游文字扩写成一句话。'); await click(panel().locator('button.media-composer__send'))
      await until(async () => { const v = await view(downstream); if (v.runs[0]?.status === 'failed') throw Error('Downstream run failed: ' + JSON.stringify(v.runs[0].error)); return session.requests.length === 2 }, 'upstream text request'); const g = await graph(), edge = g.edges.find(e => e.sourceNodeId === target); assert(edge); downstream = edge.targetNodeId
      const v = await until(async () => { const v = await view(downstream); return v.runs[0]?.status === 'succeeded' && v.activeText === answer ? v : undefined }, 'downstream direct adoption')
      assert.equal((await graph()).nodes.find(n => n.id === downstream).data.documentText, answer); return { source: target, target: downstream, runId: v.runs[0].id, adopted: true }
    })
    await check('document-button-word-excel-pdf-markdown-with-image-context', async () => {
      const results = []
      for (const [kind, file] of [['word', fixtures.docx], ['excel', fixtures.xlsx], ['pdf', fixtures.pdf], ['markdown', fixtures.md]]) {
        await page.keyboard.press('Escape'); await dismiss(); await select(target); const before = session.requests.length
        const attachmentCount = (await graph()).nodes.find(n => n.id === target).data.attachments?.length || 0
        await panel().locator('input[aria-label="上传参考文件"],input[aria-label="Upload reference files"]').setInputFiles(file.file)
        await until(async () => ((await graph()).nodes.find(n => n.id === target).data.attachments?.length || 0) === attachmentCount + 1, kind + ' latest attachment saved')
        const original = (await graph()).nodes.find(n => n.id === target).data.attachments.at(-1)
        assert.equal(original.contentHash, file.sha256); assert.equal(original.sizeBytes, file.bytes)
        await panel().locator('textarea').fill('CASE:success 请同时使用连接图片和最新上传的文档。' + kind); await click(panel().locator('button.media-composer__send'))
        await until(() => Promise.resolve(session.requests.length === before + 1), kind + ' request')
        const v = await until(async () => { const v = await view(target); return v.runs[0]?.status === 'succeeded' && v.runs.length === before ? v : undefined }, kind + ' adoption')
        const contract = (await app.evaluate(() => globalThis.__contextPortContracts)).at(-1)
        assert(contract.orderedInputParts.some(p => p.type === 'input_image' && p.sha256 === fixtures.first.sha256)); assert.equal(v.activeText, answer)
        const text = { word: 'Document code: DOCX-MAPLE-482. Quantity: 37.', excel: '## Inventory\nDocument code\tQuantity\nXLSX-WILLOW-596\t43', markdown: fs.readFileSync(fixtures.md.file, 'utf8') }[kind]
        const documentPart = original.kind === 'markdown' ? 'Attached Markdown (' + original.name + '):\n' + text : 'Attached document (' + original.name + '; ' + original.mimeType + '; original ' + original.contentIdentity + '):' + (original.pageCount ? ' all ' + original.pageCount + ' pages are provided as ordered page images; extracted text follows where available.' : '') + (text ? '\n' + text : '')
        assert(contract.orderedInputParts.some(p => p.type === 'input_text' && p.sha256 === digest(documentPart)), kind + ' full document in final request')
        if (kind === 'pdf') assert(contract.orderedInputParts.filter(p => p.type === 'input_image').length >= 1 + original.pageCount)
        assert.equal((await graph()).nodes.find(n => n.id === target).data.documentText, answer)
        results.push({ kind, runId: v.runs[0].id, contract, adopted: true })
      }
      await capture('02-documents-and-connected-image'); return { results }
    })
    await check('autosave-navigation-history-and-cold-start', async () => {
      await page.keyboard.press('Escape'); await dismiss(); const before = await graph(), posts = session.requests.length
      await click(page.getByRole('button', { name: '素材库', exact: true })); await click(page.getByRole('button', { name: '工作台', exact: true })); await node(target).waitFor()
      assert.equal(await page.locator('.view-stage[inert]').count(), 0)
      await app.close(); app = undefined; await launch(); await show(); const after = await graph()
      assert.deepEqual(after.nodes, before.nodes); assert.deepEqual(after.edges, before.edges); assert.equal(session.requests.length, posts)
      const v = await view(target); assert.equal(v.activeText, answer); assert.equal(v.runs.length, 5)
      await click(node(target).locator('button[aria-label^="版本管理"]')); await page.locator('[data-generation-versions-dialog]').waitFor(); await capture('03-cold-start-history')
      const recoveryDir = path.join(session.profile, 'video-tool/canvas-recovery-v1'); const copies = fs.existsSync(recoveryDir) ? fs.readdirSync(recoveryDir).filter(f => f.endsWith('.json')) : []
      assert.equal(copies.length, 0); return { nodes: after.nodes.length, edges: after.edges.length, history: v.runs.length, newPosts: session.requests.length - posts, automaticRecoveryCopies: copies.length }
    })
    report.status = 'Passed'
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error); if (page) { await capture('failure').catch(() => {}); fs.writeFileSync(path.join(session.output, 'failure-dom.txt'), await page.locator('body').innerText().catch(() => 'Unavailable')) } }
  finally { session.releaseScenario('gated-success'); if (app) await Promise.race([app.close(), delay(5000).then(() => app?.process().kill())]).catch(() => {}); await session.close(); report.finishedAt = new Date().toISOString(); save() }
  return { status: report.status, output: session.output, checks: report.checks.map(c => ({ id: c.id, status: c.status })), realCalls: 0, localPosts: session.requests.length, error: report.error }
}
module.exports = { run }
if (require.main === module) {
  const pw = process.env.HOODMAGIC_PLAYWRIGHT_MODULE || 'playwright'
  run(require(pw)._electron, { packaged: process.argv.includes('--packaged') }).then(r => { console.log(JSON.stringify(r)); process.exitCode = r.status === 'Passed' ? 0 : 1 }).catch(e => { console.error(e.stack || e); process.exitCode = 1 })
}
