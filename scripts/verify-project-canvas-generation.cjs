'use strict'
// Run from repo root with a current development build. No build or production network fallback.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { randomUUID, createHash } = require('node:crypto')
const fs = require('node:fs')
const { inspectorPort } = require('./project-canvas-fixtures/inspector-port.cjs')
const path = require('node:path')
const { connect, wait } = require('./media-in-app-editing/electron-driver.cjs')
const { reopen, save } = require('./project-canvas-fixtures/reopen.cjs')
const { prepare, install } = require('./project-canvas-fixtures/provider.cjs')
const root = path.resolve(__dirname, '..'), applicationRoot = path.join(root, 'apps/video-tool')
const exe = require('node:module').createRequire(path.join(applicationRoot, 'package.json'))('electron')
const base = path.join(root, 'tmp/project-canvas')
fs.mkdirSync(base, { recursive: true })
const temporary = fs.mkdtempSync(path.join(base, 'generation-'))
const output = path.join(root, 'output/project-canvas', path.basename(temporary))
fs.mkdirSync(output, { recursive: true })
const requestLog = path.join(output, 'requests.jsonl'), fixtureFile = path.join(temporary, 'offline.json')
const report = { status: 'Failed', scenarios: [], stage: 'launch', realAPI: 'Unrun' }
const requests = () => !fs.existsSync(requestLog) ? [] : fs.readFileSync(requestLog, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
const card = r => `[data-canvas-intent="${r.operationId}"][data-node-id="${r.nodeId}"]`
const passed = label => { report.scenarios.push(label); console.log('Passed:', label) }

async function scenario(driver) {
  await wait(() => driver.evaluate(() => window.videoTool?.projectFileWindow && !!document.querySelector('.creative-intent-tools')), 'project assistant')
  const snapshot = () => driver.evaluate(async () => (await window.videoTool.creative({ type: 'snapshot' })).snapshot)
  const initial = await snapshot()
  assert.equal(initial.projects.length, 1); assert.equal(initial.sessions.length, 1)
  assert.deepEqual(initial.tasks.map(item => item.value.taskKind), ['canvas'])
  const scope = { projectId: initial.projects[0].id, sessionId: initial.sessions[0].id, boardId: initial.tasks[0].value.workspaceItemId }
  assert.equal(initial.tasks[0].value.sessionId, scope.sessionId)
  const graph = () => driver.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), scope.boardId)
  const empty = await graph()
  report.scope = scope; report.workflowId = empty.id
  assert.equal(empty.nodes.length, 0)
  const list = () => driver.evaluate(async scope => (await window.videoTool.creative({ ...scope, type: 'canvasIntent', action: 'list' })).result.receipts, scope)
  assert.deepEqual(await list(), [])
  passed('One project, primary session, empty main board, no Chat')
  async function generate(kind, prompt, source) {
    report.stage = `${kind} admission`
    const model = await driver.evaluate(install, kind, scope.projectId)
    passed(`${model.upstreamModel} installed and verified as Canvas default`)
    report.stage = `${kind} prepare`
    await driver.click('.creative-composer textarea'); await driver.key('A', ['control']); await driver.type(prompt)
    await wait(() => driver.evaluate(prompt => document.querySelector('.creative-composer textarea').value === prompt, prompt), 'composer text')
    if (source) await driver.click(`${card(source)} button`, ['用此图生视频', 'Use image for video'])
    else await driver.click('.creative-intent-tools button', ['生图', 'Generate image'])
    const draft = await wait(async () => {
      const error = await driver.evaluate(() => document.querySelector('.creative-intent-tools [role=alert]')?.textContent)
      if (error) throw Error(error)
      return (await list()).find(r => r.kind === kind)
    }, `${kind} prepared`)
    assert.equal(draft.state, 'ready', JSON.stringify(draft.diagnostics)); assert.ok(draft.fingerprint)
    assert.equal(draft.workflowId, empty.id); assert.equal(draft.prompt, prompt)
    for (const [key, id] of Object.entries(scope)) assert.equal(draft[key], id)
    assert.deepEqual(draft.sourceNodeIds, source ? [source.nodeId] : [])
    const prepared = await graph()
    assert.equal(prepared.nodes.find(n => n.id === draft.nodeId)?.data.modelConfigId, model.modelConfigId)
    if (source) {
      assert.equal(draft.videoMode, 'reference')
      const edge = prepared.edges.find(e => e.sourceNodeId === source.nodeId && e.targetNodeId === draft.nodeId)
      assert.equal(edge?.targetHandle, 'referenceImages'); assert.equal(edge.binding.mode, 'pinned')
      assert.equal(edge.binding.runId, source.runId); assert.equal(edge.binding.artifactId, source.outputRefs[0].artifactId)
    }
    assert.equal(requests().length, source ? 1 : 0, 'prepare cannot upload or submit')
    passed(`${kind} ready on original board before confirmation`)
    report.stage = `${kind} confirm`
    await driver.click(`${card(draft)} [data-confirm-intent]`)
    // Main journals unknown before dispatch. Wait for the UI write to settle; never retry on an unknown receipt.
    await wait(() => driver.evaluate(() => document.querySelector('.creative-intent-tools')?.getAttribute('aria-busy') === 'false'), 'confirmation finished')
    const result = await wait(async () => {
      const current = (await list()).find(r => r.operationId === draft.operationId)
      if (!current) throw Error('Intent disappeared')
      if (['rejected','failed','cancelled','unknown'].includes(current.state)) throw Error(`${current.state}: ${JSON.stringify(current.diagnostics)}`)
      return current.state === 'succeeded' && current
    }, `${kind} result`, 60000)
    assert.equal(result.nodeId, draft.nodeId); assert.equal(result.outputRefs.length, 1)
    assert.ok(result.runId); assert.equal(result.outputRefs[0].runId, result.runId)
    report[kind] = { prompt, sha256: kind === 'image' ? report.sourceSha256 : report.videoSha256, nodeId: result.nodeId, runId: result.runId, artifactId: result.outputRefs[0].artifactId, model: model.upstreamModel }
    const replay = await driver.evaluate(async input => (await window.videoTool.creative(input)).result.receipts,
      { ...scope, type: 'canvasIntent', action: 'confirm', operationId: draft.operationId, fingerprint: draft.fingerprint })
    assert.equal(replay.find(r => r.operationId === draft.operationId)?.runId, result.runId)
    const posts = requests().filter(r => r.method === 'POST' && r.model === model.upstreamModel)
    assert.equal(posts.length, 1); assert.equal(posts[0].matched, true)
    if (source) {
      const reference = posts[0].nativeBody.content.find(c => c.type === 'image_url' && c.role === 'reference_image')
      const url = new URL(reference.image_url.url)
      assert.equal(url.hostname, 'storage.provider-chain.invalid')
      assert.equal(path.posix.basename(url.pathname), `${report.sourceSha256}.png`)
      assert.equal(posts[0].nativeBody.content.find(c => c.type === 'text')?.text, prompt)
      assert.equal(requests().filter(r => r.method === 'PUT' && r.mimeType === 'image/png').length, 1)
    } else assert.equal(posts[0].nativeBody.prompt, prompt)
    passed(`${kind} succeeded, verified original result and idempotent confirm`)
    report.stage = `${kind} card`
    await wait(() => driver.evaluate((selector, kind) => {
      const el = document.querySelector(selector)?.querySelector(kind === 'image' ? 'img' : 'video')
      el?.scrollIntoView({ block: 'nearest' })
      return !!document.querySelector('.creative-composer textarea')?.getClientRects().length && !!el && (kind === 'image' ? el.naturalWidth > 0 : el.videoWidth > 0)
    }, `${card(result)}[data-run-id="${result.runId}"]`, kind), `${kind} card loads media without Canvas`)
    await driver.capture(`assistant-${kind}`)
    passed(`${kind} card decoded media in assistant`)
    return result
  }
  const image = await generate('image', 'golden circle')
  const video = await generate('video', 'slow pan', image)
  report.stage = 'locate video'
  await driver.click(`${card(video)} button`, ['在画板定位', 'Show on canvas'])
  await wait(() => driver.evaluate((scope, video) => {
    const board = document.querySelector('.canvas-workbench')
    const node = board?.querySelector(`.react-flow__node.selected[data-id="${video.nodeId}"]`)
    if (!node || board.dataset.workspaceId !== scope.boardId || board.dataset.workflowId !== video.workflowId) return false
    const rect = node.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 && rect.left < innerWidth && rect.top < innerHeight
  }, scope, video), 'original video selected on original board')
  await driver.capture('canvas-located')
  assert.deepEqual((await snapshot()).tasks.map(t => t.value.taskKind), ['canvas'])
  assert.equal((await graph()).nodes.length, 2)
  assert.equal(requests().filter(r => r.method === 'POST').length, 2)
  assert.ok(requests().every(r => r.matched))
  passed('Original video selected and visible, no Chat or text inference')
  report.stage = 'save generated project'
  report.saved = await save(driver, scope.projectId)
  passed('Saved generated board with originals')
}

