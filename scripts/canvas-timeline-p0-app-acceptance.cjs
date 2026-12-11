'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { createRequire } = require('node:module')
const { randomUUID } = require('node:crypto')
const { setTimeout: delay } = require('node:timers/promises')
const { createVideos, prepareRuntime, sha, timeline } = require('./canvas-timeline-p0-fixtures.cjs')
const { operationFiles, runRender } = require('./canvas-timeline-p1a-render.cjs')

const root = path.resolve(__dirname, '..')
const appRoot = path.join(root, 'apps/video-tool')
const appRequire = createRequire(path.join(appRoot, 'package.json'))
const flag = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
const readGraph = (page, itemId) => page.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), itemId)
const node = (page, id) => page.locator(`.react-flow__node[data-id=${JSON.stringify(id)}]`)

async function until(read, label, timeout = 20_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const result = await read()
    if (result) return result
    await delay(100)
  }
  throw Error(`Timed out: ${label}`)
}

async function creative(page, request) {
  const response = await page.evaluate(input => window.videoTool.creative(input), request)
  assert(!response.error, JSON.stringify(response.error))
  return response.result
}

async function stageCanvas(page, videos) {
  const settings = await creative(page, { type: 'settings' })
  await creative(page, { type: 'saveSettings', operationId: randomUUID(), expectedRevision: settings.revision,
    settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy: 'automatic' } })
  const { projectId, sessionId } = await creative(page, { type: 'createProject', operationId: randomUUID(),
    title: 'P0 isolated timeline project', creationMode: 'mixed' })
  const { workspaceItemId: itemId } = await creative(page, { type: 'createTask', operationId: randomUUID(), projectId,
    sessionId, title: 'P0 timeline Canvas', kind: 'canvas' })
  const assets = []
  for (const video of videos) {
    // Despite the legacy IPC method name, targetLibrary=local only copies bytes
    // into Main's managed originals. Object storage is not configured or used.
    const base64 = (await fs.readFile(video.file)).toString('base64')
    const asset = await page.evaluate(async ({ base64, label }) => {
      const { asset } = await window.videoTool.uploadLocalAssetFile({ targetLibrary: 'local', assetType: 'Video',
        fileName: `${label}.mp4`, name: label, mimeType: 'video/mp4', bytes: Uint8Array.from(atob(base64), c => c.charCodeAt(0)).buffer })
      return asset
    }, { base64, label: video.label })
    assert(asset?.id)
    assets.push(asset)
  }
  const graph = await readGraph(page, itemId)
  assert.deepEqual(graph.nodes, [], 'start with empty isolated Canvas')
  const receipt = await page.evaluate(input => window.videoTool.applyCanvasCommand(input), { workflowId: graph.id,
    expectedGraphRevision: graph.revision, commandId: randomUUID(), operations: [{ type: 'add_nodes',
      nodes: assets.map((asset, index) => ({ id: `p0-fixture-${index}`, type: 'video_asset', position: { x: 80, y: 80 + 305 * index },
        data: { assetId: asset.id, assetUrl: asset.assetUrl, name: asset.name, status: 'Active', namespace: 'public' } })) }] })
  assert(receipt.ok, JSON.stringify(receipt))
  const saved = await readGraph(page, itemId)
  assert.equal(saved.nodes.length, 2)
  const sources = assets.map((asset, index) => {
    const source = saved.nodes.find(candidate => candidate.type === 'video_asset' && candidate.data.assetId === asset.id)
    assert(source)
    return { ...videos[index], assetId: asset.id, nodeId: source.id }
  })
  await page.evaluate(id => window.videoTool.setActiveWorkspaceItem(id), itemId)
  await page.reload()
  return { itemId, projectId, sessionId, workflowId: graph.id, sources, timelineName: 'P0 five-second opening' }
}

async function verifyOriginals(page, profile, sources) {
  const assets = await page.evaluate(ids => Promise.all(ids.map(id => window.videoTool.getAsset(id))), sources.map(source => source.assetId))
  for (const [index, source] of sources.entries()) {
    assert.equal(assets[index]?.id, source.assetId)
    assert.equal(assets[index].assetType, 'Video')
    assert.equal(assets[index].originalAvailability, 'available')
    assert.match(source.assetId, /^[\w-]+$/u)
    assert.equal(await sha(source.file), source.contentHash, 'fixture original unchanged')
    assert.equal(await sha(path.join(profile, 'video-tool/local-assets', `${source.assetId}.mp4`)), source.contentHash, 'managed original unchanged')
  }
}

