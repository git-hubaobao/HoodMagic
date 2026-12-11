'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { run, ffmpeg, managed, opKey, until } = require('./canvas-av-workflow-app-acceptance.cjs')
const { timelineActions, verifyFilm, contentFor, findClip, range } = require('./canvas-av-output-insert-app-acceptance.cjs')
const { operationFiles } = require('./canvas-timeline-p1a-render.cjs')
const { sha } = require('./canvas-timeline-p0-fixtures.cjs')
const b = (where, name) => where.getByRole('button', { name })
const prompt = 'AV_TEMPLATE_ACCEPTANCE: Bind the supplied local 880 Hz video to the named template slot, run preflight, publish the editable instance, explicitly run the named film, and read the same operation until it is ready. Do not call remote media services.'
const templateTitle = 'Recomputed five second local film'
const filmTool = 'canvas_run_local_media_recipe'
const getGraph = (h, id) => h.graphOf({ itemId: id })
const inventory = profile => operationFiles(profile)
const sequence = graph => graph.nodes.find(node => node.type === 'edit_sequence').data.sequence
const receiptLog = async (h, graph, name) => {
  const key = require('node:crypto').createHash('sha256').update(graph.id).digest('hex')
  const file = path.join(h.profile, 'video-tool', 'workflow-instance-runs', `av-${key}.json`)
  const log = await fs.readFile(file, 'utf8').then(JSON.parse).catch(error => { if (error.code !== 'ENOENT') throw error })
  return log?.entries.find(entry => entry.name === name)
}

function* agentFlow(state) {
  const { template, assetReference, inputHash, getGraph, inventory } = state
  const loaded = yield ['native_load_modules', { modules: ['assets', 'canvas'], toolNames: ['template_apply', 'project_publish_canvas', 'canvas_read', 'library_prepare_asset', filmTool, `${filmTool}_read`] }]
  assert((loaded.result ?? loaded).tools.some(tool => tool.name === 'template_apply'), JSON.stringify(loaded))
  const before = yield { wait: inventory }
  const asset = yield ['library_prepare_asset', { entryId: assetReference.entry.id, placementId: assetReference.placement.id,
    expectedEntryRevision: assetReference.entry.revision, expectedPlacementRevision: assetReference.placement.revision }]
  assert.equal(asset.result.contentHash, inputHash)
  const staged = yield ['template_apply', { templateId: template.id, version: 1, title: 'Instance B Agent', slotBindings: [{ slotId: 'main-video', assetId: asset.result.id }] }]
  assert(staged.result.operationId, JSON.stringify(staged))
  assert.deepEqual(yield { wait: inventory }, before)
  const published = yield ['project_publish_canvas', { preparedOperationId: staged.result.operationId }]
  const id = published.result.workspaceItemId
  assert(id, JSON.stringify(published))
  const graph = yield { wait: () => getGraph(id) }
  yield ['canvas_read', { workflowId: graph.id }]
  const output = graph.nodes.find(node => node.type === 'local_media_recipe' && node.data.recipe.kind === 'render_sequence')
  const target = { workflowId: graph.id, nodeId: output.id, expectedGraphRevision: graph.revision }
  assert.deepEqual(yield { wait: inventory }, before)
  let reply = yield [filmTool, { ...target, name: 'Instance B named 880' }]
  const operationId = reply.result.operationId
  assert(operationId, JSON.stringify(reply))
  for (let i = 0; i < 60 && reply.result.state !== 'succeeded'; i++) {
    if (reply.result.errorCode === 'workflow_av_resume_required') reply = yield [filmTool, { ...target, resumeOperationId: operationId }]
    else {
      assert.equal(reply.result.state, 'running', JSON.stringify(reply))
      yield { wait: () => new Promise(resolve => setTimeout(resolve, 400)) }
      reply = yield [`${filmTool}_read`, { workflowId: graph.id, operationId }]
    }
  }
  reply = yield [`${filmTool}_read`, { workflowId: graph.id, operationId }]
  assert.equal(reply.result.state, 'succeeded', JSON.stringify(reply))
  state.result = { id, staged: staged.result, published: published.result, receipt: reply.result }
}

