'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { execFile } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const { createRequire } = require('node:module')
const { setTimeout: delay } = require('node:timers/promises')
const { promisify } = require('node:util')
const { prepareRuntime, sha } = require('./canvas-timeline-p0-fixtures.cjs')
const { operationFiles } = require('./canvas-timeline-p1a-render.cjs')

const root = path.resolve(__dirname, '..')
const appRoot = path.join(root, 'apps/video-tool')
const appRequire = createRequire(path.join(appRoot, 'package.json'))
const exec = promisify(execFile)
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const readJson = async file => {
  try { return JSON.parse(await fs.readFile(file, 'utf8')) }
  catch (error) { if (error.code === 'ENOENT') return undefined; throw error }
}
const runTool = 'canvas_run_local_media_recipe'
const readTool = `${runTool}_read`
const prompt = 'AV_ACCEPTANCE: Build and connect an AV separation, editable picture/audio timeline, and film output using the attached local videos. Leave the other branch unused. Run only the named AV Agent film locally, then read the same job to completion. No remote media, paid model, or upload.'
const edgesFor = (source, split, timeline, output) => [
  [source, 'video', split, 'localMedia'], [split, 'silentVideo', timeline, 'sequencePicture'],
  [split, 'separatedAudio', timeline, 'sequenceAudio'], [timeline, 'sequence', output, 'localMedia'],
]
const hasEdge = (graph, [from, out, to, input]) => graph.edges.find(edge => edge.sourceNodeId === from &&
  edge.sourceHandle === out && edge.targetNodeId === to && edge.targetHandle === input)
const getRecipe = (graph, kind, name) => graph.nodes.find(node => node.type === 'local_media_recipe' &&
  node.data.recipe.kind === kind && (!name || node.data.name === name))
const opKey = ({ workflowId, operationId }) => `${hash(JSON.stringify([workflowId, operationId]))}.json`
const mediaLog = (profile, identity) => readJson(path.join(profile, 'video-tool/canvas-local-media', opKey(identity)))
const avLog = (profile, workflowId) => readJson(path.join(profile, 'video-tool/workflow-instance-runs', `av-${hash(workflowId)}.json`))
const entryFor = async (profile, { workflowId, operationId }) => (await avLog(profile, workflowId))?.entries.find(entry => entry.request.operationId === operationId)

async function until(label, read, timeout = 18_000) {
  const deadline = Date.now() + timeout
  for (;;) {
    const hit = await read()
    if (hit) return hit
    if (Date.now() >= deadline) throw Error(`Timed out: ${label}`)
    await delay(100)
  }
}

function ffmpeg(exe, args) {
  return exec(exe, ['-nostdin', '-hide_banner', ...args], { windowsHide: true, timeout: 30_000, encoding: 'buffer', maxBuffer: 4 * 1024 * 1024 })
}

async function pcm(exe, file, stream, expectedHz) {
  const { stdout } = await ffmpeg(exe, ['-v', 'error', '-ss', '0.4', '-protocol_whitelist', 'file', '-i', file,
    '-map', `0:a:${stream}`, '-t', '0.25', '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1'])
  assert.equal(stdout.length, 24000, `quarter-second PCM: ${file}`)
  let crossings = 0, peak = 0, last = 0
  for (let offset = 0; offset < stdout.length; offset += 2) {
    const sample = stdout.readInt16LE(offset)
    peak = Math.max(peak, Math.abs(sample))
    if (sample > 0 && last <= 0) crossings++
    last = sample
  }
  const hz = crossings * 4
  assert(peak > 400 && Math.abs(hz - expectedHz) <= 12, `Expected ${expectedHz} Hz, decoded ${hz} Hz with peak ${peak}: ${file}`)
  return { stream, hz, peak, sha256: hash(stdout) }
}