async function launch(directory, file, fixtureFile, phase, inspect) {
  const fresh = phase === 'source'
  const diagnostics = report[phase] = { actions: [], inputs: [], captures: [] }
  const h = createHash('sha256').update(file.toLowerCase()).digest('hex')
  const key = `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`
  const dir = path.join(directory, 'host/project-domains', key), profile = path.join(dir, 'profile')
  fs.mkdirSync(profile, { recursive: true })
  assert.deepEqual(fs.readdirSync(profile), [])
  fs.writeFileSync(path.join(dir, 'instance.json'), JSON.stringify({ file, operationId: randomUUID(), ...(fresh ? { createTitle: 'Offline generation' } : {}) }))
  // No inherited cloud variables, runtime overrides or proxy credentials.
  const env = { TEMP: directory, TMP: directory }
  for (const name of ['SystemRoot', 'WINDIR', 'PATH', 'COMSPEC', 'PATHEXT', 'SystemDrive', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA']) {
    if (process.env[name]) env[name] = process.env[name]
  }
  env.HOODMAGIC_PROVIDER_CHAIN_FIXTURE = fixtureFile
  const port = await inspectorPort()
  const child = spawn(exe, [applicationRoot, `--user-data-dir=${profile}`, `--hoodmagic-project=${key}`, '--provider-chain-test',
    `--inspect=127.0.0.1:${port}`, '--use-angle=d3d11-warp'], { cwd: root, env, windowsHide: true })
  let driver, log = ''
  child.stderr.on('data', data => { log += data }); child.stdout.on('data', data => { log += data })
  try {
    driver = await connect({ applicationRoot, profile, port, output, retainInspectorPromises: true, bootstrapSettleMs: 1200 }, child, diagnostics)
    assert.ok(await driver.main(file => process.argv.includes('--provider-chain-test') && process.env.HOODMAGIC_PROVIDER_CHAIN_FIXTURE === file, fixtureFile))
    await inspect(driver, report, passed)
  } catch (error) {
    if (driver) {
      report.ui = await driver.evaluate(() => [...document.querySelectorAll('.creative-intent-card, .creative-intent-tools, .canvas-workbench, .react-flow__node')].map(el => ({ css: el.className, text: el.textContent.slice(0, 500), id: el.dataset.id }))).catch(() => [])
      await driver.capture('failure').catch(() => {})
    }
    throw error
  } finally {
    if (driver) {
      await driver.main(() => { setTimeout(() => globalThis.__mediaInAppAudit.electron.app.quit(), 200) }).catch(() => {})
      await driver.finish().catch(error => { report.finishError = String(error) })
      await wait(() => child.exitCode !== null, 'app quit', 12000).catch(() => {})
    }
    if (child.exitCode === null) child.kill()
    fs.writeFileSync(path.join(output, `${phase}-process.log`), log)
  }
  assert.equal(child.exitCode, 0); assert.deepEqual(diagnostics.network, []); assert.deepEqual(diagnostics.consoleErrors, [])
}

async function verify() {
  const main = fs.readFileSync(path.join(applicationRoot, 'out/main/index.js'))
  report.build = createHash('sha256').update(main).digest('hex')
  assert.ok(main.includes('HOODMAGIC_PROVIDER_CHAIN_FIXTURE') && main.includes('--provider-chain-test'), 'No offline transport in build')
  const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  let file
  if (process.argv.length === 3 && /^--reopen-only=generation-[A-Za-z0-9]{6}$/.test(process.argv[2])) {
    // Only a checkpoint from this harness in repo tmp, never an arbitrary profile or user file.
    const id = process.argv[2].split('=')[1]
    const previous = JSON.parse(fs.readFileSync(path.join(path.dirname(output), id, 'generation.json'), 'utf8'))
    file = path.join(base, id, 'test.hoodcreative')
    assert.equal(fs.realpathSync(file), file)
    assert.equal(previous.realAPI, 'Unrun'); assert.equal(previous.saved.taskCount, 1)
    assert.equal(hash(file), previous.checkpoint, 'Synthetic checkpoint has changed')
    report.mode = 'reopen-only'; report.sourceRun = id; report.sourceBuild = previous.build
    for (const field of ['checkpoint', 'scope', 'workflowId', 'image', 'video']) report[field] = previous[field]
  } else {
    assert.equal(process.argv.length, 2, 'Expected no arguments or --reopen-only=generation-XXXXXX')
    report.mode = 'full'
    file = path.join(temporary, 'test.hoodcreative')
    report.sourceSha256 = await prepare({ applicationRoot, temporary, requestLog, fixtureFile })
    report.videoSha256 = hash(path.join(temporary, 'portrait.mp4'))
    await launch(temporary, file, fixtureFile, 'source', scenario)
    report.checkpoint = hash(file)
  }
  const sent = requests()
  async function coldOpen(source, expectedHash, phase) {
    report.stage = `${phase} single-file copy`
    const clean = fs.mkdtempSync(path.join(base, 'offline-'))
    const moved = path.join(clean, 'moved.hoodcreative')
    fs.copyFileSync(source, moved, fs.constants.COPYFILE_EXCL)
    assert.deepEqual(fs.readdirSync(clean), ['moved.hoodcreative'])
    assert.equal(hash(moved), expectedHash)
    const empty = path.join(clean, 'no-routes.json'), coldLog = path.join(output, `${phase}.jsonl`)
    fs.writeFileSync(empty, JSON.stringify({ routes: [], logPath: coldLog }))
    await launch(clean, moved, empty, phase, driver => reopen(driver, report, passed, phase))
    assert.equal(hash(source), expectedHash)
    assert.deepEqual(requests(), sent)
    assert.equal(fs.existsSync(coldLog) ? fs.readFileSync(coldLog, 'utf8') : '', '')
    passed(`${phase}: no provider calls; source file unchanged`)
    return moved
  }
  const edited = await coldOpen(file, report.checkpoint, 'reopen')
  report.editedCheckpoint = hash(edited)
  assert.notEqual(report.editedCheckpoint, report.checkpoint)
  const verified = await coldOpen(edited, report.editedCheckpoint, 'persistence')
  assert.equal(hash(verified), report.editedCheckpoint, 'Read-only check rewrote the edited copy')
  report.stage = 'complete'
  report.status = 'Passed'
}
verify().catch(error => { report.error = String(error?.stack ?? error?.message ?? error); process.exitCode = 1 }).finally(() => {
  fs.writeFileSync(path.join(output, 'generation.json'), JSON.stringify(report, null, 2))
  console.log(output, report.status, report.stage, report.error ?? '')
})