async function createModel(state) {
  const { creativeScenarioReplies } = await import('./creative-harness-e2e-scenario.mjs')
  const scenario = {
    async selectCalls({ body, userText, call }) {
      assert(userText.includes('AV_TEMPLATE_ACCEPTANCE'), 'unexpected model turn')
      assert(!JSON.stringify(body.messages).includes('data:video/'), 'model fixture receives text only')
      state.generator ??= agentFlow(state)
      let reply
      if (state.pending) {
        reply = creativeScenarioReplies(body).get(state.pending.id)
        assert(reply && !reply.isError && !reply.error, JSON.stringify({ pending: state.pending, reply }))
        state.receipts.push({ ...state.pending, reply })
      }
      let step = state.generator.next(reply)
      while (!step.done && step.value.wait) step = state.generator.next(await step.value.wait())
      if (step.done) { state.done = true; return [] }
      const [name, args] = step.value
      const request = call(name, args)
      state.pending = { id: request.id, name, args }
      state.count++
      return [request]
    },
    finalText: () => 'The native local template instance and its named film are ready.',
  }
  return { scenario, state }
}

async function upload(h, file, name) {
  return h.page.evaluate(async ({ base64, name }) => (await window.videoTool.uploadLocalAssetFile({ targetLibrary: 'local', assetType: 'Video',
    fileName: `${name}.mp4`, name, mimeType: 'video/mp4', bytes: Uint8Array.from(atob(base64), c => c.charCodeAt(0)).buffer })).asset.id,
  { base64: (await fs.readFile(file)).toString('base64'), name })
}

