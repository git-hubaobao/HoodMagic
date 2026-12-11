'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { createRequire } = require('node:module')
const { randomUUID } = require('node:crypto')
const { setTimeout: delay } = require('node:timers/promises')
const { createVideos, sha } = require('./canvas-timeline-p0-fixtures.cjs')
const { operationFiles, probeOutput, runRender } = require('./canvas-timeline-p1a-render.cjs')

const root = path.resolve(__dirname, '..')
const appRoot = path.join(root, 'apps/video-tool')
const appRequire = createRequire(path.join(appRoot, 'package.json'))
const templateTitle = 'Windows timeline recipe'
const sourceTitle = 'Template acceptance source'
const timelineName = 'Editable template timeline'
const graph = (page, id) => page.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), id)
const node = (page, id) => page.locator(`.react-flow__node[data-id=${JSON.stringify(id)}]`)
const outputNode = document => {
  const nodes = document.nodes.filter(node => node.type === 'edit_sequence')
  assert.equal(nodes.length, 1)
  return nodes[0]
}

async function until(read, label, timeout = 20_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const value = await read()
    if (value) return value
    await delay(100)
  }
  throw Error(`Timed out: ${label}`)
}

async function stage(page, fixtures, explicitRender) {
  // A native FileList reaches the production preload file grant and local import IPC.
  const operationId = randomUUID()
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.id = 'template-acceptance-fixtures'
    input.hidden = true
    document.body.append(input)
  })
  await page.locator('#template-acceptance-fixtures').setInputFiles(fixtures.map(fixture => fixture.file))
  const batch = await page.evaluate(async operationId => {
    const input = document.querySelector('#template-acceptance-fixtures')
    try { return await window.videoTool.importWorkbenchFiles({ operationId, target: { scope: { kind: 'local' }, folderId: null } }, [...input.files]) }
    finally { input.remove() }
  }, operationId)
  assert(batch?.id, 'local video import admitted')
  const imported = await until(async () => {
    const current = await page.evaluate(async id => (await window.videoTool.listWorkbenchImports()).find(batch => batch.id === id), batch.id)
    if (current?.state === 'running') return undefined
    assert.equal(current?.state, 'completed', JSON.stringify(current))
    return current
  }, 'local imports completed')
  assert.deepEqual(imported.items.map(item => item.state), ['succeeded', 'succeeded'])
  const catalog = await page.evaluate(() => window.videoTool.listWorkbenchLibrary({ scope: { kind: 'local' }, category: 'video', recursive: true }))
  const sources = []
  for (const fixture of fixtures) {
    const receipt = imported.items.find(item => item.name === path.basename(fixture.file))
    const item = catalog.items.find(item => item.placement.id === receipt?.placementId)
    assert(item, 'imported original is selectable in the local catalog')
    const asset = await page.evaluate(input => window.videoTool.prepareWorkbenchLibraryAsset(input), {
      entryId: item.entry.id, placementId: item.placement.id, expectedEntryRevision: item.entry.revision, expectedPlacementRevision: item.placement.revision,
    })
    sources.push({ ...fixture, asset, placementId: item.placement.id })
  }
  const item = await page.evaluate(title => window.videoTool.createWorkspaceItem({ kind: 'canvas', title }), sourceTitle)
  const itemId = item.activeWorkspaceItem?.id
  assert(itemId, JSON.stringify(item))
  const base = await graph(page, itemId)
  assert.deepEqual(base.nodes, [])
  const assets = [...sources, sources[0]].map(({ asset }, index) => ({
    id: `template-fixture-source-${index}`, type: 'video_asset', position: { x: 50, y: 40 + index * 285 },
    data: { assetId: asset.id, assetUrl: asset.assetUrl, name: index === 2 ? 'Unrelated fixture' : asset.name, namespace: 'public', status: 'Active' },
  }))
  const output = { id: 'template-fixture-timeline', type: 'edit_sequence', position: { x: 420, y: 90 }, data: {
    name: timelineName, sequence: { id: 'template-fixture-sequence', revision: 0, tracks: [{ id: 'template-fixture-picture', kind: 'video',
      clips: sources.map(({ asset, durationMs, contentHash }, i) => ({ id: `template-fixture-clip-${i}`, startMs: i * 2000, inMs: i * 2000,
        outMs: i ? 5000 : 2000, muted: false, source: { nodeId: assets[i].id, assetId: asset.id, contentHash, durationMs } })) }] },
  } }
  const edges = assets.slice(0, 2).map((asset, order) => ({ id: `template-fixture-edge-${order}`, sourceNodeId: asset.id,
    sourceHandle: 'video', targetNodeId: output.id, targetHandle: 'sequenceMedia', order }))
  const render = explicitRender ? { id: 'template-fixture-export', type: 'local_media_recipe', position: { x: 810, y: 90 },
    data: { name: 'Opening film output', recipe: { kind: 'render_sequence', width: 1280, height: 720, frameRate: { numerator: 30, denominator: 1 } } } } : undefined
  if (render) edges.push({ id: 'template-fixture-render-link', sourceNodeId: output.id, sourceHandle: 'sequence',
    targetNodeId: render.id, targetHandle: 'localMedia', order: 0 })
  const receipt = await page.evaluate(input => window.videoTool.applyCanvasCommand(input), { commandId: randomUUID(), workflowId: base.id,
    expectedGraphRevision: base.revision, operations: [{ type: 'add_nodes', nodes: [...assets, output, ...(render ? [render] : [])] }, { type: 'connect_edges', edges }] })
  assert(receipt.ok, JSON.stringify(receipt))
  const staged = await graph(page, itemId)
  assert.equal(staged.nodes.length, render ? 5 : 4)
  await page.evaluate(id => window.videoTool.setActiveWorkspaceItem(id), itemId)
  await page.reload()
  return { itemId, sources, original: staged }
}