async function createFixtures(directory, { dualTrackSeconds = 3, markOutsideCut = false } = {}) {
  const exe = path.join(path.dirname(appRequire.resolve('@ffmpeg-installer/win32-x64/package.json')), 'ffmpeg.exe')
  const version = (await ffmpeg(exe, ['-version'])).stdout.toString().split(/\r?\n/u)[0]
  const sources = []
  for (const [name, colour, tones, seconds] of [
    ['AV dual-track source', 'red', [440, 880], dualTrackSeconds],
    ['AV unrelated source', 'blue', [1320], 3],
  ]) {
    const file = path.join(directory, `${name}.mp4`)
    await ffmpeg(exe, ['-v', 'error', '-n', '-f', 'lavfi', '-i', `color=c=${colour}:s=320x180:r=30:d=${seconds}`,
      ...tones.flatMap(hz => ['-f', 'lavfi', '-i', `sine=frequency=${hz}:sample_rate=48000:duration=${seconds}`]),
      '-map', '0:v:0', ...tones.flatMap((_, index) => ['-map', `${index + 1}:a:0`]),
      ...(markOutsideCut && colour === 'red' ? ['-vf', "drawbox=color=green:t=fill:enable='lt(t,2)+gte(t,5)'"] : []),
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', file])
    const decoded = await Promise.all(tones.map((hz, index) => pcm(exe, file, index, hz)))
    await assert.rejects(ffmpeg(exe, ['-v', 'error', '-protocol_whitelist', 'file', '-i', file, '-map', `0:a:${tones.length}`, '-f', 'null', '-']), /matches no streams/u)
    sources.push({ name, file, sha256: await sha(file), decoded })
  }
  return { executable: exe, version, sources }
}

async function managed(profile, artifact) {
  assert(artifact, 'missing managed artifact')
  assert.match(artifact.contentId, /^[a-f0-9]{64}\.[a-z0-9]+$/u)
  assert.equal(artifact.previewUrl, `hoodmagic-media://workbench/${artifact.contentId}`)
  const file = path.join(profile, 'video-tool/workbench/blobs', artifact.contentId)
  assert.equal(await sha(file), artifact.contentId.split('.')[0], 'content-addressed bytes')
  return file
}

async function splitBoundary(profile, identity, before, split, timeline) {
  const entry = await until('parent admitted', () => entryFor(profile, identity))
  assert.equal(entry.upstream?.nodeId, split)
  assert.equal(entry.render?.nodeId, timeline)
  assert.equal(entry.upstreamDispatched, true)
  assert.notEqual(entry.upstream.operationId, entry.render.operationId)
  const upstream = await until('on-disk original split receipt before adoption', async () => {
    const receipt = (await mediaLog(profile, entry.upstream))?.receipt
    if (!receipt || receipt.state === 'running') return undefined
    assert.equal(receipt.state, 'succeeded', JSON.stringify(receipt))
    return receipt
  })
  const checkPlanned = async () => {
    const recorded = await entryFor(profile, identity)
    assert.deepEqual(recorded, entry, 'observe-only must not mutate the parent journal')
    assert.equal(recorded.lineage, undefined, 'upstream not adopted')
    assert.equal(recorded.renderDispatched, undefined, 'render remains planned')
    assert.equal(await mediaLog(profile, entry.render), undefined, 'no render child receipt exists')
    assert.deepEqual(await operationFiles(profile), [...before, opKey(entry.upstream)].sort())
  }
  await checkPlanned()
  return { entry, upstream, checkPlanned }
}

async function validateRun(profile, exe, graph, branch, receipt, before, name, expectedHz) {
  const { source, split, timeline, output, unused } = branch
  assert.equal(receipt.state, 'succeeded', JSON.stringify(receipt))
  assert.equal(receipt.workflowRun, true)
  assert.equal(receipt.current, true)
  assert.equal(receipt.name, name)
  assert.equal(receipt.nodeId, output)
  assert.equal(receipt.workflowId, graph.id)
  const expected = edgesFor(source, split, timeline, output).map(pair => {
    const edge = hasEdge(graph, pair)
    assert(edge?.id, `missing persisted route: ${pair.join(' ')}`)
    return edge
  })
  assert(hasEdge(graph, [unused.source, 'video', unused.split, 'localMedia']), 'unrelated runnable branch actually persisted')
  const entry = await entryFor(profile, receipt)
  assert.equal(entry.request.action.name, name)
  assert.equal(entry.request.operationId, receipt.operationId)
  assert.equal(entry.upstreamDispatched, true)
  assert.equal(entry.renderDispatched, true)
  assert.equal(entry.upstream.nodeId, split)
  assert.equal(entry.render.nodeId, timeline)
  const keys = await operationFiles(profile)
  assert.deepEqual(keys, [...before, opKey(entry.upstream), opKey(entry.render)].sort(), 'exactly two intended jobs, no unrelated execution')
  const upstream = (await mediaLog(profile, entry.upstream)).receipt
  const render = (await mediaLog(profile, entry.render)).receipt
  assert.equal(upstream.state, 'succeeded')
  assert.equal(upstream.audioStatus, 'extracted')
  assert.equal(render.state, 'succeeded')
  assert.deepEqual(receipt.artifacts, render.artifacts)
  assert.deepEqual(receipt.artifacts.map(artifact => artifact.role), ['video'])
  const seq = graph.nodes.find(node => node.id === timeline).data.sequence
  assert(seq.tracks.every(track => !track.clips.length && !track.cues?.length), 'symbolic bindings are not copied into persisted timeline clips')
  assert.equal(receipt.lineage.graphRevision, graph.revision)
  assert.equal(receipt.lineage.sequenceRevision, seq.revision)
  assert.equal(receipt.lineage.upstreamOperationId, upstream.operationId)
  assert.deepEqual(receipt.lineage, entry.lineage)
  assert.equal(receipt.lineage.inputs.length, 2)
  for (const [index, edge] of expected.slice(1, 3).entries()) {
    const input = receipt.lineage.inputs.find(candidate => candidate.edgeId === edge.id)
    const artifact = upstream.artifacts.find(artifact => artifact.role === (index ? 'audio' : 'video'))
    await managed(profile, artifact)
    assert(input)
    assert.deepEqual({ ...input, durationMs: undefined }, { edgeId: edge.id, sourceNodeId: split, sourcePort: edge.sourceHandle,
      targetTrack: edge.targetHandle, contentId: artifact.contentId, contentHash: artifact.contentId.split('.')[0], durationMs: undefined })
    assert(Math.abs(input.durationMs - 3000) <= 100, `lineage duration: ${input.durationMs}`)
  }
  const silent = await managed(profile, upstream.artifacts.find(artifact => artifact.role === 'video'))
  await ffmpeg(exe, ['-v', 'error', '-protocol_whitelist', 'file', '-i', silent, '-map', '0:v:0', '-f', 'null', '-'])
  await assert.rejects(ffmpeg(exe, ['-v', 'error', '-protocol_whitelist', 'file', '-i', silent, '-map', '0:a:0', '-f', 'null', '-']), /matches no streams/u)
  const audio = await managed(profile, upstream.artifacts.find(artifact => artifact.role === 'audio'))
  const film = await managed(profile, receipt.artifacts[0])
  const { stdout: pixel, stderr: video } = await ffmpeg(exe, ['-protocol_whitelist', 'file', '-i', film, '-map', '0:v:0',
    '-vf', 'scale=1:1,format=rgb24', '-frames:v', '1', '-f', 'rawvideo', 'pipe:1'])
  assert.match(video.toString(), /Video: h264/u)
  assert(pixel.length === 3 && pixel[0] > 200 && pixel[1] < 40 && pixel[2] < 40, `expected red source picture, got ${[...pixel]}`)
  assert(Math.abs(receipt.durationMs - 3000) <= 100)
  return { receipt, entry, keys, upstream, film, pixel: [...pixel], separatedPcm: await pcm(exe, audio, 0, expectedHz),
    renderedPcm: await pcm(exe, film, 0, expectedHz) }
}

async function createModel(profile, getSetup, getInventory, graphOf) {
  const { creativeScenarioReplies } = await import('./creative-harness-e2e-scenario.mjs')
  const state = { calls: [], receipts: [], done: false }
  let pending, steps
  function* flow() {
    const { workflowId, source, unusedSource, timelineSeed } = getSetup()
    const names = ['canvas_read', 'canvas_apply', runTool, readTool]
    const loaded = yield ['native_load_modules', { modules: ['canvas'], toolNames: names }]
    let canvasSchema
    for (const name of names) {
      const schemaHash = loaded.tools.find(tool => tool.name === name)?.schemaHash
      assert(schemaHash, `missing native tool ${name}`)
      let offset = 0, text = ''
      for (;;) {
        const page = yield ['native_schema_read', { toolName: name, schemaType: 'input', expectedSchemaHash: schemaHash, offset, limit: 8_000 }]
        assert.equal(page.schemaHash, schemaHash)
        assert.equal(page.offset, offset)
        text += page.text
        if (!page.hasMore) break
        assert(page.nextOffset > offset)
        offset = page.nextOffset
      }
      const schema = JSON.parse(text)
      assert.equal(schema.type, 'object')
      if (name === 'canvas_apply') canvasSchema = text
      if (name === runTool) assert(schema.properties.name && schema.properties.resumeOperationId, 'named run and explicit write resume advertised')
    }
    const before = yield ['canvas_read', { workflowId }]
    assert.equal(before.id, workflowId)
    assert(before.nodes.some(node => node.id === source))
    assert(before.nodes.some(node => node.id === unusedSource))
    assert(canvasSchema.includes('sequencePicture') && canvasSchema.includes('separatedAudio'), 'symbolic edge schema not yet integrated')
    const recipes = [
      { id: 'local-split', type: 'local_media_recipe', position: { x: 455, y: 80 }, data: { name: 'Agent separation', recipe: { kind: 'separate_av' } } },
      { id: 'local-output', type: 'local_media_recipe', position: { x: 1250, y: 80 }, data: { name: 'Agent film output', recipe: { kind: 'render_sequence', width: 640, height: 360, frameRate: { numerator: 30, denominator: 1 } } } },
      { id: 'local-unused', type: 'local_media_recipe', position: { x: 455, y: 520 }, data: { name: 'Agent unrelated separation', recipe: { kind: 'separate_av' } } },
    ]
    const timeline = timelineSeed || 'local-timeline'
    if (!timelineSeed) recipes.push({ id: timeline, type: 'edit_sequence', position: { x: 840, y: 80 }, data: { name: 'Agent picture/audio timeline', sequence: {
      id: `sequence-${randomUUID()}`, revision: 1, tracks: [{ id: `picture-${randomUUID()}`, kind: 'video', clips: [] }],
    } } })
    const pairs = [...edgesFor(source, 'local-split', timeline, 'local-output'), [unusedSource, 'video', 'local-unused', 'localMedia']]
    const applied = yield ['canvas_apply', { workflowId, expectedGraphRevision: before.revision, operations: [
      { type: 'add_nodes', nodes: recipes },
      { type: 'connect_edges', edges: pairs.map(([sourceNodeId, sourceHandle, targetNodeId, targetHandle], order) => ({
        id: `av-native-edge-${order}`, sourceNodeId, sourceHandle, targetNodeId, targetHandle, order: 0,
      })) },
    ] }]
    assert.notEqual(applied.ok, false, JSON.stringify(applied))
    const graph = yield ['canvas_read', { workflowId }]
    assert(graph.revision > before.revision)
    const branch = { source, timeline: timelineSeed || graph.nodes.find(node => node.type === 'edit_sequence').id,
      split: getRecipe(graph, 'separate_av', 'Agent separation').id, output: getRecipe(graph, 'render_sequence', 'Agent film output').id,
      unused: { source: unusedSource, split: getRecipe(graph, 'separate_av', 'Agent unrelated separation').id } }
    for (const pair of edgesFor(source, branch.split, branch.timeline, branch.output)) assert(hasEdge(graph, pair), `Agent readback: ${pair.join('/')}`)
    const name = 'AV Agent film'
    const target = { workflowId, nodeId: branch.output, expectedGraphRevision: graph.revision }
    const accepted = yield [runTool, { ...target, name }]
    assert.equal(accepted.state, 'running', JSON.stringify(accepted))
    const identity = { workflowId, operationId: accepted.operationId }
    assert(identity.operationId)
    const boundary = yield { wait: () => splitBoundary(profile, identity, getInventory(), branch.split, branch.timeline) }
    for (let count = 0; count < 2; count++) {
      const observed = yield [readTool, identity]
      assert.equal(observed.operationId, identity.operationId)
      assert.equal(observed.state, 'running')
      assert.equal(observed.errorCode, 'workflow_av_resume_required')
      yield { wait: boundary.checkPlanned }
    }
    state.boundary = { planned: boundary.entry, upstream: boundary.upstream, observeOnlyReads: 2 }
    const resumed = yield [runTool, { ...target, resumeOperationId: identity.operationId }]
    assert.equal(resumed.operationId, identity.operationId, 'native write resume must return the original business operation ID')
    yield { wait: () => until('Agent render child terminal on disk', async () => {
      const result = (await mediaLog(profile, boundary.entry.render))?.receipt
      return result && result.state !== 'running' && result
    }, 45_000) }
    const receipt = yield [readTool, identity]
    assert.equal(receipt.operationId, identity.operationId)
    assert.equal(receipt.state, 'succeeded', JSON.stringify(receipt))
    yield { wait: async () => {
      const persisted = await graphOf()
      for (const key of ['id', 'revision', 'nodes', 'edges'])
        assert.deepEqual(persisted[key], graph[key], `native tool and Preload share persisted Canvas ${key}`)
    } }
    state.result = { branch, name, receipt }
  }
  const scenario = {
    async selectCalls({ body, userText, call }) {
      assert(userText.includes(prompt), 'unexpected model turn')
      assert(!body.messages.some(row => Array.isArray(row.content) && row.content.some(part => part.type !== 'text')), 'loopback gets text only')
      assert(!JSON.stringify(body.messages).includes('data:video/'), 'no inline fixture media in model input')
      steps ??= flow()
      let result
      if (pending) {
        const reply = creativeScenarioReplies(body).get(pending.id)
        assert(reply && !reply.isError && !reply.error && !['failed', 'unknown', 'rejected', 'blocked', 'outcome_unknown'].includes(reply.state),
          `${pending.name}: ${JSON.stringify(reply)}`)
        state.receipts.push({ ...pending, reply })
        pending = undefined
        result = reply.result ?? reply
      }
      let step = steps.next(result)
      while (!step.done && step.value.wait) step = steps.next(await step.value.wait())
      if (step.done) { state.done = true; return [] }
      const [name, args] = step.value
      const request = call(name, args)
      pending = { id: request.id, name, args }
      state.calls.push(pending)
      return [request]
    },
    finalText: () => 'I rendered the named AV film from the selected Canvas branch and read back the original job.',
  }
  return { scenario, state }
}

async function run(electron, options) {
  assert.equal(process.platform, 'win32')
  const suiteDirectory = options.suiteDirectory ?? 'canvas-av-workflow'
  const work = path.join(root, 'tmp', suiteDirectory)
  await fs.mkdir(work, { recursive: true })
  const temporary = await fs.mkdtemp(path.join(work, 'run-'))
  let profile = path.join(temporary, 'profile')
  const output = path.join(root, 'output', suiteDirectory, path.basename(temporary))
  await fs.mkdir(profile)
  await fs.mkdir(output, { recursive: true })
  const transport = path.join(temporary, 'deny-provider-transport.json')
  await fs.writeFile(transport, JSON.stringify({ routes: [], captureNativeRequests: true, logPath: path.join(output, 'provider-transport.ndjson') }))
  const mode = options.packaged ? 'Windows unpacked package' : 'Windows Electron developer production build'
  const report = { status: 'Running', mode, command: [process.execPath, ...process.argv.slice(1)], started: new Date().toISOString(),
    profile, output, checks: {}, launches: [], network: [], screenshots: [], model: options.modelLabel ?? 'Pinned OpenCode, native Main tools, scripted loopback text only' }
  const save = () => fs.writeFile(path.join(output, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  let app, page, fixture, model, media, runtime, manual, agent, inventory, manualBranch, initial
  const node = id => page.locator(`.react-flow__node[data-id=${JSON.stringify(id)}]`)
  const button = (where, name) => where.getByRole('button', { name })
  const graphOf = item => page.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), item.itemId)
  const get = ({ workflowId, operationId }) => page.evaluate(id => window.videoTool.getCanvasLocalMedia(id), { workflowId, operationId })
  const completed = id => until('same parent receipt to complete', async () => {
    const receipt = await get(id)
    if (!receipt || receipt.state === 'running') return undefined
    assert.equal(receipt.operationId, id.operationId)
    assert.equal(receipt.state, 'succeeded', JSON.stringify(receipt))
    return receipt
  }, 45_000)
  const capture = async name => {
    if (!page || page.isClosed()) return
    const file = path.join(output, `${name}.png`)
    await page.screenshot({ path: file, timeout: 5000 })
    report.screenshots.push(file)
  }
  const check = async (id, fn, blocked) => {
    const step = report.checks[id] = blocked ? { status: 'Blocked', reason: blocked } : { status: 'Running' }
    if (blocked) return undefined
    await save()
    try { step.evidence = await fn(); step.status = 'Passed'; return step.evidence }
    catch (error) {
      step.status = 'Failed'
      step.error = String(error.stack ?? error)
      await capture(`${id}-failure`).catch(() => {})
      if (page && !page.isClosed()) step.ui = await page.locator('body').innerText({ timeout: 2000 }).catch(() => undefined)
      return undefined
    } finally { await save() }
  }
  const developerApp = options.appDir ?? appRoot
  const packagedApp = path.join(appRoot, 'release/win-unpacked')
  const exe = options.packaged ? path.join(packagedApp, 'HoodMagic.exe') : appRequire('electron')
  const launch = async (nextProfile = profile) => {
    assert(!app, 'close the current App before switching profiles')
    assert.equal(path.dirname(nextProfile), temporary, 'profile belongs to this isolated run')
    profile = nextProfile
    await fs.mkdir(profile, { recursive: true })
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:ELECTRON_|HOODMAGIC_|OPENCODE_|NODE_OPTIONS$|(?:HTTP|HTTPS|ALL)_PROXY$)/iu.test(key)))
    env.HOODMAGIC_PROVIDER_CHAIN_FIXTURE = transport
    if (runtime && fixture) Object.assign(env, { HOODMAGIC_OPENCODE_EXE: runtime.executable, HOODMAGIC_CREATIVE_FIXTURE_URL: fixture.origin })
    const args = [...(options.packaged ? [] : [developerApp]), `--user-data-dir=${profile}`, '--provider-chain-test', '--use-angle=d3d11-warp', '--no-proxy-server']
    app = await electron.launch({ executablePath: exe, cwd: root, env, timeout: 45_000, args })
    const info = await app.evaluate(({ app: electronApp, session, screen }, fixtureOrigin) => {
      const events = globalThis.__avNetwork = []
      session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (request, callback) => {
        events.push({ source: 'renderer', origin: new URL(request.url).origin, method: request.method, scope: 'blocked-renderer' })
        callback({ cancel: true })
      })
      process.getBuiltinModule('diagnostics_channel').channel('undici:request:create').subscribe(({ request }) => {
        const origin = String(request.origin)
        events.push({ source: 'Main', origin, method: request.method,
          scope: origin === fixtureOrigin ? 'text-fixture' : /^http:\/\/127\.0\.0\.1:\d+$/u.test(origin) ? 'runtime-loopback' : 'unexpected' })
      })
      return { pid: process.pid, profile: electronApp.getPath('userData'), isPackaged: electronApp.isPackaged, executable: process.execPath,
        appPath: electronApp.getAppPath(), electron: process.versions.electron, area: screen.getPrimaryDisplay().workAreaSize }
    }, fixture?.origin)
    report.launches.push({ ...info, args })
    assert.equal(path.resolve(info.profile).toLowerCase(), profile.toLowerCase())
    assert.equal(info.isPackaged, options.packaged)
    assert(!report.launches.slice(0, -1).some(prior => prior.pid === info.pid), 'new real process on reopen')
    page = await until('native renderer', () => app.windows().find(window => /\/renderer\/index\.html/u.test(window.url())), 45_000)
    page.setDefaultTimeout(12_000)
    await page.locator('.app-settings-button').waitFor()
    await (await app.browserWindow(page)).evaluate((win, area) => {
      win.setSize(Math.min(1520, area.width), Math.min(980, area.height)); win.show(); win.focus()
    }, info.area)
    return info
  }
  async function close(force = false) {
    if (!app) return
    const current = app
    const child = current.process()
    const observation = report.launches.at(-1)
    try {
      report.network.push(...await current.evaluate(() => globalThis.__avNetwork ?? []).catch(() => []))
    } finally {
      try {
        if (force) {
          const { stdout } = await exec(path.join(process.env.SystemRoot, 'System32/taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 12_000 })
          observation.taskkill = stdout.trim()
        } else await current.close()
        await until('Electron PID exited', () => child.exitCode !== null || child.signalCode !== null)
        observation.exit = { code: child.exitCode, signal: child.signalCode, forced: force }
        if (!force) assert.equal(child.exitCode, 0, 'graceful cold shutdown')
      } finally { app = undefined; page = undefined }
    }
  }
  const creative = async request => {
    const response = await page.evaluate(input => window.videoTool.creative(input), request)
    assert(!response.error, JSON.stringify(response.error))
    return response.result
  }
  const apply = (graph, operations) => page.evaluate(input => window.videoTool.applyCanvasCommand(input), {
    workflowId: graph.id, expectedGraphRevision: graph.revision, commandId: randomUUID(), operations,
  }).then(receipt => { assert(receipt.ok, JSON.stringify(receipt)); return receipt })
  async function open(item) {
    await page.evaluate(id => window.videoTool.setActiveWorkspaceItem(id), item.itemId)
    await page.reload()
    const workbench = button(page, /^(Workbench|工作台)$/u).first()
    if (!await node(item.source).isVisible() && await workbench.isVisible()) await workbench.click()
    await node(item.source).waitFor()
  }
  async function stage(title, seedTimeline = false) {
    const { projectId, sessionId } = await creative({ type: 'createProject', operationId: randomUUID(), title, creationMode: 'mixed' })
    const { workspaceItemId: itemId } = await creative({ type: 'createTask', operationId: randomUUID(), projectId, sessionId, title, kind: 'canvas' })
    const item = { itemId, sessionId, projectId }
    const graph = await graphOf(item)
    assert.equal(graph.nodes.length, 0)
    const nodes = []
    const originals = []
    for (const [index, fixtureSource] of media.sources.entries()) {
      const asset = await page.evaluate(async ({ name, base64 }) => {
        const { asset } = await window.videoTool.uploadLocalAssetFile({ targetLibrary: 'local', assetType: 'Video',
          fileName: `${name}.mp4`, name, mimeType: 'video/mp4', bytes: Uint8Array.from(atob(base64), char => char.charCodeAt(0)).buffer })
        return asset
      }, { name: fixtureSource.name, base64: (await fs.readFile(fixtureSource.file)).toString('base64') })
      assert.match(asset.id, /^[\w-]+$/u)
      const file = path.join(profile, 'video-tool/local-assets', `${asset.id}.mp4`)
      assert.equal(await sha(file), fixtureSource.sha256)
      originals.push({ assetId: asset.id, file, sha256: fixtureSource.sha256 })
      nodes.push({ id: `av-source-${index}`, type: 'video_asset', position: { x: 80, y: 80 + index * 460 },
        data: { assetId: asset.id, assetUrl: asset.assetUrl, name: asset.name, status: 'Active', namespace: 'public' } })
    }
    if (seedTimeline) nodes.push({ id: 'av-empty-seed', type: 'edit_sequence', position: { x: 850, y: 80 }, data: { name: 'AV empty timeline scaffold', sequence: {
      id: `sequence-${randomUUID()}`, revision: 1, tracks: [{ id: `picture-${randomUUID()}`, kind: 'video', clips: [] }],
    } } })
    await apply(graph, [{ type: 'add_nodes', nodes }])
    const saved = await graphOf(item)
    const [source, unusedSource] = originals.map(({ assetId }) => saved.nodes.find(candidate => candidate.data.assetId === assetId).id)
    Object.assign(item, { workflowId: saved.id, source, unusedSource, originals, timelineSeed: saved.nodes.find(candidate => candidate.type === 'edit_sequence')?.id })
    assert.deepEqual(saved.edges, [])
    await open(item)
    return item
  }
  const fit = async () => {
    await button(page, /^(Fit View|适应视图)$/iu).click()
    // The production Fit View control animates; don't measure at two different transforms.
    await page.locator('.react-flow__viewport').evaluate(element => new Promise(resolve => {
      let previous = '', stable = 0, frames = 0
      function frame() {
        const transform = getComputedStyle(element).transform
        stable = transform === previous ? stable + 1 : 0
        previous = transform
        if (++frames > 90 || stable >= 5) resolve()
        else requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    }))
  }
  const after = (item, revision, label, match) => until(label, async () => {
    const graph = await graphOf(item)
    return graph.revision > revision && match(graph)
  })
  async function addSplit(item, source) {
    const before = await graphOf(item)
    await fit()
    await node(source).click()
    await button(page, /^(Local media|本地媒体处理)$/u).click()
    const dialog = page.getByRole('dialog', { name: /^(Local media|本地媒体处理)$/u })
    await dialog.getByLabel(/^(Operation|操作)$/u).click()
    await page.getByRole('option', { name: /^(Separate audio and video|分离音画)$/u }).click()
    await button(dialog, /^(Add recipe node|添加配方节点)$/u).click()
    return after(item, before.revision, 'UI saved separation and video source edge', graph => {
      const edge = graph.edges.find(edge => edge.sourceNodeId === source && edge.sourceHandle === 'video' && edge.targetHandle === 'localMedia')
      return edge && graph.nodes.find(node => node.id === edge.targetNodeId && node.data.recipe?.kind === 'separate_av')
    })
  }
  async function drag(item, pair) {
    const before = await graphOf(item)
    const [from, out, to, input] = pair
    const point = async locator => {
      await locator.waitFor()
      let debug
      return until(`reachable ${await locator.getAttribute('data-handleid')} handle`, async () => {
        debug = await locator.evaluate(element => {
          const { x, y, width, height } = element.getBoundingClientRect()
          const point = { x: x + width / 2, y: y + height / 2 }
          const hit = document.elementFromPoint(point.x, point.y)
          return { point, reachable: element.contains(hit), hit: hit?.outerHTML.slice(0, 300), element: element.outerHTML }
        })
        return debug.reachable && debug.point
      }, 2500).catch(error => { throw Error(`${error.message}: ${JSON.stringify(debug)}`) })
    }
    await fit()
    const a = await point(node(from).locator(`.react-flow__handle.source[data-handleid=${JSON.stringify(out)}]`))
    const b = await point(node(to).locator(`.react-flow__handle.target[data-handleid=${JSON.stringify(input)}]`))
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    try { await page.mouse.move(b.x, b.y, { steps: 24 }) } finally { await page.mouse.up() }
    return after(item, before.revision, `UI persisted ${out} -> ${input}`, graph => hasEdge(graph, pair))
  }
  async function addTimeline(item) {
    await fit()
    const before = await graphOf(item)
    const pane = page.locator('.react-flow__pane')
    const location = await pane.evaluate(element => {
      const rect = element.getBoundingClientRect()
      for (const x of [.82, .75, .91, .66, .57, .42]) for (const y of [.34, .44, .22, .58, .70]) {
        const point = { x: rect.x + x * rect.width, y: rect.y + y * rect.height }
        if (document.elementFromPoint(point.x, point.y) === element) return point
      }
    })
    assert(location, 'usable Canvas background point')
    await page.mouse.click(location.x, location.y, { button: 'right' })
    await page.getByRole('menuitem', { name: /^(Timeline node|时间轴节点)$/u }).click()
    return after(item, before.revision, 'UI persisted blank timeline', graph => graph.nodes.find(node => node.type === 'edit_sequence'))
  }
  async function buildManually(item) {
    const before = await operationFiles(profile)
    const split = await addSplit(item, item.source)
    const unused = await addSplit(item, item.unusedSource)
    const timeline = await addTimeline(item)
    await drag(item, [split.id, 'silentVideo', timeline.id, 'sequencePicture'])
    await drag(item, [split.id, 'separatedAudio', timeline.id, 'sequenceAudio'])
    await button(node(timeline.id), /^(Open timeline:|打开时间轴：)/u).click()
    const editor = page.locator('.canvas-sequence-editor')
    await editor.waitFor()
    const routed = await graphOf(item)
    await button(editor, /^(Add film output|添加成片输出)$/u).click()
    const outputNode = await after(item, routed.revision, 'UI persisted render recipe and sequence edge', graph => getRecipe(graph, 'render_sequence'))
    const closeTimeline = button(editor, /^(Close timeline|关闭时间轴)$/u)
    if (await closeTimeline.isVisible()) await closeTimeline.click()
    await fit()
    const graph = await graphOf(item)
    const branch = { source: item.source, split: split.id, timeline: timeline.id, output: outputNode.id,
      unused: { source: item.unusedSource, split: unused.id } }
    assert.equal(graph.edges.length, 5)
    for (const pair of edgesFor(branch.source, branch.split, branch.timeline, branch.output)) {
      const edge = hasEdge(graph, pair)
      assert(edge, `real UI graph edge ${pair.join('/')}`)
      await page.getByTestId(`rf__edge-${edge.id}`).waitFor({ state: 'attached' })
    }
    assert.deepEqual(await operationFiles(profile), before, 'UI graph construction did not render')
    await capture('01-manual-graph')
    return { graph, branch }
  }
  async function showJobs(nodeId) {
    await fit()
    const toggle = button(node(nodeId), /^(Jobs|任务)$/u)
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
    const controls = node(nodeId).locator('.canvas-local-media-recipe__jobs')
    await controls.waitFor()
    await fit()
    return controls
  }
  async function clickFilm(label, shot) {
    const graph = await graphOf(manual)
    const before = await operationFiles(profile)
    const prior = (await avLog(profile, graph.id))?.entries ?? []
    const jobs = await showJobs(manualBranch.output)
    await jobs.getByLabel(/^(Film name \(optional\)|成片名称（可选）)$/u).fill(label)
    await button(jobs, /^(Render film|渲染成片)$/u).click()
    const entry = await until('named run admitted by the real UI', async () => {
      const entries = (await avLog(profile, graph.id))?.entries ?? []
      if (entries.length === prior.length) return undefined
      assert.equal(entries.length, prior.length + 1, 'UI added exactly one parent run')
      assert.deepEqual(entries.slice(0, -1), prior, 'earlier parent entries are immutable')
      return entries.at(-1)
    })
    assert.equal(entry.name, label)
    assert.equal(entry.request.nodeId, manualBranch.output)
    // No harness get until the *UI's own* polling adopts and finishes the render.
    await until('UI alone completed the render child', async () => {
      const receipt = (await mediaLog(profile, entry.render))?.receipt
      if (!receipt || receipt.state === 'running') return undefined
      assert.equal(receipt.state, 'succeeded', JSON.stringify(receipt))
      return receipt
    }, 45_000)
    await jobs.getByRole('status').filter({ hasText: /Film ready|成片已就绪/u }).filter({ hasText: label }).waitFor()
    const receipt = await get(entry.request)
    assert.equal(receipt.operationId, entry.request.operationId)
    assert.deepEqual(await graphOf(manual), graph, 'local run does not rewrite Canvas')
    await capture(shot)
    return validateRun(profile, media.executable, graph, manualBranch, receipt, before, label, label === 'AV Manual track two' ? 880 : 440)
  }
  async function verifyOriginals(item) {
    for (const original of item.originals) assert.equal(await sha(original.file), original.sha256, 'managed imported original unchanged')
    for (const source of media.sources) assert.equal(await sha(source.file), source.sha256, 'fixture unchanged')
  }
  const listFilms = target => page.evaluate(async ({ workflowId, nodeId }) => window.videoTool.listCanvasAvFilms?.({ workflowId, nodeId }), target)
  const oldReceipts = async (previous, current) => {
    assert.notEqual(previous.receipt.operationId, current.receipt.operationId)
    assert.notEqual(previous.receipt.lineage.upstreamOperationId, current.receipt.lineage.upstreamOperationId)
    assert.notEqual(previous.receipt.artifacts[0].contentId, current.receipt.artifacts[0].contentId)
    const oldReceipt = await get(previous.receipt)
    assert.deepEqual(oldReceipt, { ...previous.receipt, current: false }, 'original operation, artifact and frozen lineage are readable unchanged')
    assert.deepEqual(await pcm(media.executable, previous.film, 0, 440), previous.renderedPcm)
    assert.notEqual(previous.renderedPcm.sha256, current.renderedPcm.sha256)
    assert.notEqual(previous.separatedPcm.sha256, current.separatedPcm.sha256)
    const films = await listFilms({ workflowId: previous.receipt.workflowId, nodeId: manualBranch.output })
    if (films) {
      const byId = id => films.find(film => film.operationId === id)
      assert.deepEqual(byId(previous.receipt.operationId), { ...oldReceipt, ownedByHuman: true })
      assert.deepEqual(byId(current.receipt.operationId), { ...current.receipt, ownedByHuman: true })
    }
    return { oldReceipt, films }
  }
  const exerciseStandardAv = async launched => {
    const setup = await check('04-stage-manual-local-originals', async () => (manual = await stage('AV manual Canvas')), !launched && 'App launch failed')
    const authored = await check('05-manual-ui-build', async () => {
      const data = await buildManually(manual)
      manualBranch = data.branch
      return data
    }, !setup && 'Manual Canvas unavailable')
    initial = await check('06-manual-ui-run-only-named-output', () => clickFilm('AV Manual track one', '02-manual-film'), !authored && 'Manual graph not authored')
    await check('07-ui-export-original-mp4', async () => {
      const jobs = await showJobs(manualBranch.output)
      const exportButton = button(jobs, /^(Export film|导出成片)$/u).first()
      const destination = path.join(output, 'manual-film.mp4')
      // Only simulate the OS user's chosen destination, not the Main export/file copy.
      await app.evaluate(({ dialog }, selectedPath) => {
        const original = dialog.showSaveDialog
        dialog.showSaveDialog = async (...args) => {
          dialog.showSaveDialog = original
          globalThis.__avExportDialog = args.at(-1)
          return { canceled: false, filePath: selectedPath }
        }
      }, destination)
      await exportButton.click()
      await jobs.getByRole('status').filter({ hasText: /^(Film exported\.|成片已导出。)$/u }).waitFor()
      const opts = await app.evaluate(() => globalThis.__avExportDialog)
      assert.equal(path.basename(opts.defaultPath), 'AV Manual track one.mp4')
      const digest = await sha(destination)
      assert.equal(digest, initial.receipt.artifacts[0].contentId.split('.')[0])
      return { destination, sha256: digest, dialogDefaultPath: opts.defaultPath }
    }, !initial && 'Manual film unavailable')
    await check('08-force-kill-before-adoption-and-resume-original', async () => {
      const graph = await graphOf(manual)
      const prior = await operationFiles(profile)
      const parents = (await avLog(profile, graph.id)).entries.length
      const name = 'AV Crash recovery'
      const identity = { workflowId: graph.id, operationId: randomUUID() }
      const accepted = await page.evaluate(request => window.videoTool.startCanvasLocalMedia(request), { ...identity,
        nodeId: manualBranch.output, expectedGraphRevision: graph.revision, action: { kind: 'run_recipe', name } })
      assert.equal(accepted.operationId, identity.operationId)
      assert.equal(accepted.state, 'running')
      // A fresh ID never enters the renderer job hook/localStorage; independently prove no adoption on disk.
      const boundary = await splitBoundary(profile, identity, prior, manualBranch.split, manualBranch.timeline)
      const priorPid = app.process().pid
      await close(true)
      await boundary.checkPlanned()
      await launch()
      await open(manual)
      assert.deepEqual(await graphOf(manual), graph, 'persisted graph after actual crash and reopen')
      await boundary.checkPlanned()
      // Only this trusted IPC observation may dispatch the still-unattempted render.
      const receipt = await completed(identity)
      const result = await validateRun(profile, media.executable, graph, manualBranch, receipt, prior, name, 440)
      assert.equal(result.entry.upstream.operationId, boundary.entry.upstream.operationId)
      assert.equal(result.entry.render.operationId, boundary.entry.render.operationId)
      assert.deepEqual(result.upstream, boundary.upstream, 'original upstream was not dispatched twice')
      assert.equal((await avLog(profile, graph.id)).entries.length, parents + 1)
      return { ...result, killedPid: priorPid, resumedPid: app.process().pid, beforeKill: { planned: boundary.entry, upstream: boundary.upstream } }
    }, !initial && 'Manual film unavailable')
    await check('09-ui-edit-audio-stream-old-vs-new-pcm-and-cold-history', async () => {
      const before = await graphOf(manual)
      const keys = await operationFiles(profile)
      const jobs = await showJobs(manualBranch.split)
      await button(jobs, /^(Settings|参数)$/u).click()
      const dialog = page.getByRole('dialog', { name: /^(Recipe settings|配方参数)$/u })
      const track = dialog.getByLabel(/^(Audio track number|音轨编号)$/u)
      assert.equal(await track.inputValue(), '1')
      await track.fill('2')
      await button(dialog, /^(Save recipe|保存配方)$/u).click()
      await dialog.waitFor({ state: 'hidden' })
      const edited = await after(manual, before.revision, 'UI saved zero-based stream index 1', graph =>
        graph.nodes.find(node => node.id === manualBranch.split)?.data.recipe.audioStreamIndex === 1 && graph)
      assert.deepEqual(edited.edges, before.edges)
      assert.deepEqual(await operationFiles(profile), keys, 'parameter edit does not execute media')
      const fresh = await clickFilm('AV Manual track two', '03-manual-film-track-two')
      await close()
      await launch()
      await open(manual)
      assert.deepEqual(await graphOf(manual), edited)
      assert.deepEqual(await get(fresh.receipt), fresh.receipt, 'same new output after graceful process restart')
      assert.deepEqual(await operationFiles(profile), fresh.keys, 'reopen did not rerun effects')
      await verifyOriginals(manual)
      const history = await oldReceipts(initial, fresh)
      await showJobs(manualBranch.output)
      await capture('04-manual-cold-history')
      return { original: initial.receipt, originalPcm: initial.renderedPcm, fresh, ...history }
    }, !initial || !app ? 'Manual film or running App unavailable' : undefined)
    await check('10-agent-build-native-run-and-observe-only-explicit-resume', async () => {
      agent = await stage('AV Agent Canvas', options.seedAgentTimeline)
      inventory = await operationFiles(profile)
      await page.locator('.creative-canvas-dock-toggle').click()
      const composer = page.locator(`[data-testid=creative-composer][data-session-id=${JSON.stringify(agent.sessionId)}]`)
      await composer.waitFor()
      await fit()
      const selection = [agent.source, agent.unusedSource, ...(agent.timelineSeed ? [agent.timelineSeed] : [])]
      for (const [index, id] of selection.entries()) {
        const element = node(id)
        const content = element.locator('[data-canvas-node-interaction-region=content]')
        await (await content.count() ? content : element.locator('.workflow-node-title')).click({ modifiers: index ? ['Control'] : [] })
      }
      assert.deepEqual(await page.locator('.react-flow__node.selected').evaluateAll(nodes => nodes.map(node => node.dataset.id).sort()), [...selection].sort())
      await button(page, new RegExp(`^(Attach selected nodes \\(${selection.length}\\)|附加选中节点（${selection.length}）)$`, 'u')).click()
      await until('attached precise Canvas selection', async () => await composer.locator('.creative-input-reference:visible').count() === selection.length)
      await composer.locator('textarea').fill(prompt)
      await button(composer, /^(Send|发送)$/u).click()
      await until('real Agent, native tool receipts and final persisted reply', async () => {
        if (fixture.diagnostics.firstError) throw Error(JSON.stringify(fixture.diagnostics.firstError))
        if (model.state.done) {
          const messages = await creative({ type: 'sessionMessages', sessionId: agent.sessionId, limit: 40 })
          if (messages.items.some(row => row.role === 'assistant' && row.status === 'completed')) return true
        }
        const { run } = await creative({ type: 'readiness', sessionId: agent.sessionId })
        assert(!['failed', 'failed_before_submit', 'reconciliation_required', 'waiting_user'].includes(run.state), JSON.stringify(run))
        return false
      }, 120_000)
      const graph = await graphOf(agent)
      const { branch, name, receipt } = model.state.result
      const result = await validateRun(profile, media.executable, graph, branch, receipt, inventory, name, 440)
      await verifyOriginals(agent)
      await page.locator('.creative-canvas-dock-toggle').click()
      await fit()
      await capture('05-agent-built-graph')
      await close()
      await launch()
      await open(agent)
      assert.deepEqual(await graphOf(agent), graph)
      assert.deepEqual(await operationFiles(profile), result.keys)
      const films = await listFilms({ workflowId: graph.id, nodeId: branch.output })
      if (films) assert.deepEqual(films.find(film => film.operationId === receipt.operationId), receipt, 'Agent history is readable after cold reopen without human ownership')
      assert.equal(await get(receipt), undefined, 'trusted human get must not take ownership of an Agent operation')
      return { ...result, seededEmptyTimeline: agent.timelineSeed, coldHistory: films, observeOnly: model.state.boundary }
    }, !launched || !app ? 'App unavailable' : undefined)
  }
  try {
    media = await check('01-local-fixtures', () => createFixtures(temporary, options.fixtureOptions))
    if (!options.noModel) runtime = await check('02-pinned-opencode', () => prepareRuntime(root, temporary, appRequire, options.archive))
    const launched = await check('03-launch-real-windows-app', async () => {
      const base = options.packaged ? path.join(packagedApp, 'resources') : path.join(developerApp, 'out')
      const files = options.packaged ? ['app.asar'] : ['main/index.js', 'preload/index.cjs', 'renderer/index.html',
        ...(await fs.readdir(path.join(base, 'renderer/assets'))).map(file => `renderer/assets/${file}`)]
      report.build = Object.fromEntries(await Promise.all(files.map(async file => [file, await sha(path.join(base, file))])))
      report.build[exe] = await sha(exe)
      if (!options.noModel) {
        model = await (options.createModel ?? (() => createModel(profile, () => agent, () => inventory, () => graphOf(agent))))()
        const { startCreativeHarnessFixture } = await import('./creative-harness-fixture.mjs')
        fixture = await startCreativeHarnessFixture({ outputDirectory: output, scenario: model.scenario, delayMs: 1 })
      }
      const info = await launch()
      if (fixture) {
        const settings = await creative({ type: 'settings' })
        await creative({ type: 'saveSettings', operationId: randomUUID(), expectedRevision: settings.revision,
          settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy: 'automatic' } })
      }
      return info
    }, !media || (!options.noModel && !runtime) ? 'FFmpeg or local runtime prerequisite failed' : undefined)
    if (options.exercise) {
      await options.exercise({ launched, check, report, output, media, model,
        get profile() { return profile },
        get page() { return page }, get app() { return app }, get fixture() { return fixture },
        launch, close, open, stage, apply, graphOf, after, fit, node, addSplit, addTimeline, drag,
        showJobs, get, creative, capture, verifyOriginals })
    } else await exerciseStandardAv(launched)
  } catch (error) {
    report.harnessError = String(error.stack ?? error)
    await capture('harness-failure').catch(() => {})
  } finally {
    try { await close() } catch (error) { report.closeError = String(error.stack ?? error) }
    if (model) report.modelEvidence = model.state
    if (fixture) { report.loopback = fixture.diagnostics; await fixture.close() }
    await check('11-no-remote-provider-or-routing', async () => {
      assert.deepEqual(report.network.filter(event => !['text-fixture', 'runtime-loopback'].includes(event.scope)), [])
      const file = path.join(output, 'provider-transport.ndjson')
      const records = await fs.readFile(file, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error })
      assert.equal(records.trim(), '', 'unexpected use of provider-chain transport')
      return { requests: report.network.length, origins: [...new Set(report.network.map(event => event.origin))], providerRequests: 0 }
    }, !report.launches.length && 'Application did not launch')
    report.status = !report.closeError && !report.harnessError && Object.values(report.checks).every(check => check.status === 'Passed') ? 'Passed' : 'Incomplete'
    if (options.seedAgentTimeline) report.agentScope = 'Source assets and empty timeline scaffold are seeded; native tools still build recipes, all edges, and run the film.'
    report.finished = new Date().toISOString()
    await save()
  }
  return report
}