async function exercise(h) {
  const a = timelineActions(h)
  if (!h.launched) return
  const pick = async (trigger, desired) => {
    await trigger.click()
    const menu = h.page.locator(`[id=${JSON.stringify(await trigger.getAttribute('aria-controls'))}]`)
    await menu.getByRole('option').filter({ hasText: desired }).click()
    if (await trigger.getAttribute('aria-expanded') === 'true') await trigger.click()
  }
  const details = template => h.page.evaluate(id => window.videoTool.getWorkbenchTemplate(id, 1), template.id)
  const showTemplate = async () => {
    const tab = h.page.locator('.templates-tabs').getByRole('button', { name: /^(画板|Canvases)$/u })
    if (!await tab.isVisible()) await b(h.page, /^(模板库|Templates)$/u).click()
    if (await tab.getAttribute('aria-pressed') !== 'true') await tab.click()
    await h.page.locator('.template-card-content').filter({ hasText: templateTitle }).click()
  }
  const saveFilm = async (graph, receipt, label, hz, useUi = false) => {
    const file = path.join(h.output, `${label}-exported.mp4`)
    await h.app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }) }, file)
    if (useUi) {
      const controls = await h.showJobs(receipt.nodeId)
      await b(controls, /^(导出成片|Export film)$/u).first().click()
      await controls.getByRole('status').filter({ hasText: /成片已导出|Film exported/u }).waitFor()
    } else await h.page.evaluate(request => window.videoTool.exportCanvasAvFilm(request), { workflowId: graph.id, nodeId: receipt.nodeId, operationId: receipt.operationId })
    return verifyFilm(h, receipt, label, hz, file)
  }
  const assertInstance = async (id, source, receipt, expectedInputHash) => {
    const graph = await getGraph(h, id)
    const view = await h.page.evaluate(workspaceItemId => window.videoTool.getWorkflowInstance({ workspaceItemId }), id)
    const plan = view.instance.sequenceAv, seq = sequence(graph)
    assert(plan)
    const input = graph.nodes.find(node => node.id === plan.inputNodeId)
    const storage = JSON.parse(await fs.readFile(path.join(h.profile, 'video-tool/data.json'), 'utf8'))
    const inputEntry = storage.assetCache.items.find(item => item.id === input.data.assetId)
    assert.equal(inputEntry.contentHash, expectedInputHash)
    const actualFile = inputEntry.localFilePath ?? await managed(h.profile, {
      contentId: `${expectedInputHash}.mp4`, previewUrl: `hoodmagic-media://workbench/${expectedInputHash}.mp4`,
    })
    assert.equal(await sha(actualFile), expectedInputHash)
    const clips = ['video', 'audio'].map(kind => findClip(seq, kind))
    for (const [i, clip] of clips.entries()) {
      assert.deepEqual({ startMs: clip.startMs, inMs: clip.inMs, outMs: clip.outMs }, range)
      assert.equal(clip.source.output.operationId, receipt.lineage.upstreamOperationId)
      assert.equal(clip.source.assetId, receipt.lineage.inputs[i].contentId)
      assert.equal(clip.source.nodeId, plan.splitterNodeId)
    }
    const intro = seq.tracks.find(track => track.kind === 'video').clips[0]
    assert.equal(intro.source.contentHash, source.item.intro.source.contentHash)
    assert.deepEqual(seq.tracks.flatMap(track => (track.cues ?? []).map(({ id, ...cue }) => cue)),
      source.sequence.tracks.flatMap(track => (track.cues ?? []).map(({ id, ...cue }) => cue)))
    return { itemId: id, source: input.id, split: plan.splitterNodeId, timelineSeed: view.instance.outputNodeId, workflowId: graph.id,
      splitLabel: graph.nodes.find(node => node.id === plan.splitterNodeId).data.name, graph, receipt, clipHashes: clips.map(clip => clip.source.contentHash) }
  }
  const source = await h.check('04-save-adopted-five-second-template-v1', async () => {
    const item = await a.seed('Original five second template source', false)
    const separation = await a.runSplit(item)
    await a.openEditor(item)
    await a.seek(range.startMs)
    await a.editor().getByTestId('sequence-output-insert-pair').check()
    await a.editor().getByTestId('sequence-output-in-ms').fill('2000')
    await a.editor().getByTestId('sequence-output-out-ms').fill('5000')
    const seq = await a.change(item, 'source adoption', () => a.editor().getByTestId('sequence-output-insert').click())
    await a.closeEditor()
    const graph = await h.graphOf(item), jobs = await inventory(h.profile)
    await h.fit()
    await h.node(item.timelineSeed).click({ position: { x: 85, y: 17 } })
    await b(h.page, /^(保存模板|Save template)$/u).click()
    const dialog = h.page.getByRole('dialog', { name: /^(保存模板|Save template)$/u })
    const selection = dialog.getByRole('checkbox', { name: /仅保存所选时间轴|Save selected timeline/u })
    assert(await selection.isChecked())
    await dialog.getByRole('textbox', { name: /^(名称|Name)$/u }).fill(templateTitle)
    await b(dialog, /^(保存|Save)$/u).click()
    await until('template frozen preview', async () => /重新计算|Recomputed/u.test(await dialog.innerText()))
    const preview = await dialog.innerText()
    assert(preview.includes(item.intro.source.contentHash))
    assert(preview.includes('LOCAL INTRO'))
    assert(/Main video|正片视频/u.test(preview))
    await h.capture('template-save-dependencies')
    const final = dialog.getByRole('button').filter({ hasText: /^(确认保存模板|Save this template)$/u })
    await final.click()
    await dialog.waitFor({ state: 'hidden' })
    const { items } = await h.page.evaluate(() => window.videoTool.queryWorkbenchTemplates({ kind: 'canvas', recursive: true }))
    const template = items.find(entry => entry.title === templateTitle)
    assert.equal(template.version, 1)
    assert.deepEqual(await inventory(h.profile), jobs)
    assert.deepEqual(await h.graphOf(item), graph)
    return { item, graph, sequence: seq, separation, template, version: await details(template), preview }
  })
  if (!source) return
  const fixtures = await h.check('05-new-input-fixtures-and-negative-preflight', async () => {
    const fixtureDir = path.dirname(h.profile), make = async (filename, secs, tone) => {
      const file = path.join(fixtureDir, `${filename}.mp4`)
      await ffmpeg(h.media.executable, ['-v', 'error', '-f', 'lavfi', '-i', `color=red:s=320x180:r=30:d=${secs}`,
        ...(tone ? ['-f', 'lavfi', '-i', `sine=frequency=${tone}:sample_rate=48000:duration=${secs}`, '-c:a', 'aac'] : []),
        '-vf', "drawbox=color=green:t=fill:enable='lt(t,2)+gte(t,5)'", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file])
      return { id: await upload(h, file, filename), hash: await sha(file), file }
    }
    const v440 = await make('Template replacement 440', 6, 440)
    const v880 = await make('Template replacement 880', 6, 880)
    const short = await make('Template short', 3, 440)
    const silent = await make('Template no audio', 6)
    await h.page.evaluate(() => {
      const input = document.createElement('input'); input.type = 'file'; input.id = 'template-fixture-input'; input.hidden = true; document.body.append(input)
    })
    await h.page.locator('#template-fixture-input').setInputFiles(v880.file)
    const batch = await h.page.evaluate(async operationId => {
      const input = document.querySelector('#template-fixture-input')
      try { return await window.videoTool.importWorkbenchFiles({ operationId, target: { scope: { kind: 'local' }, folderId: null } }, [...input.files]) }
      finally { input.remove() }
    }, randomUUID())
    const imported = await until('managed source import', async () => {
      const current = await h.page.evaluate(async id => (await window.videoTool.listWorkbenchImports()).find(item => item.id === id), batch.id)
      return current && current.state !== 'running' && current
    })
    assert.equal(imported.items[0].state, 'succeeded')
    const catalog = await h.page.evaluate(() => window.videoTool.listWorkbenchLibrary({ scope: { kind: 'local' }, category: 'video', recursive: true }))
    const assetReference = catalog.items.find(item => item.placement.id === imported.items[0].placementId)
    assert(assetReference)
    const snapshot = await inventory(h.profile)
    const workspaceItems = async () => JSON.parse(await fs.readFile(path.join(h.profile, 'video-tool/data.json'), 'utf8')).workspaceItems
    const before = await workspaceItems()
    const preflight = assetId => h.page.evaluate(async request => {
      try { return { value: await window.videoTool.prepareCanvasTemplateInstance(request) } }
      catch (error) { return { code: error.code, message: error.message } }
    }, {
      operationId: randomUUID(), templateId: source.template.id, version: 1, title: 'Must not publish', slotBindings: [{ slotId: 'main-video', assetId }],
    })
    const shortError = await preflight(short.id)
    assert.equal(shortError.code, 'sequence_recipe_trim_out_of_range', JSON.stringify(shortError))
    assert.match(shortError.message, /Main video.*5000.*3000/u)
    const silentError = await preflight(silent.id)
    assert.equal(silentError.code, 'sequence_recipe_audio_track_missing', JSON.stringify(silentError))
    assert.match(silentError.message, /Main video.*audio track 1/u)
    const intro = await managed(h.profile, { contentId: `${source.item.intro.source.contentHash}.mp4`, previewUrl: `hoodmagic-media://workbench/${source.item.intro.source.contentHash}.mp4` })
    const held = path.join(fixtureDir, 'withheld-fixed.mp4')
    await fs.rename(intro, held)
    let missingError
    try {
      missingError = await preflight(v440.id)
      assert.equal(missingError.code, 'template_original_missing', JSON.stringify(missingError))
      assert(missingError.message.includes(source.item.intro.source.contentHash))
    }
    finally { await fs.rename(held, intro) }
    assert.deepEqual(await inventory(h.profile), snapshot)
    assert.deepEqual(await workspaceItems(), before)
    return { v440, v880, short, silent, assetReference, shortError, silentError, missingError }
  })
  if (!fixtures) return
  const manual = await h.check('06-real-manual-bind-preflight-and-run', async () => {
    const jobs = await inventory(h.profile)
    await showTemplate()
    await pick(h.page.locator('.template-sequence-slots').getByRole('button').first(), /Template replacement 440/u)
    await b(h.page, /^(绑定并新建画板|Bind and create Canvas)$/u).click()
    const panel = h.page.locator('[data-project-import]')
    await panel.waitFor()
    const op = await panel.getAttribute('data-project-import')
    assert.deepEqual(await inventory(h.profile), jobs)
    await panel.getByRole('textbox', { name: /^(新画板名称|New Canvas name)$/u }).fill('Instance A Manual')
    await b(panel, /^(打开|Open)$/u).click()
    const published = await until('manual instance publication', async () => (await h.page.evaluate(id => window.videoTool.getCanvasProjectImport(id), op))?.published)
    const graph = await getGraph(h, published.workspaceItemId)
    const renderNode = graph.nodes.find(node => node.type === 'local_media_recipe' && node.data.recipe.kind === 'render_sequence')
    await h.node(renderNode.id).waitFor()
    assert.equal(sequence(graph).tracks.flatMap(track => track.clips).length, 1)
    assert.deepEqual(await inventory(h.profile), jobs)
    await h.fit()
    const controls = await h.showJobs(renderNode.id)
    const name = 'Instance A named 440'
    await controls.getByLabel(/Film name|成片名称/u).fill(name)
    await b(controls, /Run film|运行成片|执行成片|渲染成片/u).first().click()
    const receipt = await until('manual named success', async () => {
      const entry = await receiptLog(h, graph, name)
      if (!entry) return
      const receipt = await h.get(entry.request)
      assert(!receipt || !['failed', 'unknown'].includes(receipt.state), JSON.stringify(receipt))
      return receipt?.state === 'succeeded' && receipt
    }, 55000)
    const evidence = await saveFilm(graph, receipt, 'A-manual-440', 440, true)
    const item = await assertInstance(published.workspaceItemId, source, receipt, fixtures.v440.hash)
    assert.deepEqual((await inventory(h.profile)).filter(key => !jobs.includes(key)).sort(), [opKey({ ...receipt, operationId: receipt.lineage.upstreamOperationId }), opKey((await receiptLog(h, graph, name)).render)].sort())
    return { ...item, evidence }
  })
  const agent = await h.check('07-real-scripted-agent-bind-preflight-and-run', async () => {
    const item = source.item
    const state = h.model.state
    Object.assign(state, { template: source.template, assetReference: fixtures.assetReference, inputHash: fixtures.v880.hash, getGraph: id => getGraph(h, id), inventory: () => inventory(h.profile) })
    await h.open(item)
    await h.page.locator('.creative-canvas-dock-toggle').click()
    const composer = h.page.locator(`[data-testid=creative-composer][data-session-id=${JSON.stringify(item.sessionId)}]`)
    await composer.waitFor()
    await b(composer, /^(添加|Add)$/u).click()
    await h.page.getByRole('menuitem', { name: /^(选择素材|Choose assets)$/u }).click()
    await h.page.locator(`[data-add-reference][data-reference-id=${JSON.stringify(fixtures.assetReference.entry.id)}]`).click()
    await b(composer, /^(添加|Add)$/u).click()
    await h.page.getByRole('menuitem', { name: /^(引用已有作品|Reference existing work)$/u }).click()
    await h.page.getByRole('menuitem', { name: /^(画板模板|Canvas templates)$/u }).click()
    await h.page.locator(`[data-add-reference][data-reference-id=${JSON.stringify(source.template.id)}][data-reference-version="1"]`).click()
    await composer.locator('textarea').fill(prompt)
    await b(composer, /^(Send|发送)$/u).click()
    await until('agent completed named receipt', async () => {
      if (h.fixture.diagnostics.firstError) throw Error(JSON.stringify(h.fixture.diagnostics.firstError))
      return state.done
    }, 95000)
    const result = state.result, graph = await getGraph(h, result.id)
    const evidence = await saveFilm(graph, result.receipt, 'B-agent-880', 880)
    const instance = await assertInstance(result.id, source, result.receipt, fixtures.v880.hash)
    assert.notEqual(instance.clipHashes[1], contentFor(source.separation, 'audio').contentId.split('.')[0])
    assert.notEqual(instance.clipHashes[1], manual.clipHashes[1])
    assert.notEqual(instance.receipt.lineage.upstreamOperationId, manual.receipt.lineage.upstreamOperationId)
    assert.notEqual(instance.receipt.lineage.upstreamOperationId, source.separation.operationId)
    return { ...instance, evidence }
  }, !manual || !h.model ? 'manual acceptance or scripted model unavailable' : undefined)
  await h.check('08-instance-edit-isolation-and-cold-film-history', async () => {
    await h.open(agent)
    await a.openEditor(agent)
    const edit = await a.selectOutput('video', agent)
    const trimmed = await a.change(agent, 'instance B trim', () => edit.locator('[data-trim=out]').press('ArrowLeft'))
    assert.equal(findClip(trimmed, 'video').outMs, 4900)
    const saved = await h.graphOf(agent)
    assert.deepEqual(await h.graphOf(manual), manual.graph)
    assert.deepEqual(await h.graphOf(source.item), source.graph)
    assert.deepEqual(await details(source.template), source.version)
    const jobs = await inventory(h.profile)
    await h.close()
    await h.launch()
    for (const [item, expected] of [[manual, manual.graph], [agent, saved]]) {
      await h.open(item)
      assert.deepEqual(await h.graphOf(item), expected)
      const films = await h.page.evaluate(input => window.videoTool.listCanvasAvFilms(input), { workflowId: item.workflowId, nodeId: item.receipt.nodeId })
      const historical = films.find(film => film.operationId === item.receipt.operationId)
      assert.equal(historical.state, 'succeeded')
      assert.deepEqual(historical.artifacts, item.receipt.artifacts)
      assert.equal(await sha(item.evidence.file), item.evidence.digest)
      await managed(h.profile, contentFor(historical, 'video'))
      await a.openEditor(item)
      assert.equal((await a.playback(item)).sources.length, 3)
      await a.closeEditor()
    }
    assert.deepEqual(await inventory(h.profile), jobs)
    return { saved, jobs }
  }, !agent ? 'Agent instance unavailable' : undefined)
}

const flag = name => process.argv.slice(2).find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
const { _electron } = require(flag('playwright-module') ? path.resolve(flag('playwright-module')) : 'playwright')
run(_electron, { packaged: false, appDir: flag('app-dir') && path.resolve(flag('app-dir')), archive: flag('opencode-archive'), suiteDirectory: 'canvas-av-template',
  fixtureOptions: { dualTrackSeconds: 6, markOutsideCut: true }, createModel: () => createModel({ count: 0, receipts: [] }), exercise }).then(report => {
  console.log(JSON.stringify({ status: report.status, output: report.output, harnessError: report.harnessError,
    checks: Object.fromEntries(Object.entries(report.checks).map(([key, { status, reason, error }]) => [key, { status, reason, error }])) }, null, 2))
  process.exitCode = report.status === 'Passed' ? 0 : 1
}).catch(error => { console.error(error); process.exitCode = 1 })