function nativeInstance(document, hashes, durationMs) {
  const render = document.nodes.find(node => node.type === 'local_media_recipe')
  assert.equal(document.nodes.length, render ? 4 : 3)
  assert.equal(document.edges.length, render ? 3 : 2)
  const output = outputNode(document)
  const renderLink = document.edges.find(edge => edge.targetHandle === 'localMedia')
  if (render) {
    assert.equal(render.data.recipe.kind, 'render_sequence')
    assert.deepEqual([renderLink?.sourceNodeId, renderLink?.sourceHandle, renderLink?.targetNodeId], [output.id, 'sequence', render.id])
  }
  const { sequence } = output.data
  assert.equal(output.data.name, timelineName)
  assert.equal(sequence.tracks.length, 1)
  const [track] = sequence.tracks
  assert.equal(track.kind, 'video')
  assert.equal(track.clips.length, 2)
  const clips = [...track.clips].sort((a, b) => a.startMs - b.startMs)
  const edges = document.edges.filter(edge => edge.targetHandle === 'sequenceMedia').sort((a, b) => a.order - b.order)
  for (const [i, clip] of clips.entries()) {
    assert.deepEqual([clip.startMs, clip.inMs, clip.outMs, clip.muted], [2000 * i, 2000 * i, i ? durationMs : 2000, false])
    assert.equal(clip.source.contentHash, hashes[i])
    assert.equal(clip.source.durationMs, 6000)
    const asset = document.nodes.find(node => node.id === clip.source.nodeId)
    assert.equal(asset?.type, 'video_asset')
    assert.equal(asset.data.assetId, clip.source.assetId)
    assert.deepEqual([edges[i].sourceNodeId, edges[i].sourceHandle, edges[i].targetNodeId, edges[i].targetHandle, edges[i].order],
      [asset.id, 'video', output.id, 'sequenceMedia', i])
  }
  return { workflowId: document.id, outputId: output.id, sequenceId: sequence.id, trackId: track.id, graphRevision: document.revision,
    durationMs, clips, edges, ...(render ? { renderNodeId: render.id, renderLinkId: renderLink.id } : {}), nativeIds: [document.id, ...document.nodes.map(node => node.id), sequence.id, track.id, ...clips.map(clip => clip.id), ...edges.map(edge => edge.id)] }
}