module.exports = { run, createFixtures, ffmpeg, pcm, managed, mediaLog, opKey, until }

if (require.main === module) {
  const args = process.argv.slice(2)
  const flag = name => args.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
  const on = name => args.includes(`--${name}`)
  if (on('help')) {
    console.log('node scripts/canvas-av-workflow-app-acceptance.cjs [--app-dir=<built developer app> | --packaged] [--playwright-module=<path>] [--opencode-archive=<pinned local zip>] [--seed-agent-timeline]')
  } else {
    const packaged = on('packaged'), appDir = flag('app-dir'), playwright = flag('playwright-module')
    assert(!(packaged && appDir), 'Choose developer or packaged Electron')
    const { _electron } = require(playwright ? path.resolve(playwright) : 'playwright')
    run(_electron, { packaged, appDir: appDir && path.resolve(appDir), archive: flag('opencode-archive'), seedAgentTimeline: on('seed-agent-timeline') }).then(report => {
      console.log(JSON.stringify({ status: report.status, output: report.output, checks: Object.fromEntries(Object.entries(report.checks)
        .map(([name, check]) => [name, { status: check.status, error: check.error, reason: check.reason }])), closeError: report.closeError }, null, 2))
      process.exitCode = report.status === 'Passed' ? 0 : 1
    }).catch(error => { console.error(error); process.exitCode = 1 })
  }
}