async function run(electronLauncher, options = {}) {
  assert.equal(process.platform, 'win32')
  const parent = path.join(root, 'tmp/canvas-timeline-p0')
  await fs.mkdir(parent, { recursive: true })
  const temporary = await fs.mkdtemp(path.join(parent, 'run-'))
  const profile = path.join(temporary, 'profile')
  const output = path.join(root, 'output/canvas-timeline-p0', path.basename(temporary))
  await fs.mkdir(profile)
  await fs.mkdir(output, { recursive: true })
  const transportLog = path.join(output, 'provider-transport.ndjson')
  const fixturePath = path.join(temporary, 'deny-provider-transport.json')
  await fs.writeFile(fixturePath, JSON.stringify({ routes: [], captureNativeRequests: true, logPath: transportLog }))
  const report = { status: 'Running', app: 'Windows Electron developer build', model: 'Scripted loopback text model via real pinned OpenCode and production Main tool dispatcher',
    p0: 'Unrun', p1aRender: 'Unrun', p1aEdit: 'Unrun', realModel: { status: 'Blocked', reason: 'No authorization for a real model' },
    profile, output, startedAt: new Date().toISOString(), checks: [], launches: [], network: [] }
  const reportPath = path.join(output, 'report.json')
  const save = () => fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`)
  const check = async (id, task) => {
    const step = { id, status: 'Running' }
    report.checks.push(step)
    await save()
    try { step.evidence = await task(); step.status = 'Passed'; return step.evidence }
    catch (error) { step.status = 'Failed'; step.error = String(error.stack ?? error); throw error }
    finally { await save() }
  }
  let app, page, fixture, model, runtime, setup
  const launch = async () => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:ELECTRON_|HOODMAGIC_|OPENCODE_|NODE_OPTIONS$|(?:HTTP|HTTPS|ALL)_PROXY$)/iu.test(key)))
    Object.assign(env, { HOODMAGIC_OPENCODE_EXE: runtime.executable, HOODMAGIC_CREATIVE_FIXTURE_URL: fixture.origin,
      HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixturePath })
    app = await electronLauncher.launch({ executablePath: appRequire('electron'), cwd: root, env, timeout: 45_000,
      args: [appRoot, `--user-data-dir=${profile}`, '--provider-chain-test', '--use-angle=d3d11-warp', '--no-proxy-server'] })
    const launchInfo = await app.evaluate(({ app: electronApp, session, screen }, fixtureOrigin) => {
      const events = []
      globalThis.__p0OfflineEvents = events
      session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
        events.push({ source: 'renderer', origin: new URL(details.url).origin, method: details.method })
        callback({ cancel: true })
      })
      process.getBuiltinModule('diagnostics_channel').channel('undici:request:create').subscribe(({ request }) => {
        const origin = String(request.origin)
        events.push({ source: 'Main', origin, method: request.method,
          scope: origin === fixtureOrigin ? 'text-fixture' : /^http:\/\/127\.0\.0\.1:\d+$/u.test(origin) ? 'runtime-loopback' : 'unexpected' })
      })
      return { pid: process.pid, profile: electronApp.getPath('userData'), isPackaged: electronApp.isPackaged,
        executable: process.execPath, appPath: electronApp.getAppPath(), electron: process.versions.electron, workAreaSize: screen.getPrimaryDisplay().workAreaSize }
    }, fixture.origin)
    report.launches.push(launchInfo)
    assert.equal(path.resolve(launchInfo.profile).toLowerCase(), profile.toLowerCase(), 'isolated userData')
    assert.equal(path.resolve(launchInfo.appPath).toLowerCase(), appRoot.toLowerCase(), 'production developer build')
    assert.equal(launchInfo.isPackaged, false)
    page = await until(async () => app.windows().find(window => /\/renderer\/index\.html/u.test(window.url())), 'production renderer', 45_000)
    page.setDefaultTimeout(15_000)
    await page.locator('.app-settings-button').waitFor()
    const win = await app.browserWindow(page)
    await win.evaluate((window, area) => { window.setSize(Math.min(1440, area.width), Math.min(960, area.height)); window.show(); window.focus() }, launchInfo.workAreaSize)
  }
  const close = async () => {
    if (!app) return
    const current = app
    try { report.network.push(...await current.evaluate(() => globalThis.__p0OfflineEvents ?? [])) }
    finally {
      const child = current.process()
      await current.close()
      await until(() => child.exitCode !== null || child.signalCode !== null, 'Electron process exit')
      app = undefined
      assert.equal(child.exitCode, 0, 'graceful cold shutdown')
    }
  }
  const capture = async name => {
    const file = path.join(output, `${name}.png`)
    await page.screenshot({ path: file, timeout: 5000 })
    ;(report.captures ??= []).push(file)
    return file
  }
  const fit = () => page.getByRole('button', { name: /^(Fit View|适应视图)$/iu }).click()
  const editor = () => page.locator('.canvas-sequence-editor')
  const selectedClip = () => editor().locator('.canvas-sequence-editor__clip[data-selected=true]')
  const outHandle = () => selectedClip().locator('[role=slider][data-trim=out]')
  const openTimeline = async identity => {
    await node(page, identity.nodeId).getByRole('button', { name: /^(Open timeline:|打开时间轴：)/u }).click()
    await editor().getByRole('heading', { name: setup.timelineName, exact: true }).waitFor()
    assert.match(await selectedClip().innerText(), /P0 source B/u, 'opening focuses the second clip')
  }
  const afterRevision = async revision => until(async () => {
    const alert = editor().getByRole('alert')
    if (await alert.isVisible()) throw Error(await alert.innerText())
    const graph = await readGraph(page, setup.itemId)
    if (graph.revision > revision) return graph
    return null
  }, 'persisted graph revision after native timeline gesture')
  try {
    const ffmpeg = await check('real-windows-ffmpeg-two-local-originals', () => createVideos(temporary, appRequire))
    runtime = await check('checksum-pinned-local-opencode', () => prepareRuntime(root, temporary, appRequire, options.archive))
    const { startCreativeHarnessFixture } = await import('./creative-harness-fixture.mjs')
    const { createScenario, prompt } = await import('./canvas-timeline-p0-model.mjs')
    model = createScenario(() => setup)
    fixture = await startCreativeHarnessFixture({ outputDirectory: output, scenario: model.scenario, delayMs: 1 })
    const bundleFiles = ['main/index.js', 'preload/index.cjs', 'renderer/index.html', ...(await fs.readdir(path.join(appRoot, 'out/renderer/assets'))).map(file => `renderer/assets/${file}`)]
    report.build = Object.fromEntries(await Promise.all(bundleFiles.map(async file => [file, await sha(path.join(appRoot, 'out', file))])))
    await check('launch-production-build-and-stage-local-sources', async () => {
      await launch()
      setup = await stageCanvas(page, ffmpeg.fixtures)
      await verifyOriginals(page, profile, setup.sources)
      return setup
    })
    const created = await check('native-two-node-selection-agent-create-and-readback', async () => {
      const workbench = page.getByRole('button', { name: /^(Workbench|工作台)$/u }).first()
      if (!await node(page, setup.sources[0].nodeId).isVisible() && await workbench.isVisible()) await workbench.click()
      await node(page, setup.sources[0].nodeId).waitFor()
      await page.locator('.creative-canvas-dock-toggle').click()
      const composer = page.locator(`[data-testid=creative-composer][data-session-id=${JSON.stringify(setup.sessionId)}]`)
      await composer.waitFor()
      await fit()
      for (const [index, source] of setup.sources.entries()) {
        await node(page, source.nodeId).locator('[data-canvas-node-interaction-region=content]').click({ modifiers: index ? ['Control'] : [] })
      }
      const selected = await page.locator('.react-flow__node.selected').evaluateAll(nodes => nodes.map(element => element.dataset.id).sort())
      assert.deepEqual(selected, setup.sources.map(source => source.nodeId).sort())
      await page.getByRole('button', { name: /^(Attach selected nodes \(2\)|附加选中节点（2）)$/u }).click()
      await until(async () => await composer.locator('.creative-input-reference:visible').count() === 2, 'two visible attached references')
      await composer.locator('textarea').fill(prompt)
      await composer.getByRole('button', { name: /^(Send|发送)$/u }).click()
      await until(async () => {
        if (fixture.diagnostics.firstError) throw Error(JSON.stringify(fixture.diagnostics.firstError))
        if (model.state.done) {
          const messages = await creative(page, { type: 'sessionMessages', sessionId: setup.sessionId, limit: 30 })
          if (messages.items.some(row => row.role === 'assistant' && row.status === 'completed')) return true
        }
        const { run } = await creative(page, { type: 'readiness', sessionId: setup.sessionId })
        if (['failed', 'failed_before_submit', 'reconciliation_required', 'waiting_user'].includes(run.state)) throw Error(JSON.stringify(run))
        return false
      }, 'real tool dispatch and receipt returned to loopback model', 90_000)
      const current = timeline(await readGraph(page, setup.itemId), setup)
      assert.equal(current.durationMs, 5000)
      assert.deepEqual(timeline(model.state.reads[1], setup), current, 'Agent tool and production IPC read the same native sequence')
      assert.equal(model.state.calls.filter(call => call.name === 'canvas_sequence_create').length, 1)
      await page.locator('.creative-canvas-dock-toggle').click()
      await fit()
      for (const id of current.identities.edgeIds) await page.getByTestId(`rf__edge-${id}`).waitFor()
      await openTimeline(current.identities)
      assert.equal(await outHandle().getAttribute('aria-valuenow'), '5000')
      await capture('01-agent-created')
      return current
    })
    const trimmed = await check('real-pointer-trim-persists-via-main', async () => {
      await outHandle().scrollIntoViewIfNeeded()
      const rect = await outHandle().boundingBox()
      assert(rect)
      const x = Math.round(rect.x + rect.width / 2), y = Math.round(rect.y + rect.height / 2)
      assert(await outHandle().evaluate((element, p) => element.contains(document.elementFromPoint(p.x, p.y)), { x, y }), 'trim handle hit-test')
      await page.mouse.move(x, y)
      await outHandle().evaluate(handle => {
        const samples = []
        const pending = []
        const capture = event => {
          if (!event.isTrusted || !(event.buttons & 1) || !handle.hasPointerCapture(event.pointerId)) return
          const start = performance.now()
          pending.push(new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
            samples.push(performance.now() - start)
            resolve()
          }))))
        }
        window.addEventListener('pointermove', capture, true)
        window.__timelineDragProbe = async () => {
          window.removeEventListener('pointermove', capture, true)
          await Promise.all(pending)
          return samples.sort((a, b) => a - b)
        }
      })
      await page.mouse.down()
      await page.mouse.move(x - 45, y, { steps: 9 })
      await until(async () => Number(await outHandle().getAttribute('aria-valuenow')) < 5000, 'live trim preview')
      assert.equal((await readGraph(page, setup.itemId)).revision, created.graphRevision, 'preview does not save before release')
      await page.mouse.up()
      const current = timeline(await afterRevision(created.graphRevision), setup, null)
      assert(current.clips[1].outMs > 2000 && current.clips[1].outMs < 5000)
      assert.equal(current.durationMs, current.clips[1].outMs)
      assert.deepEqual(current.identities, created.identities)
      assert.deepEqual(current.clips[0], created.clips[0])
      assert(current.sequenceRevision > created.sequenceRevision)
      await capture('02-human-trimmed')
      const samples = await page.evaluate(async () => {
        const values = await window.__timelineDragProbe()
        delete window.__timelineDragProbe
        return values
      })
      const p95 = samples.length ? samples[Math.ceil(samples.length * 0.95) - 1] : null
      report.timelineTrimLatency = { method: 'trusted captured pointermove to double requestAnimationFrame, two clips, one gesture', samples: samples.length, p95Ms: p95 }
      return current
    })
    const restored = await check('timeline-local-undo-autosaves', async () => {
      await editor().getByRole('button', { name: /^(Undo timeline edit|撤销时间轴编辑)$/u }).click()
      const current = timeline(await afterRevision(trimmed.graphRevision), setup)
      assert.deepEqual(current.identities, created.identities)
      assert.deepEqual(current.clips, created.clips)
      assert.deepEqual(current.edges, created.edges)
      assert.equal(current.durationMs, 5000)
      assert(current.sequenceRevision > trimmed.sequenceRevision)
      assert.equal(await outHandle().getAttribute('aria-valuenow'), '5000')
      await capture('03-timeline-undo')
      return current
    })
    await check('same-profile-cold-reopen-editable-project-and-originals', async () => {
      const requests = fixture.evidence.length
      await close()
      await launch()
      assert.notEqual(report.launches[0].pid, report.launches[1].pid)
      const current = timeline(await readGraph(page, setup.itemId), setup)
      assert.deepEqual(current, restored)
      await verifyOriginals(page, profile, setup.sources)
      await node(page, current.identities.nodeId).waitFor()
      await fit()
      await openTimeline(current.identities)
      assert.equal(await outHandle().getAttribute('aria-valuenow'), '5000')
      assert.equal(await outHandle().getAttribute('aria-disabled'), 'false', 'cold reopened timeline is editable')
      assert.equal(fixture.evidence.length, requests, 'no Agent retry on reopen')
      await capture('04-cold-reopen')
      return current
    })
    await check('zero-generation-upload-or-external-provider-requests', async () => {
      const jobs = await page.evaluate(async id => ({ video: await window.videoTool.listVideoTasks(), image: await window.videoTool.listImageTasks(),
        canvas: await window.videoTool.listWorkflowRuns(id) }), setup.workflowId)
      assert.deepEqual(jobs, { video: [], image: [], canvas: [] })
      assert.deepEqual(await operationFiles(profile), [], 'P0 must never dispatch a render or any other local media operation')
      const observed = [...report.network, ...await app.evaluate(() => globalThis.__p0OfflineEvents ?? [])]
      const unexpected = observed.filter(event => !['text-fixture', 'runtime-loopback'].includes(event.scope))
      assert.deepEqual(unexpected, [])
      const requests = await fs.readFile(transportLog, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error })
      assert.equal(requests.trim(), '', 'closed-loop provider transport was never invoked')
      return { generationJobs: jobs, externalRequests: 0, remoteUploads: 0, paidCalls: 0, loopbackTextRequests: fixture.evidence.length }
    })
    report.p0 = 'Passed'
    await save()
    if (options.render) {
      report.p1aRender = 'Running'
      await check('p1a-explicit-local-render-from-cold-read-timeline', async () => {
        const fixtureRequests = fixture.evidence.length
        assert.deepEqual(timeline(await readGraph(page, setup.itemId), setup), restored)
        const result = await runRender({ page, profile, workflowId: setup.workflowId, timeline: restored, ffmpeg: ffmpeg.executable, until })
        await verifyOriginals(page, profile, setup.sources)
        assert.deepEqual(timeline(await readGraph(page, setup.itemId), setup), restored, 'local render does not mutate the graph')
        await capture('05-rendered-locally')
        await close()
        await launch()
        const receipt = await page.evaluate(input => window.videoTool.getCanvasLocalMedia(input), {
          workflowId: setup.workflowId, operationId: result.receipt.operationId })
        assert.deepEqual(receipt, result.receipt, 'original local job receipt survives a cold reopen')
        assert.equal((await operationFiles(profile)).length, 1, 'reopen did not redispatch')
        assert.equal(fixture.evidence.length, fixtureRequests, 'local render/reopen did not call a model')
        await close()
        assert.deepEqual(report.network.filter(event => !['text-fixture', 'runtime-loopback'].includes(event.scope)), [])
        const requests = await fs.readFile(transportLog, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error })
        assert.equal(requests.trim(), '', 'local render never invoked a provider')
        return result
      })
      report.p1aRender = 'Passed'
    }
    if (options.localEdit) {
      report.p1aEdit = 'Running'
      if (!app) { await launch(); await node(page, restored.identities.nodeId).waitFor(); await fit(); await openTimeline(restored.identities) }
      await check('p1a-native-playback-uses-local-originals', async () => {
        const before = await readGraph(page, setup.itemId)
        const play = editor().getByRole('button', { name: /^(Play preview|播放预览)$/u })
        await until(() => play.isEnabled(), 'verified original playback is enabled')
        const started = Date.now()
        await play.click()
        const picture = editor().locator('.canvas-sequence-playback__monitor video')
        const evidence = await until(() => picture.evaluate(video => video.readyState >= 2 ? {
          url: video.currentSrc, seconds: video.currentTime, muted: video.muted, width: video.videoWidth,
        } : undefined), 'first decoded frame from Main-approved original')
        assert.match(evidence.url, /^hoodmagic-media:\/\/(?:artifact|workbench)\//u)
        assert(evidence.seconds >= 1.95 && evidence.seconds < 5)
        assert.equal(evidence.muted, false)
        assert.equal(evidence.width, 320)
        await editor().getByRole('button', { name: /^(Hide preview|收起预览)$/u }).click()
        assert.deepEqual(await readGraph(page, setup.itemId), before)
        return { ...evidence, observedWithinMs: Date.now() - started }
      })
      await check('p1a-native-subtitle-split-reorder-undo', async () => {
        const graph = () => readGraph(page, setup.itemId)
        const readSequence = workflow => workflow.nodes.find(node => node.id === restored.identities.nodeId).data.sequence
        const button = name => editor().getByRole('button', { name })
        const edit = async task => { const before = await graph(); await task(); return readSequence(await afterRevision(before.revision)) }
        const cueText = '\u4f60\u597d HoodMagic'
        await button(/^(Add subtitle|添加字幕)$/u).click()
        const cue = editor().getByRole('textbox', { name: /^(Subtitle|字幕)$/u })
        await cue.fill(cueText)
        await editor().getByRole('spinbutton', { name: /^(Start \(s\)|开始（秒）)$/u }).fill('2')
        await editor().getByRole('spinbutton', { name: /^(End \(s\)|结束（秒）)$/u }).fill('3')
        const captioned = await edit(() => button(/^(Save subtitle|保存字幕)$/u).click())
        assert.deepEqual(captioned.tracks[1].cues.map(({ startMs, endMs, text }) => ({ startMs, endMs, text })),
          [{ startMs: 2000, endMs: 3000, text: cueText }])
        assert.equal(await editor().getByRole('button', { name: cueText }).count(), 1)
        const playhead = editor().locator('input[type=range]')
        await playhead.fill('3200')
        const split = await edit(() => button(/^(Split at playhead|在播放头处切分)$/u).click())
        assert.deepEqual(split.tracks[0].clips.map(clip => [clip.startMs, clip.inMs, clip.outMs]),
          [[0, 0, 2000], [2000, 2000, 3200], [3200, 3200, 5000]])
        const undo = () => edit(() => button(/^(Undo timeline edit|撤销时间轴编辑)$/u).click())
        assert.deepEqual((await undo()).tracks, captioned.tracks)
        const moved = await edit(() => button(/^(Move clip earlier|将片段前移)$/u).click())
        assert.deepEqual(moved.tracks[0].clips.map(clip => clip.startMs), [3000, 0])
        assert.deepEqual((await undo()).tracks, captioned.tracks)
        await capture('06-local-caption-split-reorder')
        await close()
        await launch()
        await node(page, restored.identities.nodeId).waitFor()
        await fit()
        await openTimeline(restored.identities)
        assert.deepEqual(readSequence(await graph()).tracks, captioned.tracks)
        await verifyOriginals(page, profile, setup.sources)
        return { cueText, sourceClips: split.tracks[0].clips.length, coldTracks: captioned.tracks.length }
      })
      await check('p1a-asset-extract-separate-crop-through-real-controls', async () => {
        const previousOps = (await operationFiles(profile)).length
        await editor().getByRole('button', { name: /^(Close timeline|关闭时间轴)$/u }).click()
        await node(page, setup.sources[0].nodeId).click()
        await page.getByRole('button', { name: /^(Local media|本地媒体处理)$/u }).click()
        const dialog = page.getByRole('dialog', { name: /^(Local media|本地媒体处理)$/u })
        const process = async () => {
          await dialog.getByRole('button', { name: /^(Process locally|开始本地处理)$/u }).click()
          await dialog.getByText(/^(Processing complete|处理完成)$/u).waitFor({ timeout: 30000 })
        }
        const operation = dialog.getByLabel(/^(Operation|操作)$/u, { exact: true })
        const choose = async name => {
          await operation.click()
          await page.getByRole('option', { name }).click()
        }
        assert.equal(await operation.getAttribute('data-value'), 'first')
        await process()
        const image = dialog.locator('img')
        await until(() => image.evaluate(element => element.complete && element.naturalWidth > 0), 'decoded local frame')
        await choose(/^(Separate audio and video|分离音画)$/u)
        await process()
        const video = dialog.locator('video')
        await until(() => video.evaluate(element => element.readyState >= 1), 'decoded the silent video')
        assert.match(await dialog.locator('audio').getAttribute('src'), /^hoodmagic-media:/u)
        const audioSource = await dialog.locator('audio').getAttribute('src')
        const audioSave = dialog.locator('audio').locator('..').getByRole('button', { name: /^(Save to local library|保存到本地库)$/u })
        await audioSave.click()
        await dialog.getByRole('button', { name: /^(Saved to local library|已存到本地库)$/u }).waitFor()
        const asset = await until(async () => (await page.evaluate(() => window.videoTool.listAssets({ libraryKind: 'local' }))).items
          .find(item => item.assetUrl === audioSource && item.assetType === 'Audio'), 'saved managed audio appears in the local asset list')
        const expectedAudioHash = new URL(audioSource).pathname.slice(1).split('.')[0]
        assert.match(expectedAudioHash, /^[a-f0-9]{64}$/u)
        await choose(/^(Crop \/ resize|裁切 \/ 缩放)$/u)
        await dialog.locator('input[name=width]').fill('128')
        await dialog.locator('input[name=height]').fill('96')
        await process()
        await until(() => video.evaluate(element => element.videoWidth === 128 && element.videoHeight === 96), 'decoded resized video at 128x96')
        assert.equal((await operationFiles(profile)).length, previousOps + 3)
        await verifyOriginals(page, profile, setup.sources)
        await capture('07-local-derived-media')
        await dialog.getByRole('button', { name: /^(Close|关闭)$/u }).click()
        const graph = await readGraph(page, setup.itemId)
        const added = await page.evaluate(input => window.videoTool.applyCanvasCommand(input), { workflowId: graph.id,
          expectedGraphRevision: graph.revision, commandId: randomUUID(), operations: [
            { type: 'add_nodes', nodes: [{ id: 'adopted-audio', type: 'audio_asset', position: { x: 80, y: 700 },
              data: { assetId: asset.id, assetUrl: asset.assetUrl, name: asset.name, status: 'Active', namespace: 'hoodmagic' } }] },
          ] })
        assert(added.ok, JSON.stringify(added))
        const material = await readGraph(page, setup.itemId)
        const audioNode = material.nodes.find(candidate => candidate.type === 'audio_asset' && candidate.data.assetId === asset.id)
        assert(audioNode)
        await close()
        await launch()
        await node(page, restored.identities.nodeId).waitFor()
        await fit()
        await node(page, audioNode.id).waitFor()
        const locateHandle = (id, handle) => node(page, id).locator(`[data-handleid=${JSON.stringify(handle)}]`)
        const from = await locateHandle(audioNode.id, 'reference-out').boundingBox()
        const to = await locateHandle(restored.identities.nodeId, 'sequenceMedia').boundingBox()
        assert(from && to, 'both native sequence handles are visible')
        await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
        await page.mouse.down()
        await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 14 })
        await page.mouse.up()
        const stored = await until(async () => {
          const found = await readGraph(page, setup.itemId)
          return found.edges.some(edge => edge.sourceNodeId === audioNode.id && edge.targetNodeId === restored.identities.nodeId &&
            edge.targetHandle === 'sequenceMedia') ? found : undefined
        }, 'human dragged a saved native edge to the timeline')
        const facts = await page.evaluate(input => window.videoTool.getCanvasSequenceSource(input), {
          workflowId: stored.id, expectedGraphRevision: stored.revision, sequenceNodeId: restored.identities.nodeId, nodeId: audioNode.id })
        assert.equal(facts.contentHash, expectedAudioHash)
        assert(facts.durationMs >= 5900)
        assert(!Object.hasOwn(facts, 'filePath'))
        await close()
        await launch()
        await node(page, restored.identities.nodeId).waitFor()
        await fit()
        await openTimeline(restored.identities)
        await editor().locator('.canvas-sequence-connected-sources select').selectOption(audioNode.id)
        await editor().getByRole('button', { name: /^(Insert at playhead|插入到播放头)$/u }).click()
        const inserted = await afterRevision(stored.revision)
        const editable = inserted.nodes.find(candidate => candidate.id === restored.identities.nodeId).data.sequence
        const sound = editable.tracks.find(track => track.kind === 'audio')
        assert.deepEqual(sound.clips[0].source, facts)
        assert.equal(sound.clips[0].startMs, 2000)
        let previewAudio
        if (options.previewAudio) {
          const play = editor().getByRole('button', { name: /^(Play preview|播放预览)$/u })
          await until(() => play.isEnabled(), 'fresh playback originals are available')
          await play.click()
          previewAudio = await until(() => editor().evaluate(element => {
            const audio = element.querySelector('audio')
            return audio?.readyState >= 2 && !audio.paused && audio.currentTime > 0.02 ?
              { url: audio.currentSrc, seconds: audio.currentTime, muted: audio.muted } : undefined
          }), 'native independent WAV decodes and advances with the picture', 5000)
          assert.match(previewAudio.url, /^hoodmagic-media:\/\/(?:artifact|workbench)\//u)
          assert.equal(previewAudio.muted, false)
          await editor().getByRole('button', { name: /^(Hide preview|收起预览)$/u }).click()
          assert.deepEqual(await readGraph(page, setup.itemId), inserted)
        }
        return { operations: 3, dimensions: [128, 96], savedAudio: facts, adoptedClipId: sound.clips[0].id, ...(previewAudio ? { previewAudio } : {}) }
      })
      await check('human-adds-an-editable-native-timeline-from-canvas-menu', async () => {
        const previous = await readGraph(page, setup.itemId)
        await editor().getByRole('button', { name: /^(Close timeline|关闭时间轴)$/u }).click()
        const pane = page.locator('.react-flow__pane')
        const location = await pane.evaluate(element => {
          const rect = element.getBoundingClientRect()
          for (const x of [.83, .76, .64, .33, .17]) for (const y of [.78, .67, .36, .21]) {
            const point = { x: rect.x + x * rect.width, y: rect.y + y * rect.height }
            if (document.elementFromPoint(point.x, point.y)?.classList.contains('react-flow__pane')) return point
          }
        })
        assert(location, 'background Canvas coordinates')
        await page.mouse.click(location.x, location.y, { button: 'right' })
        await page.getByRole('menuitem', { name: /^(Timeline node|时间轴节点)$/u }).click()
        const newNode = await until(async () => (await readGraph(page, setup.itemId)).nodes.find(candidate =>
          candidate.type === 'edit_sequence' && !previous.nodes.some(node => node.id === candidate.id)), 'saved independent native timeline')
        assert.equal(newNode.data.sequence.tracks[0].kind, 'video')
        assert.deepEqual(newNode.data.sequence.tracks[0].clips, [])
        return { nodeId: newNode.id, sequenceId: newNode.data.sequence.id }
      })
      report.p1aEdit = 'Passed'
    }
    if (options.localRecipes) await check('native-local-recipes-cold-reopen-and-run-receipt', async () => {
      if (!app) await launch()
      const previous = await readGraph(page, setup.itemId)
      const count = (await operationFiles(profile)).length
      if (await editor().isVisible()) await editor().getByRole('button', { name: /^(Close timeline|关闭时间轴)$/u }).click()
      await fit()
      await node(page, setup.sources[0].nodeId).click()
      await page.getByRole('button', { name: /^(Local media|本地媒体处理)$/u }).click()
      await page.getByRole('dialog', { name: /^(Local media|本地媒体处理)$/u }).getByRole('button', { name: /^(Add recipe node|添加配方节点)$/u }).click()
      const extracted = await afterRevision(previous.revision)
      const extract = extracted.nodes.find(candidate => candidate.type === 'local_media_recipe' && candidate.data.recipe.kind === 'extract_frame')
      assert(extract)
      assert(extracted.edges.some(edge => edge.sourceNodeId === setup.sources[0].nodeId && edge.targetNodeId === extract.id && edge.targetHandle === 'localMedia'))
      await fit()
      await openTimeline(restored.identities)
      await editor().getByRole('button', { name: /^(Add render recipe|添加渲染配方)$/u }).click()
      const authored = await afterRevision(extracted.revision)
      const render = authored.nodes.find(candidate => candidate.type === 'local_media_recipe' && candidate.data.recipe.kind === 'render_sequence')
      assert(render)
      assert(authored.edges.some(edge => edge.sourceNodeId === restored.identities.nodeId && edge.sourceHandle === 'sequence' && edge.targetNodeId === render.id && edge.targetHandle === 'localMedia'))
      assert.equal((await operationFiles(profile)).length, count, 'saving recipes did not start media jobs')
      await close()
      await launch()
      await node(page, extract.id).waitFor()
      await fit()
      assert.deepEqual((await readGraph(page, setup.itemId)).nodes.filter(candidate => candidate.type === 'local_media_recipe'), [extract, render])
      const jobs = node(page, extract.id)
      await jobs.getByRole('button', { name: /^(Jobs|任务)$/u }).click()
      await jobs.getByRole('button', { name: /^(Run locally|本地执行)$/u }).click()
      await jobs.getByRole('status').filter({ hasText: /^(Completed|已完成)$/u }).waitFor({ timeout: 30000 })
      assert.equal((await operationFiles(profile)).length, count + 1)
      await capture('08-local-recipes')
      await jobs.getByRole('button', { name: /^(Jobs|任务)$/u }).click()
      const renderJobs = node(page, render.id)
      await renderJobs.getByRole('button', { name: /^(Jobs|任务)$/u }).click()
      await renderJobs.getByRole('button', { name: /^(Run locally|本地执行)$/u }).click()
      await renderJobs.getByRole('status').filter({ hasText: /^(Completed|已完成)$/u }).waitFor({ timeout: 30000 })
      assert.equal((await operationFiles(profile)).length, count + 2)
      await close()
      await launch()
      await node(page, extract.id).waitFor()
      await fit()
      const restoredJobs = node(page, extract.id)
      await restoredJobs.getByRole('button', { name: /^(Jobs|任务)$/u }).click()
      await restoredJobs.getByRole('status').filter({ hasText: /^(Completed|已完成)$/u }).waitFor({ timeout: 30000 })
      assert.equal((await operationFiles(profile)).length, count + 2, 'opening recipe reads the original receipt')
      await restoredJobs.getByRole('button', { name: /^(Settings|参数)$/u }).click()
      const settings = page.getByRole('dialog', { name: /^(Recipe settings|配方参数)$/u })
      await settings.getByLabel(/^(Frame|帧位置)$/u).click()
      await page.getByRole('option', { name: /^(Last frame|尾帧)$/u }).click()
      await settings.getByRole('button', { name: /^(Save recipe|保存配方)$/u }).click()
      await settings.waitFor({ state: 'hidden' })
      const edited = await afterRevision(authored.revision)
      assert.deepEqual(edited.nodes.find(candidate => candidate.id === extract.id).data.recipe, { kind: 'extract_frame', frame: { mode: 'last' } })
      await restoredJobs.getByRole('status').filter({ hasText: /^(Result from an earlier input or revision|输入或版本已改变，此结果来自之前)$/u }).waitFor()
      assert.equal((await operationFiles(profile)).length, count + 2, 'editing settings did not dispatch')
      return { extractNodeId: extract.id, renderNodeId: render.id, graphRevision: edited.revision }
    })
    await close()
    assert.deepEqual(report.network.filter(event => !['text-fixture', 'runtime-loopback'].includes(event.scope)), [])
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'
    if (report.p0 !== 'Passed') report.p0 = 'Failed'
    if (report.p1aRender === 'Running') report.p1aRender = 'Failed'
    if (report.p1aEdit === 'Running') report.p1aEdit = 'Failed'
    report.error = String(error.stack ?? error)
    if (page && !page.isClosed()) {
      await capture('failure').catch(() => {})
      report.visibleText = await page.locator('body').innerText({ timeout: 2000 }).catch(() => undefined)
    }
  } finally {
    if (model) report.modelEvidence = { calls: model.state.calls, receipts: model.state.receipts, diagnostics: fixture?.diagnostics }
    try { await close() } catch (error) { report.status = 'Failed'; report.closeError = String(error.stack ?? error) }
    await fixture?.close()
    report.finishedAt = new Date().toISOString()
    await save()
  }
  return report
}

if (require.main === module) {
  const modulePath = flag('playwright-module')
  const playwright = modulePath ? require(path.resolve(modulePath)) : require('playwright')
  run(playwright._electron, { archive: flag('opencode-archive'), render: process.argv.includes('--render'), localEdit: process.argv.includes('--local-edit'), localRecipes: process.argv.includes('--local-recipes'), previewAudio: process.argv.includes('--preview-audio') }).then(report => {
    console.log(JSON.stringify({ status: report.status, p0: report.p0, p1aRender: report.p1aRender, p1aEdit: report.p1aEdit, output: report.output,
      checks: report.checks.map(({ id, status }) => ({ id, status })), error: report.error ?? report.closeError }))
    process.exitCode = report.status === 'Passed' ? 0 : 1
  }).catch(error => { console.error(error); process.exitCode = 1 })
}

module.exports = { run }