async function run(electron, { appDirectory = appRoot, render = false, instanceFilm = false, explicitRender = false } = {}) {
  assert.equal(process.platform, 'win32')
  const parent = path.join(root, 'tmp/canvas-template-acceptance')
  await fs.mkdir(parent, { recursive: true })
  const temporary = await fs.mkdtemp(path.join(parent, 'run-'))
  const profile = path.join(temporary, 'profile')
  const output = path.join(root, 'output/canvas-template-acceptance', path.basename(temporary))
  await fs.mkdir(profile)
  await fs.mkdir(output, { recursive: true })
  const transportLog = path.join(output, 'provider-transport.ndjson')
  const fixturePath = path.join(temporary, 'deny-provider-transport.json')
  await fs.writeFile(fixturePath, JSON.stringify({ routes: [], captureNativeRequests: true, logPath: transportLog }))
  const report = { status: 'Running', explicitRender, app: 'Windows Electron developer build', model: 'No model used',
    templates: 'Running', templateRender: render ? 'Pending' : 'Unrun', instanceFilm: instanceFilm ? 'Pending' : 'Unrun',
    realModel: { status: 'Blocked', reason: 'No real model authorization' }, profile, output, startedAt: new Date().toISOString(),
    launches: [], checks: [], network: [], captures: [] }
  const save = () => fs.writeFile(path.join(output, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  const check = async (id, task) => {
    const record = { id, status: 'Running' }
    report.checks.push(record)
    await save()
    try { record.evidence = await task(); record.status = 'Passed'; return record.evidence }
    catch (error) { record.status = 'Failed'; record.error = String(error.stack ?? error); throw error }
    finally { await save() }
  }
  let app, page, win
  const launch = async () => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:ELECTRON_|HOODMAGIC_|OPENCODE_|NODE_OPTIONS$|(?:HTTP|HTTPS|ALL)_PROXY$)/iu.test(key)))
    env.HOODMAGIC_PROVIDER_CHAIN_FIXTURE = fixturePath
    app = await electron.launch({ executablePath: appRequire('electron'), cwd: root, env, timeout: 45_000,
      args: [appDirectory, `--user-data-dir=${profile}`, '--provider-chain-test', '--use-angle=d3d11-warp', '--no-proxy-server'] })
    const info = await app.evaluate(({ app, session, screen }) => {
      const events = []
      globalThis.__templateAcceptanceNetwork = events
      session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
        events.push({ source: 'Chromium', origin: new URL(details.url).origin, method: details.method })
        callback({ cancel: true })
      })
      process.getBuiltinModule('diagnostics_channel').channel('undici:request:create').subscribe(({ request }) => {
        events.push({ source: 'Main', origin: String(request.origin), method: request.method })
      })
      return { pid: process.pid, profile: app.getPath('userData'), appPath: app.getAppPath(), isPackaged: app.isPackaged,
        electron: process.versions.electron, workArea: screen.getPrimaryDisplay().workAreaSize }
    })
    report.launches.push(info)
    assert.equal(path.resolve(info.profile).toLowerCase(), profile.toLowerCase())
    assert.equal(path.resolve(info.appPath).toLowerCase(), appDirectory.toLowerCase())
    assert.equal(info.isPackaged, false)
    page = await until(async () => {
      const recovery = app.windows().find(window => window.url().startsWith('data:text/html') && window.url().includes('data-recovery-action'))
      if (recovery) throw Error(`Electron startup recovery: ${await recovery.locator('body').innerText()}`)
      return app.windows().find(window => /\/renderer\/index\.html/u.test(window.url()))
    }, 'production renderer', 45_000)
    page.setDefaultTimeout(12_000)
    await page.locator('.app-settings-button').waitFor()
    win = await app.browserWindow(page)
    await win.evaluate((window, area) => { window.setSize(Math.min(1440, area.width), Math.min(960, area.height)); window.show(); window.focus() }, info.workArea)
  }
  const close = async () => {
    if (!app) return
    const current = app
    try { report.network.push(...await current.evaluate(() => globalThis.__templateAcceptanceNetwork)) }
    finally {
      const child = current.process()
      await current.close()
      await until(() => child.exitCode !== null || child.signalCode !== null, 'Electron process exit')
      app = undefined
      assert.equal(child.exitCode, 0)
    }
  }
  const capture = async name => {
    const file = path.join(output, `${name}.png`)
    await page.screenshot({ path: file, timeout: 5000 })
    report.captures.push(file)
  }
  const fit = () => page.getByRole('button', { name: /^(Fit View|适应视图)$/iu }).click()
  const openCanvas = async title => {
    await page.locator('.workspace-item-select').filter({ hasText: title }).click()
    await page.locator('.react-flow').waitFor()
  }
  const list = () => page.evaluate(() => window.videoTool.queryWorkbenchTemplates({ kind: 'canvas', recursive: true }))
  const version = (id, value) => page.evaluate(({ id, value }) => window.videoTool.getWorkbenchTemplate(id, value), { id, value })
  const openTemplates = async () => {
    const category = page.locator('.templates-tabs').getByRole('button', { name: /^(画板|Canvases)$/u })
    if (!await category.isVisible()) await page.getByRole('button', { name: /^(模板库|Templates)$/u }).click()
    if (await category.getAttribute('aria-pressed') !== 'true') await category.click()
  }
  const choose = async (trigger, value) => {
    await trigger.click()
    const listbox = page.locator(`[id=${JSON.stringify(await trigger.getAttribute('aria-controls'))}]`).getByRole('listbox')
    await listbox.locator(`[role=option][data-value=${JSON.stringify(String(value))}]`).click()
    await until(async () => await trigger.isVisible() && await trigger.getAttribute('data-value') === String(value), `menu value ${value}`)
    // The shared menu stays open on selection unless the preview was reloaded.
    if (await trigger.getAttribute('aria-expanded') === 'true') await trigger.click()
  }
  const showVersion = async value => {
    await openTemplates()
    const card = page.locator('.template-card-content').filter({ hasText: templateTitle })
    await card.click()
    const picker = page.getByRole('button', { name: /^(版本|Version)$/u })
    await picker.waitFor()
    if (await picker.getAttribute('data-value') !== String(value)) await choose(picker, value)
    await until(async () => await picker.isVisible() && await picker.getAttribute('data-value') === String(value), `template v${value} preview`)
    return { picker, card }
  }
  const saveSelection = async (staged, number, targetId) => {
    const output = outputNode(staged)
    const source = staged.nodes.find(node => node.id === output.data.sequence.tracks[0].clips[0].source.nodeId)
    await fit()
    const render = explicitRender && staged.nodes.find(node => node.type === 'local_media_recipe')
    if (render) await node(page, render.id).click({ position: { x: 85, y: 17 } })
    else {
      await node(page, source.id).locator('[data-canvas-node-interaction-region=content]').click()
      await node(page, output.id).click({ position: { x: 85, y: 17 }, modifiers: ['Control'] })
    }
    const expectedSelection = render ? [render.id] : [source.id, output.id].sort()
    await until(async () => (await page.locator('.react-flow__node.selected').evaluateAll(nodes => nodes.map(node => node.dataset.id).sort())).join() === expectedSelection.join(), 'real Canvas selection')
    await page.getByRole('button', { name: /^(保存模板|Save template)$/u }).click()
    const dialog = page.getByRole('dialog', { name: /^(保存模板|Save template)$/u })
    const recipe = dialog.getByRole('checkbox', { name: /仅保存所选时间轴|Save selected timeline/u })
    await recipe.waitFor()
    assert(await recipe.isChecked())
    if (number === 1) await dialog.getByRole('textbox', { name: /^(名称|Name)$/u }).fill(templateTitle)
    else await choose(dialog.getByRole('button', { name: /保存为已有模板的新版本|Save a new version of an existing template/u }), targetId)
    await dialog.getByRole('button', { name: /^(保存|Save)$/u }).click()
    await dialog.waitFor({ state: 'hidden' })
    const { items } = await list()
    assert.equal(items.length, 1)
    const [saved] = items
    assert.equal(saved.title, templateTitle)
    assert.equal(saved.version, number)
    const detail = await version(saved.id, number)
    assert.deepEqual([detail.canvas.version, detail.canvas.nodeCount, detail.canvas.edgeCount, detail.canvas.outputCount,
      detail.canvas.originalBytes, detail.canvas.includesExamples], [number, explicitRender ? 4 : 3, explicitRender ? 3 : 2, 0, 0, false])
    assert.equal(detail.canvas.requiredSlots.length, 2)
    assert(detail.canvas.requiredSlots.every(slot => slot.required && slot.mediaKind === 'video' && slot.reason === 'bind_sequence_video'))
    return detail
  }
  const bind = async (value, sources) => {
    await showVersion(value)
    const pickers = page.locator('.template-sequence-slots').getByRole('button', { name: /^(视频|Video) [12]$/u })
    const button = page.getByRole('button', { name: /^(绑定并新建画板|Bind and create Canvas)$/u })
    await button.waitFor()
    assert.equal(await pickers.count(), 2)
    assert(await button.isDisabled(), 'required slots initially block creation')
    for (const [i, source] of sources.entries()) {
      await choose(pickers.nth(i), source.placementId)
      if (i === 0) assert(await button.isDisabled(), 'partial bindings block creation')
    }
    await button.click()
    const panel = page.locator('[data-project-import]')
    await panel.waitFor()
    return panel.getAttribute('data-project-import')
  }
  const publish = async (operationId, title, sources, duration) => {
    const panel = page.locator(`[data-project-import=${JSON.stringify(operationId)}]`)
    await panel.getByRole('textbox', { name: /^(新画板名称|New Canvas name)$/u }).fill(title)
    await panel.getByRole('button', { name: /^(打开|Open)$/u }).click()
    const inspection = await until(async () => {
      const result = await page.evaluate(id => window.videoTool.getCanvasProjectImport(id), operationId)
      return result?.published ? result : undefined
    }, 'durable published transfer receipt')
    const { workspaceItemId: itemId, workflowId } = inspection.published
    const result = nativeInstance(await graph(page, itemId), sources.map(source => source.contentHash), duration)
    assert.equal(result.workflowId, workflowId)
    await node(page, result.outputId).waitFor()
    return { operationId, title, itemId, inspection, result }
  }
  const patch = async (itemId, outMs) => {
    const current = await graph(page, itemId)
    const output = outputNode(current)
    const { sequence } = output.data
    const receipt = await page.evaluate(input => window.videoTool.applyCanvasCommand(input), { commandId: randomUUID(), workflowId: current.id,
      expectedGraphRevision: current.revision, operations: [{ type: 'sequence_patch', nodeId: output.id, expectedSequenceRevision: sequence.revision,
        edits: [{ clipId: sequence.tracks[0].clips[1].id, outMs }] }] })
    assert(receipt.ok, JSON.stringify(receipt))
    return graph(page, itemId)
  }

  try {
    const media = await createVideos(temporary, appRequire)
    report.ffmpeg = media.version
    await launch()
    const setup = await check('stage-native-local-fixtures', () => stage(page, media.fixtures, explicitRender))
    const [a, b] = setup.sources
    const v1 = await check('canvas-selection-saves-two-slot-v1', () => saveSelection(setup.original, 1))
    const first = await check('bind-b-a-create-independent-v1-in-ui', async () => {
      const instance = await publish(await bind(1, [b, a]), 'Recipe v1 first instance', [b, a], 5000)
      await capture('01-v1-instance')
      return instance
    })
    const v2 = await check('publish-v2-to-same-template', async () => {
      const changed = await patch(setup.itemId, 4500)
      await openCanvas(sourceTitle)
      const saved = await saveSelection(changed, 2, v1.template.id)
      assert.equal(saved.template.id, v1.template.id)
      assert.deepEqual(await version(v1.template.id, 1).then(detail => detail.canvas), v1.canvas)
      assert.deepEqual((await graph(page, first.itemId)).nodes.find(node => node.id === first.result.outputId).data.sequence.tracks[0].clips, first.result.clips)
      return saved
    })
    await check('preview-v2-edit-and-slot-changes-and-return-to-v1', async () => {
      const { picker } = await showVersion(2)
      const diff = page.getByRole('region', { name: /^v1 \u2192 v2/u })
      await diff.waitFor()
      const rows = await diff.getByRole('listitem').allTextContents()
      assert.equal(rows.length, 2, 'shows only the changed shot and slot')
      assert.match(rows[0], /(?:\u7b2c 2 \u955c|Shot 2).*2\.0 s\s*[\u2013-]\s*5\.0 s.*2\.0 s\s*[\u2013-]\s*4\.5 s/su)
      assert.match(rows[1], /(?:\u89c6\u9891\u69fd\u4f4d 2|Video slot 2).*Video 2.*5\.0 s.*Video 2.*4\.5 s/su)
      assert.match(await diff.locator('p').textContent(), /5\.0 s \u2192 4\.5 s/u)
      await diff.scrollIntoViewIfNeeded()
      await capture('05-v2-version-changes')
      await choose(picker, 1)
      await until(async () => await picker.isVisible() && await picker.getAttribute('data-value') === '1', 'template v1 preview after comparing v2')
      assert.equal(await diff.count(), 0, 'v1 has no previous version')
      await page.keyboard.press('Escape')
      return { beforeVersion: 1, afterVersion: 2, beforeDurationMs: 5000, afterDurationMs: 4500, rows }
    })
    const pending = await check('switch-to-frozen-v1-and-stage-replacement-bindings', async () => {
      const operationId = await bind(1, [a, b])
      const operation = await page.evaluate(id => window.videoTool.getCanvasProjectImport(id), operationId)
      assert.equal(operation.state, 'inspected')
      assert(!operation.published)
      await capture('02-inspected-before-shutdown')
      await close()
      return operationId
    })
    const second = await check('resume-inspected-v1-after-process-restart', async () => {
      await launch()
      assert.notEqual(report.launches[0].pid, report.launches[1].pid)
      await openTemplates()
      await page.getByRole('button', { name: /传输记录|传输历史|Transfer history/u }).click()
      await page.locator(`[data-template-operation=${JSON.stringify(pending)}]`).getByRole('button', { name: /查看[／/]继续|View \/ continue/u }).click()
      const original = await page.evaluate(id => window.videoTool.getCanvasProjectImport(id), pending)
      assert.equal(original.state, 'inspected')
      return publish(pending, 'Recipe v1 replacement instance', [a, b], 5000)
    })
    const third = await check('create-v2-and-verify-instance-isolation', async () => {
      const instance = await publish(await bind(2, [b, b]), 'Recipe v2 instance', [b, b], 4500)
      const documents = [first, second, instance]
      assert.equal(new Set(documents.map(entry => entry.itemId)).size, 3)
      const ids = documents.flatMap(entry => entry.result.nativeIds)
      assert.equal(new Set(ids).size, ids.length, 'every instance owns its graph, nodes, sequence, track, clips and edges')
      const changed = await patch(first.itemId, 4800)
      nativeInstance(changed, [b.contentHash, a.contentHash], 4800)
      assert.deepEqual(nativeInstance(await graph(page, second.itemId), [a.contentHash, b.contentHash], 5000), second.result)
      assert.deepEqual(nativeInstance(await graph(page, instance.itemId), [b.contentHash, b.contentHash], 4500), instance.result)
      assert.deepEqual((await version(v1.template.id, 1)).canvas, v1.canvas)
      assert.deepEqual((await version(v2.template.id, 2)).canvas, v2.canvas)
      return instance
    })
    await check('cold-open-native-instances-and-templates', async () => {
      const instances = [first, second, third]
      const before = []
      for (const instance of instances) before.push(await graph(page, instance.itemId))
      await close()
      await launch()
      assert.equal(new Set(report.launches.map(info => info.pid)).size, 3)
      for (const [i, instance] of instances.entries()) {
        await openCanvas(instance.title)
        await fit()
        await node(page, instance.result.outputId).getByRole('button', { name: /^(Open timeline:|打开时间轴：)/u }).click()
        const editor = page.locator('.canvas-sequence-editor')
        await editor.getByRole('heading', { name: timelineName, exact: true }).waitFor()
        const trim = editor.locator('[data-selected=true] [role=slider][data-trim=out]')
        assert.equal(await trim.getAttribute('aria-valuenow'), String(i === 0 ? 4800 : instance.result.durationMs))
        await editor.getByRole('button', { name: /^(关闭时间轴|Close timeline)$/u }).click()
        assert.deepEqual(await graph(page, instance.itemId), before[i])
        const receipt = await page.evaluate(id => window.videoTool.getCanvasProjectImport(id), instance.operationId)
        assert.deepEqual(receipt.published, instance.inspection.published)
        for (const clip of instance.result.clips) {
          const asset = await page.evaluate(id => window.videoTool.getAsset(id), clip.source.assetId)
          assert.equal(asset?.assetType, 'Video')
          assert.equal(asset.originalAvailability, 'available')
          assert.equal(asset.id, clip.source.assetId)
          assert.match(asset.id, /^[\w-]+$/u)
          assert.match(instance.itemId, /^[\w-]+$/u)
          const original = path.join(profile, 'video-tool/local-assets/project-imports', instance.itemId, `${asset.id}.mp4`)
          assert.equal(await sha(original), clip.source.contentHash)
        }
      }
      const state = await page.evaluate(() => window.videoTool.getSessionState())
      for (const instance of instances) assert.equal(state.workspaceItems.filter(item => item.title === instance.title).length, 1)
      assert.deepEqual((await list()).items.map(({ id, version }) => ({ id, version })), [{ id: v1.template.id, version: 2 }])
      return { itemIds: instances.map(instance => instance.itemId), graphRevisions: before.map(document => document.revision) }
    })
    await check('minimum-window-template-keyboard-preview', async () => {
      const bounds = await win.evaluate(window => { const [width, height] = window.getMinimumSize(); window.setSize(width, height); return [width, height] })
      const { picker, card } = await showVersion(2)
      await picker.focus()
      await page.keyboard.press('End') // Template versions are ordered newest first.
      const older = page.locator('[role=option][data-value="1"]')
      await until(async () => await older.isVisible() && await older.evaluate(element => element === document.activeElement), 'keyboard focuses v1')
      await page.keyboard.press('Enter')
      await until(async () => await picker.isVisible() && await picker.getAttribute('data-value') === '1', 'keyboard version navigation')
      await capture('03-minimum-window-v1')
      await page.keyboard.press('Escape')
      await picker.waitFor({ state: 'hidden' })
      await until(() => card.evaluate(element => element === document.activeElement), 'preview restores focus to card')
      return { windowSize: bounds, versionSelectedByKeyboard: 1, focusRestored: true }
    })
    await check('template-preview-in-both-themes', async () => {
      const backgrounds = {}
      for (const theme of ['dark', 'light']) {
        await page.locator('.app-settings-button').click()
        const settings = page.locator('.settings-modal')
        const themeMenu = settings.getByRole('button', { name: /选择界面主题|Select (?:interface )?theme/iu })
        await themeMenu.waitFor()
        if (await themeMenu.getAttribute('data-value') !== theme) await choose(themeMenu, theme)
        await until(() => page.evaluate(theme => document.documentElement.dataset.theme === theme, theme), `applied ${theme} theme`)
        await settings.getByRole('button', { name: /^(关闭|Close)$/u }).click()
        await settings.waitFor({ state: 'hidden' })
        const { picker } = await showVersion(2)
        const dialog = page.locator('.template-preview-dialog')
        const bounds = await dialog.boundingBox()
        const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
        assert(bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= viewport.width + 1 &&
          bounds.y + bounds.height <= viewport.height + 1, 'template dialog fits the Windows viewport')
        backgrounds[theme] = await dialog.evaluate(element => getComputedStyle(element).backgroundColor)
        await capture(`04-template-${theme}`)
        await page.keyboard.press('Escape')
        await picker.waitFor({ state: 'hidden' })
      }
      assert.notEqual(backgrounds.dark, backgrounds.light)
      return { backgrounds }
    })
    await check('no-dispatch-upload-or-provider-request', async () => {
      const tasks = await page.evaluate(async ids => ({ videos: await window.videoTool.listVideoTasks(), images: await window.videoTool.listImageTasks(),
        runs: await Promise.all(ids.map(id => window.videoTool.listWorkflowRuns(id))) }), [setup.original.id, first.result.workflowId, second.result.workflowId, third.result.workflowId])
      assert.deepEqual(tasks, { videos: [], images: [], runs: [[], [], [], []] })
      assert.deepEqual(await operationFiles(profile), [])
      for (const fixture of media.fixtures) assert.equal(await sha(fixture.file), fixture.contentHash)
      await close()
      assert.deepEqual(report.network, [])
      const transport = await fs.readFile(transportLog, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error })
      assert.equal(transport.trim(), '')
      return { localMediaDispatches: 0, externalRequests: 0, paidCalls: 0, remoteUploads: 0, tasks }
    })
    report.templates = 'Passed'
    await save()
    if (render) {
      report.templateRender = 'Running'
      await launch()
      const renderInstance = async (instance, sources, colours, durationMs, priorOperations) => {
        const before = await graph(page, instance.itemId)
        nativeInstance(before, sources.map(source => source.contentHash), durationMs)
        const output = outputNode(before)
        await openCanvas(instance.title)
        await fit()
        await node(page, output.id).getByRole('button', { name: /^(Open timeline:|打开时间轴：)/u }).click()
        const result = await runRender({ page, profile, workflowId: before.id, ffmpeg: media.executable, until,
          priorOperations, colours, frequencies: sources.map(source => source.audio.frequency), timeline: {
            durationMs, identities: { nodeId: output.id, sequenceId: output.data.sequence.id }, sequenceRevision: output.data.sequence.revision,
          } })
        assert.deepEqual(await graph(page, instance.itemId), before, 'render preserves the native instance')
        await capture(`05-rendered-${durationMs}ms`)
        await page.locator('.canvas-sequence-editor').getByRole('button', { name: /^(关闭时间轴|Close timeline)$/u }).click()
        return result
      }
      const firstRender = await check('render-first-v1-instance-blue-then-red', () => renderInstance(first, [b, a], ['blue', 'red'], 4800, []))
      const firstOperations = await operationFiles(profile)
      const secondRender = await check('render-rebound-v1-instance-red-then-blue', () => renderInstance(second, [a, b], ['red', 'blue'], 5000, firstOperations))
      await check('independent-render-receipts-survive-cold-reopen', async () => {
        const renders = [firstRender, secondRender]
        const work = await operationFiles(profile)
        assert.equal(work.length, 2)
        for (const field of ['workflowId', 'nodeId', 'operationId']) assert.notEqual(firstRender.receipt[field], secondRender.receipt[field])
        assert.notEqual(firstRender.content.id, secondRender.content.id)
        assert.notEqual(firstRender.ownerId, secondRender.ownerId)
        await close()
        await launch()
        assert.equal(new Set(report.launches.map(info => info.pid)).size, report.launches.length)
        for (const [i, instance] of [first, second].entries()) {
          const { receipt, original, content } = renders[i]
          const identity = { workflowId: instance.result.workflowId, operationId: receipt.operationId }
          const actual = await page.evaluate(input => window.videoTool.getCanvasLocalMedia(input), identity)
          assert.deepEqual(actual, receipt)
          const wrongIdentity = { ...identity, operationId: renders[1 - i].receipt.operationId }
          assert.equal(await page.evaluate(input => window.videoTool.getCanvasLocalMedia(input), wrongIdentity), undefined)
          assert.equal(await sha(original), content.content_hash)
          await openCanvas(instance.title)
          await fit()
          await node(page, receipt.nodeId).getByRole('button', { name: /^(Open timeline:|打开时间轴：)/u }).click()
          const editor = page.locator('.canvas-sequence-editor')
          const preview = editor.locator('.canvas-sequence-render video')
          await preview.waitFor()
          assert.equal(await preview.getAttribute('src'), receipt.artifacts[0].previewUrl)
          await editor.getByRole('button', { name: /^(关闭时间轴|Close timeline)$/u }).click()
        }
        assert.deepEqual(await operationFiles(profile), work, 'lookup and cold UI preview do not redispatch')
        const tasks = await page.evaluate(async () => ({ videos: await window.videoTool.listVideoTasks(), images: await window.videoTool.listImageTasks() }))
        assert.deepEqual(tasks, { videos: [], images: [] })
        await close()
        assert.deepEqual(report.network, [])
        const transport = await fs.readFile(transportLog, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error })
        assert.equal(transport.trim(), '')
        return { receipts: renders.map(result => result.receipt), localOperations: work.length, externalRequests: 0 }
      })
      report.templateRender = 'Passed'
    }
    if (instanceFilm) {
      report.instanceFilm = 'Running'
      await launch()
      const filmButton = () => page.getByRole('button', { name: /^(模板成片|Template film)$/u })
      const openFilm = async instance => {
        await openCanvas(instance.title)
        await filmButton().click()
        const dialog = page.getByRole('dialog', { name: /^(模板成片|Template film)$/u })
        await dialog.waitFor()
        return dialog
      }
      const view = instance => page.evaluate(workspaceItemId => window.videoTool.getWorkflowInstance({ workspaceItemId }), instance.itemId)
      const finished = []
      const previousOperations = await operationFiles(profile)
      await check('named-local-film-freezes-instance-version-and-renders', async () => {
        await openCanvas(sourceTitle)
        assert.equal(await view({ itemId: setup.itemId }), undefined)
        assert.equal(await filmButton().count(), 0)
        for (const [instance, detail, name, colours, frequencies, durationMs] of [
          [first, v1, 'First cut · Blue and red', ['blue', 'red'], [880, 440], 4800],
          [third, v2, 'Second cut · Blue and blue', ['blue', 'blue'], [880, 880], 4500],
        ]) {
          const before = await graph(page, instance.itemId)
          const output = outputNode(before)
          const dialog = await openFilm(instance)
          const field = dialog.getByRole('textbox', { name: /^(成片名称|Film name)$/u })
          await field.fill(name)
          await dialog.getByRole('button', { name: /^(渲染成片|Render film)$/u }).click()
          const run = await until(async () => {
            const run = (await view(instance))?.latestRun
            if (!run || run.state === 'running') return undefined
            assert.equal(run.state, 'succeeded', JSON.stringify(run))
            return run
          }, 'named Main render', 60_000)
          assert.deepEqual(run.instance, { workspaceItemId: instance.itemId, workflowId: before.id, instanceId: instance.operationId,
            templateId: detail.template.id, templateVersion: detail.canvas.version, outputNodeId: output.id, sequenceId: output.data.sequence.id,
            ...(explicitRender ? { renderNodeId: instance.result.renderNodeId } : {}) })
          assert.equal(run.name, name)
          assert.equal(run.render.expectedGraphRevision, before.revision)
          assert.deepEqual(run.render.action, { kind: 'render_sequence', expectedSequenceRevision: output.data.sequence.revision,
            width: 1280, height: 720, frameRate: { numerator: 30, denominator: 1 } })
          assert.equal(run.receipt.operationId, run.render.operationId)
          assert.equal(run.receipt.durationMs, durationMs)
          assert.deepEqual(await graph(page, instance.itemId), before)
          const artifact = run.receipt.artifacts.find(artifact => artifact.role === 'video')
          assert.match(artifact.contentId, /^[0-9a-f]{64}\.mp4$/u)
          const original = path.join(profile, 'video-tool/workbench/blobs', artifact.contentId)
          const decoded = await probeOutput(media.executable, original, { durationMs, colours, frequencies })
          assert.equal(await sha(original), artifact.contentId.slice(0, -4))
          await dialog.getByText(name, { exact: true }).waitFor()
          await dialog.locator('video').waitFor()
          assert.equal(await dialog.locator('video').getAttribute('src'), artifact.previewUrl)
          await dialog.getByRole('button', { name: /^(关闭|Close)$/u }).click()
          finished.push({ itemId: instance.itemId, title: instance.title, run, original, decoded })
        }
        assert.notEqual(finished[0].run.operationId, finished[1].run.operationId)
        assert.notEqual(finished[0].run.render.operationId, finished[1].run.render.operationId)
        assert.equal((await operationFiles(profile)).length, previousOperations.length + 2)
        return finished
      })
      await check('named-films-read-original-receipts-and-export-after-cold-reopen', async () => {
        const work = await operationFiles(profile)
        await close()
        await launch()
        for (const instance of finished) {
          const { run } = instance
          const dialog = await openFilm(instance)
          await dialog.getByText(run.name, { exact: true }).waitFor()
          assert.deepEqual((await view(instance)).latestRun, run)
          assert.equal(await dialog.locator('video').getAttribute('src'), run.receipt.artifacts.find(artifact => artifact.role === 'video').previewUrl)
          const exportPath = path.join(output, `${run.name}.mp4`)
          // Stub only the OS picker destination. The real Renderer, IPC and Main copy the managed original.
          await app.evaluate(({ dialog }, file) => {
            const original = dialog.showSaveDialog
            dialog.showSaveDialog = async options => {
              dialog.showSaveDialog = original
              globalThis.__templateFilmPicker = options.defaultPath
              return { canceled: false, filePath: file }
            }
          }, exportPath)
          await dialog.getByRole('button', { name: /^(导出原件|Export original)$/u }).click()
          await until(() => fs.stat(exportPath).then(stat => stat.size > 0, () => false), 'Main exports original bytes')
          assert.equal(await app.evaluate(() => globalThis.__templateFilmPicker), `${run.name}.mp4`)
          assert.equal(await sha(exportPath), await sha(instance.original))
          await capture(`06-named-film-v${run.instance.templateVersion}`)
          await dialog.getByRole('button', { name: /^(关闭|Close)$/u }).click()
        }
        assert.deepEqual(await operationFiles(profile), work)
        await close()
        assert.deepEqual(report.network, [])
        const transport = await fs.readFile(transportLog, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error })
        assert.equal(transport.trim(), '')
        return { operationIds: finished.map(instance => instance.run.operationId), localOperations: work.length, externalRequests: 0,
          exportPicker: 'Test supplies destination only. Original copy uses production Main.' }
      })
      report.instanceFilm = 'Passed'
    }
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'
    if (report.templates === 'Running') report.templates = 'Failed'
    if (report.templateRender === 'Running') report.templateRender = 'Failed'
    if (report.instanceFilm === 'Running') report.instanceFilm = 'Failed'
    report.error = String(error.stack ?? error)
    if (page && !page.isClosed()) {
      await capture('failure').catch(() => {})
      report.visibleText = await page.locator('body').innerText({ timeout: 2000 }).catch(() => undefined)
      report.selectedNodes = await page.locator('.react-flow__node.selected').evaluateAll(nodes => nodes.map(node => node.dataset.id)).catch(() => undefined)
    }
  } finally {
    try { await close() } catch (error) { report.status = 'Failed'; report.closeError = String(error.stack ?? error) }
    report.finishedAt = new Date().toISOString()
    await save()
  }
  return report
}

if (require.main === module) {
  const flag = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
  const modulePath = flag('playwright-module')
  const appDirectory = path.resolve(flag('app-dir') ?? appRoot)
  const { _electron } = modulePath ? require(path.resolve(modulePath)) : require('playwright')
  run(_electron, { appDirectory, render: process.argv.includes('--render'), instanceFilm: process.argv.includes('--instance-film'), explicitRender: process.argv.includes('--explicit-render-recipe') }).then(report => {
    console.log(JSON.stringify({ status: report.status, templates: report.templates, templateRender: report.templateRender, instanceFilm: report.instanceFilm, output: report.output,
      checks: report.checks.map(({ id, status }) => ({ id, status })), error: report.error ?? report.closeError }))
    process.exitCode = report.status === 'Passed' ? 0 : 1
  }).catch(error => { console.error(error); process.exitCode = 1 })
}

module.exports = { run }
