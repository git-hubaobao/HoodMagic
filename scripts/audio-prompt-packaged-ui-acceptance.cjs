'use strict'

// Bounded UI-only acceptance against the unchanged packaged Windows App.
// A fresh profile and an empty provider fixture prevent supplier requests.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')

const root = path.resolve(__dirname, '..')
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function bounded(operation, label, timeout = 15000) {
  let timer
  try { return await Promise.race([operation, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Timeout: ' + label)), timeout) })]) }
  finally { clearTimeout(timer) }
}
async function waitFor(read, label, timeout = 20000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await bounded(Promise.resolve().then(read), label, Math.min(6000, Math.max(1, deadline - Date.now())))
    if (value) return value
    await delay(100)
  }
  throw Error('Timeout: ' + label)
}
function writeAudio(file) {
  const samples = 32000, bytes = Buffer.alloc(44 + samples * 2)
  bytes.write('RIFF', 0); bytes.writeUInt32LE(36 + samples * 2, 4); bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(16000, 28); bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(samples * 2, 40)
  for (let index = 0; index < samples; index++) bytes.writeInt16LE(Math.round(Math.sin(index * 440 * Math.PI * 2 / 8000) * 12000), 44 + index * 2)
  fs.writeFileSync(file, bytes)
}

async function runAudioPromptPackagedUiAcceptance(electronLauncher, options = {}) {
  assert.equal(options.packaged, true, 'Pass { packaged: true } to use the existing Windows package.')
  const executable = path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe')
  const asar = path.join(root, 'apps/video-tool/release/win-unpacked/resources/app.asar')
  const packageIdentity = { executable, executableSha256: hash(executable), asar, asarSha256: hash(asar) }
  if (options.expectedAsarSha256) assert.equal(packageIdentity.asarSha256, options.expectedAsarSha256.toLowerCase())
  const parent = path.join(root, 'tmp/audio-prompt-packaged-ui'); fs.mkdirSync(parent, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(parent, 'run-')), profile = path.join(temporary, 'profile')
  const output = path.join(root, 'output/ui-refinement-2026-10-23/agent-a', 'packaged-audio-prompt-' + path.basename(temporary))
  fs.mkdirSync(profile); fs.mkdirSync(output, { recursive: true })
  const audioFile = path.join(temporary, 'non-sensitive-440hz.wav'); writeAudio(audioFile)
  const transportLog = path.join(output, 'transport.ndjson'), fixture = path.join(temporary, 'provider.json')
  fs.writeFileSync(fixture, JSON.stringify({ captureNativeRequests: true, logPath: transportLog, routes: [] }))
  const sourceFiles = [
    'apps/video-tool/src/renderer/src/components/workflow/AssetWorkflowNodes.tsx',
    'apps/video-tool/src/renderer/src/components/workflow/audioAssetWorkflowNode.css',
    'apps/video-tool/src/renderer/src/features/templates/TemplateTextButton.tsx',
    'apps/video-tool/src/renderer/src/features/templates/templates.css',
    'apps/video-tool/src/renderer/src/components/generation/composer-materials.css',
  ]
  const reportFile = path.join(output, 'report.json')
  const report = { status: 'Running', startedAt: new Date().toISOString(), packageIdentity, profile, output,
    evidenceClass: 'Existing packaged Windows App; production Main/preload/SQLite; public API preparation; native UI input',
    sourceIdentity: sourceFiles.map(file => ({ file, sha256: hash(path.join(root, file)) })),
    fixtureAudio: { sha256: hash(audioFile), mimeType: 'audio/wav', sizeBytes: fs.statSync(audioFile).size, durationSeconds: 4 },
    realSupplierCalls: 0, generationRequests: 0, checks: [], actions: [], captures: [], requests: [] }
  let app, page, pid, identity
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const requests = () => fs.existsSync(transportLog) ? fs.readFileSync(transportLog, 'utf8').split(/\r?\n/u).filter(Boolean).map(JSON.parse) : []
  const capture = async (label, locator) => {
    const file = path.join(output, label + '.png')
    await bounded((locator ?? page).screenshot({ path: file }), 'screenshot ' + label, 10000)
    report.captures.push(file); save()
  }
  const click = async (locator, label) => {
    await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded()
    const point = await locator.evaluate(element => { const r = element.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2
      return { x, y, clear: element.contains(document.elementFromPoint(x, y)), disabled: Boolean(element.disabled), inert: Boolean(element.closest('[inert]')) } })
    assert(point.clear && !point.disabled && !point.inert, 'Native target unavailable: ' + label)
    await page.mouse.click(point.x, point.y); report.actions.push({ via: 'native-mouse', label }); save()
  }
  const settle = async locator => { await locator.evaluate(async element => { await Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => {}))) }); await delay(40) }
  const check = async (id, operation) => {
    const row = { id, status: 'Running', startedAt: new Date().toISOString() }; report.phase = id; report.checks.push(row); save()
    try { Object.assign(row, await bounded(Promise.resolve().then(operation), id, 45000)); row.status = 'Passed' }
    catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); throw error }
    finally { row.finishedAt = new Date().toISOString(); save() }
  }
  const node = id => page.locator('.react-flow__node[data-id=' + JSON.stringify(id) + ']')
  const close = async () => { if (!app) return; const closing = app; app = undefined
    try { await bounded(closing.close(), 'isolated App close', 12000) }
    catch (error) { report.cleanupError = String(error.message); if (pid) { try { process.kill(pid) } catch {} } }
  }
  try {
    save()
    const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixture }
    delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
    app = await bounded(electronLauncher.launch({ executablePath: executable, cwd: root, env,
      args: ['--user-data-dir=' + profile, '--provider-chain-test', '--use-angle=d3d11-warp'] }), 'packaged App launch', 60000)
    pid = app.process().pid
    page = await waitFor(async () => (await app.windows()).find(window => window.url().includes('/renderer/index.html')), 'packaged renderer', 45000)
    page.setDefaultTimeout(12000); await page.locator('.app-settings-button').waitFor()
    report.runtime = await app.evaluate(({ app, BrowserWindow }) => { const window = BrowserWindow.getAllWindows().find(value => !value.isDestroyed()); window?.setSize(1440, 1000)
      return { profile: app.getPath('userData'), packaged: app.isPackaged, executable: process.execPath, appPath: app.getAppPath(), zoomFactor: window?.webContents.getZoomFactor() } })
    assert.equal(report.runtime.packaged, true)
    assert.equal(path.resolve(report.runtime.profile).toLowerCase(), profile.toLowerCase())
    assert.equal(path.resolve(report.runtime.executable).toLowerCase(), executable.toLowerCase())
    assert.equal(path.resolve(report.runtime.appPath).toLowerCase(), asar.toLowerCase())
    assert.equal(hash(asar), packageIdentity.asarSha256)
    await check('formal-api-import-and-nodes', async () => {
      await app.evaluate(({ dialog }, file) => { const original = dialog.showOpenDialog; dialog.showOpenDialog = async () => {
        dialog.showOpenDialog = original; return { canceled: false, filePaths: [file] }
      } }, audioFile)
      const imported = await page.evaluate(() => window.videoTool.importLocalAssets({ assetType: 'Audio', allowMultiple: false }))
      assert.equal(imported.cancelled, false); assert.equal(imported.items.length, 1)
      identity = await page.evaluate(async asset => {
        const api = window.videoTool, title = 'Packaged audio and ordinary prompt UI'
        await api.createWorkspaceItem({ kind: 'canvas', title })
        const item = (await api.getSessionState()).workspaceItems.find(value => value.kind === 'canvas' && value.title === title)
        const graph = await api.getWorkflowForCanvasItem(item.id)
        const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision,
          operations: [{ type: 'add_nodes', nodes: [
            { id: 'audio-original', type: 'audio_asset', position: { x: 100, y: 160 }, data: { assetId: asset.id, assetUrl: asset.assetUrl || asset.url,
              name: 'Packaged original audio', namespace: 'hoodmagic', status: 'Active' } },
            { id: 'ordinary-video', type: 'video_generation', position: { x: 580, y: 130 }, data: { label: 'Ordinary prompt target',
              prompt: 'UI-only prompt: no generation request', generationMode: 'text_only', ratio: '16:9', resolution: '720p', duration: 5,
              generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false } },
          ] }] })
        if (!receipt.ok) throw Error('Public node creation failed: ' + JSON.stringify(receipt))
        await api.setActiveWorkspaceItem(item.id)
        const current = await api.getWorkflowForCanvasItem(item.id)
        return { itemId: item.id, workflowId: current.id, assetId: asset.id,
          audioNodeId: current.nodes.find(value => value.type === 'audio_asset' && value.data.assetId === asset.id).id,
          videoNodeId: current.nodes.find(value => value.data.label === 'Ordinary prompt target').id }
      }, imported.items[0])
      report.identity = identity
      await page.reload(); await page.locator('.app-settings-button').waitFor()
      await click(page.getByRole('button', { name: /^(工作台|Workbench)$/u, exact: true }), 'open Canvas workbench')
      await node(identity.audioNodeId).waitFor(); await click(page.getByRole('button', { name: 'Fit View', exact: true }), 'fit Canvas')
      await capture('01-formal-imported-audio-and-ordinary-node')
      return { via: 'public Main APIs; native file chooser return only stubbed', identity, providerConnectionsCreated: 0, generationSubmitted: false }
    })
    await check('audio-replace-contained-and-native-player', async () => {
      const audio = node(identity.audioNodeId), button = audio.locator('.workflow-asset-replace button')
      await audio.locator('.compact-audio-player__wave[data-ready=true]').waitFor({ timeout: 20000 })
      await waitFor(() => audio.locator('audio').evaluate(element => element.readyState >= 1), 'original audio metadata')
      const geometry = await audio.evaluate(element => {
        const box = value => { const r = value.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, width: r.width, height: r.height } }
        const surface = box(element.querySelector('article')), replacement = box(element.querySelector('.workflow-asset-replace button'))
        return { surface, replacement, controls: [...element.querySelectorAll('.compact-audio-player button,.compact-audio-player input,.compact-audio-player__wave,.compact-audio-player__time')].map(box),
          controlsNative: Boolean(element.querySelector('audio[controls]')), waveformReady: Boolean(element.querySelector('.compact-audio-player__wave[data-ready=true]')) }
      })
      const inside = box => box.x >= geometry.surface.x - .5 && box.y >= geometry.surface.y - .5 && box.right <= geometry.surface.right + .5 && box.bottom <= geometry.surface.bottom + .5
      assert(inside(geometry.replacement), 'Replacement must be inside the audio card')
      assert(geometry.controls.every(inside), 'Playback controls and waveform must be inside the audio card')
      assert(geometry.controls.every(box => box.right <= geometry.replacement.x || box.x >= geometry.replacement.right || box.bottom <= geometry.replacement.y || box.y >= geometry.replacement.bottom), 'Replacement must not obscure playback controls')
      assert.equal(geometry.controlsNative, false)
      const r = await button.boundingBox(); assert(r); await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2); await settle(button)
      const hovered = await button.evaluate(element => ({ hover: element.matches(':hover'), background: getComputedStyle(element).backgroundColor }))
      assert(hovered.hover && hovered.background !== 'rgba(0, 0, 0, 0)')
      await capture('02-audio-replace-inside-hover'); await capture('02-audio-card-detail', audio)
      await click(audio.locator('.compact-audio-player__play'), 'play original local audio')
      await waitFor(() => audio.locator('audio').evaluate(element => !element.paused && element.currentTime > .05), 'native original playback', 10000)
      await click(audio.locator('.compact-audio-player__play'), 'pause original local audio')
      assert(await audio.locator('audio').evaluate(element => element.paused))
      await click(button, 'open original audio replacement menu'); await page.locator('.node-upload-menu').waitFor()
      await capture('03-native-audio-replacement-menu'); await page.keyboard.press('Escape')
      await page.locator('.node-upload-menu').waitFor({ state: 'hidden' })
      return { geometry, replaceInside: true, controlsUnobscured: true, hovered, nativeOriginalPlayback: true, nativeReplacementMenu: true }
    })
    await check('ordinary-prompt-native-hover-and-keyboard-focus', async () => {
      await click(node(identity.videoNodeId).locator('.workflow-generator-preview'), 'open ordinary video composer')
      const panel = page.locator('.canvas-node-composer[data-node-id=' + JSON.stringify(identity.videoNodeId) + ']')
      await panel.waitFor(); assert.equal(await panel.locator('.canvas-storyboard-recipe').count(), 0)
      const button = panel.locator('.template-text-trigger'), input = panel.locator('[contenteditable=true],textarea').first()
      assert.equal(await button.count(), 1); assert.equal(await button.isDisabled(), false)
      await click(input, 'focus ordinary prompt input'); await page.mouse.move(10, 10); await settle(button)
      const style = () => button.evaluate(element => {
        const s = getComputedStyle(element), probe = document.createElement('span'); element.append(probe)
        const token = name => { probe.style.background = 'var(' + name + ')'; return getComputedStyle(probe).backgroundColor }
        const result = { background: s.backgroundColor, color: s.color, hoverToken: token('--surface-hover'), focusToken: token('--focus-bg'), focusVisible: element.matches(':focus-visible'),
          theme: document.documentElement.dataset.theme, className: element.className }; probe.remove(); return result
      })
      const resting = await style(), r = await button.boundingBox(); assert(r)
      await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2); await settle(button)
      const hovered = await style(); assert.equal(hovered.background, hovered.hoverToken); assert.notEqual(hovered.background, resting.background)
      await capture('04-ordinary-prompt-native-hover'); await capture('04-ordinary-composer-hover-detail', panel)
      await click(input, 'start ordinary prompt keyboard traversal'); await page.mouse.move(10, 10)
      const traversal = []
      for (let step = 0; step < 20; step++) {
        await page.keyboard.press('Tab')
        const active = await panel.evaluate(element => { const active = document.activeElement; return { prompt: Boolean(active?.matches('.template-text-trigger')), insidePanel: element.contains(active), tag: active?.tagName, label: active?.getAttribute('aria-label') || active?.textContent?.slice(0, 80) } })
        traversal.push(active); if (active.prompt) break
      }
      await settle(button); const focused = await style()
      assert.equal(focused.focusVisible, true, 'Native Tab must focus the ordinary prompt entry')
      assert.equal(focused.background, focused.focusToken); assert.notEqual(focused.background, resting.background)
      report.actions.push({ via: 'native-keyboard', label: 'Tab to ordinary prompt entry', traversal })
      await capture('05-ordinary-prompt-native-keyboard-focus'); await capture('05-ordinary-composer-focus-detail', panel)
      const view = await page.evaluate(target => window.videoTool.getVideoGenerationNodeView(target), { workflowId: identity.workflowId, nodeId: identity.videoNodeId })
      assert.equal(view.runs.length, 0); assert.equal(requests().length, 0)
      return { surface: 'ordinary Canvas video generation', resting, hovered, focused, traversal, nativeHover: true, nativeKeyboardFocus: true, runs: view.runs.length }
    })
    assert.equal(hash(asar), packageIdentity.asarSha256, 'Packaged ASAR changed during acceptance')
    report.packageUnchanged = true; report.requests = requests(); assert.equal(report.requests.length, 0)
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'; report.error = String(error.stack || error)
    if (page) { await capture('failure').catch(() => {}); const text = await bounded(page.locator('body').innerText(), 'failure DOM', 5000).catch(() => 'Unavailable'); fs.writeFileSync(path.join(output, 'failure-dom.txt'), text) }
  } finally {
    await close(); report.requests = requests(); report.generationRequests = report.requests.filter(value => value.method === 'POST').length
    report.finishedAt = new Date().toISOString(); save()
  }
  return { status: report.status, report: reportFile, output, packageIdentity, realSupplierCalls: 0, generationRequests: report.generationRequests,
    checks: report.checks.map(({ id, status }) => ({ id, status })), error: report.error }
}

module.exports = { runAudioPromptPackagedUiAcceptance }
if (require.main === module) {
  const playwrightPath = process.env.HOODMAGIC_PLAYWRIGHT_MODULE || 'playwright'
  runAudioPromptPackagedUiAcceptance(require(playwrightPath)._electron, { packaged: process.argv.includes('--packaged'),
    expectedAsarSha256: process.argv.find(arg => arg.startsWith('--expected-asar='))?.slice('--expected-asar='.length),
  }).then(result => { process.stdout.write(JSON.stringify(result, null, 2) + '\n'); if (result.status !== 'Passed') process.exitCode = 1 },
    error => { process.stderr.write(String(error.stack || error) + '\n'); process.exitCode = 1 })
}
