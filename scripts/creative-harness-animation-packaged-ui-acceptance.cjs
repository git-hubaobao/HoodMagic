'use strict'

// Caller supplies its persistent Playwright Electron launcher. This file never
// rebuilds the package, edits a real profile or creates supplier credentials.
// Native chooser return values select only fixtures inside this run directory.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const cp = require('node:child_process')
const assert = require('node:assert/strict')
const { captureNativeWindow } = require('./creative-harness-native-window-capture.cjs')
const root = path.resolve(__dirname, '..')
const digest = value => crypto.createHash('sha256').update(value).digest('hex')
const hash = file => digest(fs.readFileSync(file))
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function readAnimationGeometry(page) {
  return page.evaluate(() => {
    const rect = element => { const box = element.getBoundingClientRect(); return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height } }
    const selectors = ['.animation-host', '.animation-editor', '.animation-editor-body', '.animation-header', '.animation-stage-column', '.animation-preview-toolbar', '.animation-inspector', '.animation-layer-panel', '.animation-outputs', '.animation-outputs article', '.animation-outputs .animation-actions']
    const panes = selectors.flatMap(selector => [...document.querySelectorAll(selector)].filter(element => element.getClientRects().length && getComputedStyle(element).display !== 'none').map((element, index) => ({ selector, index, clientWidth: element.clientWidth, scrollWidth: element.scrollWidth, scrollLeft: element.scrollLeft, scrollTop: element.scrollTop, rect: rect(element) })))
    const header = document.querySelector('.animation-header')
    const buttons = header ? [...header.querySelectorAll('button')].filter(element => element.getClientRects().length).map(element => ({ label: element.getAttribute('aria-label') || element.textContent.trim(), rect: rect(element) })) : []
    return { viewport: { width: innerWidth, height: innerHeight }, documentWidth: document.documentElement.scrollWidth, panes, toolbarButtons: buttons }
  })
}
function assertAnimationGeometry(facts, { toolbarAtTop = false } = {}) {
  assert(facts.documentWidth <= facts.viewport.width + 1, 'The complete animation window has horizontal overflow.')
  for (const pane of facts.panes) {
    assert(pane.clientWidth > 0 && pane.scrollWidth <= pane.clientWidth + 1, 'Animation pane has hidden horizontal overflow: ' + JSON.stringify(pane))
    assert(pane.rect.left >= -1 && pane.rect.right <= facts.viewport.width + 1, 'Animation pane exceeds the actual viewport: ' + JSON.stringify(pane))
  }
  if (toolbarAtTop) for (const button of facts.toolbarButtons) assert(button.rect.left >= -1 && button.rect.right <= facts.viewport.width + 1 && button.rect.top >= -1 && button.rect.bottom <= facts.viewport.height + 1, 'Top animation toolbar control is clipped: ' + JSON.stringify(button))
}
async function resetAnimationScroll(page) {
  // Explicit screenshot preparation. These writes establish a known view; they
  // are not claimed as evidence of a native user scroll interaction.
  await page.evaluate(() => { for (const selector of ['.view-stage', '.animation-editor', '.animation-stage-column']) for (const element of document.querySelectorAll(selector)) { element.scrollTop = 0; element.scrollLeft = 0 } })
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}
async function bounded(operation, label, timeout = 20000) {
  let timer
  try { return await Promise.race([operation, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Timeout: ' + label)), timeout) })]) }
  finally { clearTimeout(timer) }
}
async function wait(read, label, timeout = 30000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) { const value = await bounded(Promise.resolve().then(read), label, Math.min(12000, deadline - Date.now())); if (value) return value; await delay(80) }
  throw Error('Timeout: ' + label)
}
function writeWave(file) {
  const rate = 48000, count = rate * 2, bytes = Buffer.alloc(44 + count * 2)
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * 2, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(count * 2, 40)
  for (let index = 0; index < count; index++) bytes.writeInt16LE(Math.round(Math.sin(index * 440 * Math.PI * 2 / rate) * 6000), 44 + index * 2)
  fs.writeFileSync(file, bytes)
}
function verifyVideo(encoder, file, output) {
  const run = args => { const result = cp.spawnSync(encoder, ['-nostdin', '-hide_banner', '-protocol_whitelist', 'file,pipe', ...args], { windowsHide: true, shell: false, maxBuffer: 32 * 1024 * 1024, timeout: 45000 }); assert.equal(result.status, 0, String(result.stderr || result.error)); return result }
  const decoded = run(['-i', file, '-map', '0:v:0', '-an', '-pix_fmt', 'rgba', '-f', 'rawvideo', '-'])
  const metadata = decoded.stderr.toString('utf8'); assert.match(metadata, /320x180/u); assert.match(metadata, /30 fps/u)
  assert.equal(decoded.stdout.length, 320 * 180 * 4 * 60)
  const bytesPerFrame = 320 * 180 * 4, firstFrameHash = digest(decoded.stdout.subarray(0, bytesPerFrame)), middleFrameHash = digest(decoded.stdout.subarray(bytesPerFrame * 30, bytesPerFrame * 31))
  assert.notEqual(firstFrameHash, middleFrameHash)
  for (const [index, name] of [[0, 'frame-0.png'], [30, 'frame-30.png']]) run(['-loglevel', 'error', '-i', file, '-vf', `select=eq(n\\,${index})`, '-frames:v', '1', '-an', '-n', path.join(output, name)])
  const sound = run(['-loglevel', 'error', '-i', file, '-map', '0:a:0', '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-']).stdout
  const rms = (start, end) => { let sum = 0, count = 0; for (let i = Math.floor(start * 48000); i < Math.min(Math.floor(end * 48000), sound.length / 4); i++) { const value = sound.readFloatLE(i * 4); sum += value * value; count++ } return Math.sqrt(sum / Math.max(1, count)) }
  const audio = { decodedSamples: sound.length / 4, beforeStartRms: rms(0.02, 0.12), activeRms: rms(0.3, 0.55), afterTrackRms: rms(0.9, 1.2) }
  assert(audio.beforeStartRms < .002 && audio.activeRms > .02 && audio.afterTrackRms < .002, JSON.stringify(audio))
  return { width: 320, height: 180, fps: 30, decodedFrames: 60, durationSeconds: 2, firstFrameHash, middleFrameHash, audio }
}

async function runCreativeHarnessAnimationPackagedUiAcceptance(electronLauncher, options = {}) {
  assert.equal(options.packaged, true, 'Pass { packaged: true }; the caller builds the sole Windows package first.')
  const executable = path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe'), asar = path.join(root, 'apps/video-tool/release/win-unpacked/resources/app.asar')
  const packageIdentity = { executable, executableSha256: hash(executable), asar, asarSha256: hash(asar) }
  if (options.expectedAsarSha256) assert.equal(packageIdentity.asarSha256, options.expectedAsarSha256.toLowerCase())
  const parent = path.join(root, 'tmp/creative-harness/animation-ui'); fs.mkdirSync(parent, { recursive: true })
  const temporary = options.temporary || fs.mkdtempSync(path.join(parent, 'run-')), profile = path.resolve(options.profile || path.join(temporary, 'profile')), output = path.resolve(options.output || path.join(root, 'output/creative-harness/animation/ui-' + path.basename(temporary)))
  fs.mkdirSync(temporary, { recursive: true }); fs.mkdirSync(profile, { recursive: true }); fs.mkdirSync(output, { recursive: true })
  const wave = options.audioFile || path.join(temporary, 'non-sensitive-440hz.wav'); if (!options.audioFile) writeWave(wave)
  const productImageFile = options.productImageFile ? fs.realpathSync(path.resolve(options.productImageFile)) : undefined
  if (productImageFile) {
    const withinTmp = path.relative(fs.realpathSync(path.join(root, 'tmp')), productImageFile)
    assert(withinTmp && withinTmp !== '..' && !withinTmp.startsWith('..' + path.sep) && !path.isAbsolute(withinTmp), 'Product image acceptance is limited to a fixture inside repository tmp.')
    assert(fs.readFileSync(productImageFile).subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), 'Pass an actual product PNG fixture.')
  }
  const exported = path.join(output, 'animation-with-sound.mp4'), reportFile = path.join(output, 'animation-ui-report.json')
  const title = 'Packaged animation ' + Date.now(), sourceText = 'function render(context: AnimationContext) {\n  const {ctx,frame}=context;\n  ctx.fillStyle="#ff512f";\n  ctx.fillRect(10 + frame * 3, 20, 24, 24);\n}'
  const report = { status: 'Running', evidenceClass: 'Packaged Windows App / production Main + preload + SQLite + sandbox + compiler + encoder / native UI edits', packageIdentity, profile, output, realSupplierCalls: 0, modelCalls: 0, paidRequests: 0, checks: [], actions: [], captures: [], startedAt: new Date().toISOString(), nativeIme: 'Unrun; no synthetic composition events are claimed as OS IME evidence', productImage: { status: 'Unrun', reason: productImageFile ? 'Awaiting native chooser import and visible image-layer edit.' : 'No productImageFile supplied; this run does not establish the real product-image part of case three.' } }
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  let app = options.application, page, animationId, rendered, sourceRevision, preferences, launchNumber = 0
  const env = { ...process.env, ...options.env }; delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
  const args = ['--user-data-dir=' + profile, '--use-angle=d3d11-warp', ...(options.args || [])]
  const launch = async () => {
    app = await bounded(electronLauncher.launch({ executablePath: executable, cwd: root, env, args }), 'packaged animation App launch', 60000); launchNumber++
    await connect()
  }
  const connect = async () => {
    page = await wait(async () => (await app.windows()).find(window => window.url().includes('/renderer/index.html')), 'packaged renderer', 45000)
    page.setDefaultTimeout(12000); await page.locator('.app-settings-button').waitFor()
    const runtime = await app.evaluate(({ app, BrowserWindow }) => { const window = BrowserWindow.getAllWindows().find(value => !value.isDestroyed()); window?.setSize(1440, 1000); return { profile: app.getPath('userData'), packaged: app.isPackaged, executable: process.execPath, appPath: app.getAppPath() } })
    assert.equal(runtime.packaged, true); assert.equal(path.resolve(runtime.profile).toLowerCase(), profile.toLowerCase()); assert.equal(path.resolve(runtime.executable).toLowerCase(), executable.toLowerCase()); assert.equal(path.resolve(runtime.appPath).toLowerCase(), asar.toLowerCase()); report.runtime = runtime; save()
  }
  const close = async () => { if (!app) return; const current = app; app = undefined; await bounded(current.close(), 'save barrier and App close', 20000) }
  const check = async (id, action, timeout = 60000) => {
    const row = { id, status: 'Running', startedAt: new Date().toISOString() }; report.phase = id; report.checks.push(row); save()
    try { Object.assign(row, await bounded(Promise.resolve().then(action), id, timeout)); row.status = 'Passed' }
    catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); throw error }
    finally { row.finishedAt = new Date().toISOString(); save() }
  }
  const capture = async name => { const file = path.join(output, name + '.png'); const facts = await captureNativeWindow({ application: app, page, file }); report.captures.push(file); (report.captureFacts ??= []).push(facts); save() }
  const click = async (locator, label) => { await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded(); await locator.click(); report.actions.push({ via: 'native-mouse', label }); save() }
  const editor = () => page.getByTestId('animation-editor'), timeline = () => editor().getByRole('slider', { name: /^(动画时间轴|Animation timeline)$/u })
  const document = () => page.evaluate(id => window.videoTool.animation.get(id), animationId)
  const saveEditor = async () => { await click(editor().getByRole('button', { name: /^(保存|Save)$/u }), 'save editable animation'); await wait(async () => !(await editor().locator('.animation-header').innerText()).match(/未保存|Unsaved/u), 'animation saved') }
  const seek = async value => { const slider = timeline(); await slider.focus(); await page.keyboard.press('Home'); for (let i = 0; i < value; i++) await page.keyboard.press('ArrowRight'); assert.equal(await slider.inputValue(), String(value)); report.actions.push({ via: 'native-keyboard', label: 'seek animation timeline', frame: value }); save() }
  const navigate = () => click(page.getByRole('button', { name: /^(动画制作|Animation)$/u, exact: true }), 'open top-level Animation entry')
  const reopen = async expectedTitle => { await navigate(); if (await editor().count()) { if (await editor().getByRole('textbox', { name: /^(动画名称|Animation title)$/u }).inputValue() === expectedTitle) return; await click(editor().getByRole('button', { name: /^(返回动画列表|Back to animations)$/u }), 'open animation catalog') } await click(page.locator('.animation-project').filter({ hasText: expectedTitle }), 'reopen saved animation'); await editor().waitFor() }
  const setProperty = async (name, value, record = true) => { const label = editor().locator('.animation-layer-inspector label').filter({ hasText: new RegExp('^' + name + '(?:◆|$)', 'u') }); await label.locator('input').fill(String(value)); if (record) await click(label.getByRole('button'), 'record ' + name + ' keyframe') }
  const installAudioProbe = async () => page.evaluate(() => {
    if (window.__animationAudioProbe) return
    const NativeContext = window.AudioContext, probe = { contexts: [], starts: [], stops: [], decoded: [], gains: [] }; window.__animationAudioProbe = probe
    window.AudioContext = class extends NativeContext {
      constructor(...args) {
        super(...args); const context = this, createGain = context.createGain.bind(context), createSource = context.createBufferSource.bind(context), decode = context.decodeAudioData.bind(context)
        const silent = createGain(); silent.gain.value = 0; silent.connect(context.destination); const analyser = context.createAnalyser(); analyser.fftSize = 2048; analyser.connect(silent); probe.contexts.push({ context, analyser })
        context.createGain = () => { const gain = createGain(), connect = gain.connect.bind(gain); probe.gains.push(gain); gain.connect = target => target === context.destination ? connect(analyser) : connect(target); return gain }
        context.createBufferSource = () => { const source = createSource(), start = source.start.bind(source), stop = source.stop.bind(source); source.start = (when, offset, duration) => { probe.starts.push({ when, offset, duration, at: context.currentTime, durationSeconds: source.buffer?.duration, sampledAt: performance.now() }); return start(when, offset, duration) }; source.stop = (...values) => { probe.stops.push({ at: context.currentTime }); return stop(...values) }; return source }
        context.decodeAudioData = async bytes => { const buffer = await decode(bytes); probe.decoded.push({ duration: buffer.duration, channels: buffer.numberOfChannels, sampleRate: buffer.sampleRate }); return buffer }
      }
    }
  })
  try {
    save(); if (app) await connect(); else await launch()
    preferences = await page.evaluate(() => window.videoTool.getSettings())
    await check('A01-native-create-A02-layer-keyframes-A03-code', async () => {
      const before = await page.evaluate(() => window.videoTool.animation.list())
      await navigate(); if (await editor().count()) await click(editor().getByRole('button', { name: /^(返回动画列表|Back to animations)$/u }), 'return to catalog')
      await click(page.getByRole('button', { name: /^(动画起点|Animation example)$/u }), 'choose animation starting example')
      await click(page.getByRole('option', { name: /^(产品图展示|Product presentation)$/u }), 'select editable product example')
      await click(page.getByRole('button', { name: /^(新建动画|New animation)$/u }), 'create animation from top-level workspace'); await editor().waitFor()
      animationId = (await wait(async () => { const list = await page.evaluate(() => window.videoTool.animation.list()); return list.find(item => !before.some(old => old.id === item.id)) }, 'native-created animation identity')).id
      report.animationId = animationId
      await editor().getByRole('textbox', { name: /^(动画名称|Animation title)$/u }).fill(title)
      await editor().getByLabel(/^(宽|Width)$/u).fill('320'); await editor().getByLabel(/^(高|Height)$/u).fill('180'); await editor().getByLabel(/^(总帧数|Frames)$/u).fill('60')
      if (productImageFile) {
        const originalSha256 = hash(productImageFile)
        await app.evaluate(({ dialog }, file) => { const original = dialog.showOpenDialog; dialog.showOpenDialog = async () => { dialog.showOpenDialog = original; return { canceled: false, filePaths: [file] } } }, productImageFile)
        await click(editor().getByRole('button', { name: /^(导入本地素材|Import original)$/u }), 'import actual product PNG through native chooser receipt')
        const imported = await wait(async () => (await document()).content.assets.find(asset => asset.mimeType === 'image/png' && asset.sha256 === originalSha256), 'persisted product managed-original identity')
        const escapedName = imported.name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
        await click(editor().getByRole('button', { name: new RegExp('^(添加素材图层|Add asset layer): ' + escapedName + '$', 'u') }), 'add actual product original as editable image layer')
        await setProperty('x', 240, false); await setProperty('y', 110, false)
        const inspector = editor().locator('.animation-layer-inspector')
        await inspector.getByLabel('width', { exact: true }).fill('120'); await inspector.getByLabel('height', { exact: true }).fill('110')
        await inspector.getByLabel(/^(名称|Name)$/u, { exact: true }).fill('Product image fixture')
        await saveEditor()
        const saved = await document(), image = saved.content.layers.find(layer => layer.kind === 'image' && layer.assetId === imported.id)
        assert(image && image.visible); assert.equal(image.transform.x, 240); assert.equal(image.transform.y, 110); assert.equal(image.width, 120); assert.equal(image.height, 110)
        assert.equal(saved.content.assets.find(asset => asset.id === image.assetId).sha256, originalSha256)
        report.productImage = { status: 'Passed', fixtureFileName: path.basename(productImageFile), nativeChooserReturnStub: true, originalSha256, mimeType: imported.mimeType, assetId: imported.id, contentId: imported.contentId, layerId: image.id, layerKind: image.kind, width: image.width, height: image.height, transform: image.transform, sourceRevision: saved.revision, publicApiWrites: 0 }
        save()
      }
      await click(editor().locator('.animation-layer-row').filter({ hasText: 'Title' }).getByRole('button').first(), 'select editable text layer')
      await editor().locator('.animation-layer-inspector textarea').fill('Native editable title')
      await editor().locator('.animation-layer-inspector').getByLabel('fontSize', { exact: true }).fill('24')
      await seek(0); await setProperty('x', 80); await setProperty('y', 90); await setProperty('opacity', 1)
      await seek(30); await setProperty('x', 240); await setProperty('y', 90)
      await click(editor().getByRole('button', { name: /^(源码|Source)$/u }), 'open TypeScript editor'); await editor().getByRole('textbox', { name: /TypeScript \/ JavaScript/u }).fill(sourceText)
      await saveEditor(); const current = await document(), text = current.content.layers.find(layer => layer.kind === 'text')
      assert.deepEqual(text.keyframes.x.map(key => [key.frame, key.value]), [[0, 80], [30, 240]]); assert.equal(current.content.source, sourceText)
      await click(editor().getByRole('button', { name: /^(预览当前帧|Preview frame)$/u }), 'compile and preview current frame'); await editor().locator('.animation-stage img').waitFor(); await capture('01-native-code-layer-keyframes')
      return { animationId, revision: current.revision, sourceHash: digest(sourceText), textLayerId: text.id, xKeyframes: text.keyframes.x, productImage: report.productImage, publicApiWrites: 0 }
    })
    await check('A04-compile-failure-preserves-draft-and-old-preview', async () => {
      const source = editor().getByRole('textbox', { name: /TypeScript \/ JavaScript/u }), priorRenders = await page.evaluate(id => window.videoTool.animation.renders(id), animationId)
      await source.fill('function render(context: AnimationContext) {'); await click(editor().getByRole('button', { name: /^(预览当前帧|Preview frame)$/u }), 'preview invalid TypeScript')
      await editor().locator('.animation-diagnostic').first().waitFor(); assert.equal(await source.inputValue(), 'function render(context: AnimationContext) {')
      assert.match(await editor().locator('.animation-preview-facts').innerText(), /内容已更改|Content changed/u)
      await click(editor().getByRole('button', { name: /^(导出视频|Render video)$/u }), 'reject invalid source export'); await delay(400)
      assert.equal((await page.evaluate(id => window.videoTool.animation.renders(id), animationId)).length, priorRenders.length)
      await capture('02-compile-error-keeps-source-and-versioned-preview'); await source.fill(sourceText); await saveEditor()
      return { draftPreserved: true, previousPreviewVersionMarked: true, invalidSourceRenderSubmissions: 0 }
    })
    await check('A05-native-audio-import-synchronized-play-pause-seek', async () => {
      await seek(0)
      await app.evaluate(({ dialog }, file) => { const original = dialog.showOpenDialog; dialog.showOpenDialog = async () => { dialog.showOpenDialog = original; return { canceled: false, filePaths: [file] } } }, wave)
      await click(editor().getByRole('button', { name: /^(导入本地素材|Import original)$/u }), 'import real WAV through native chooser receipt')
      await editor().getByRole('button', { name: /^(添加音轨|Add soundtrack)$/u }).waitFor(); await click(editor().getByRole('button', { name: /^(添加音轨|Add soundtrack)$/u }), 'add imported managed soundtrack')
      const audio = editor().locator('.animation-audio'); await audio.getByLabel(/^(起始帧|Start frame)$/u).fill('6'); await audio.getByLabel(/^(裁切起点（秒）|Trim start \(seconds\))$/u).fill('0.1'); await audio.getByLabel(/^(音轨时长（帧）|Track duration \(frames\))$/u).fill('15'); await audio.getByLabel(/^(音量|Volume)$/u).fill('1.4'); await saveEditor()
      await installAudioProbe(); await click(editor().getByRole('button', { name: /^(播放|Play)$/u }), 'play shared preview clock')
      const first = await wait(() => page.evaluate(() => window.__animationAudioProbe.starts[0]), 'managed original actually decodes and schedules', 45000)
      assert(Math.abs(first.offset - .1) < .0001); assert(Math.abs(first.duration - .5) < .0001); assert(Math.abs((first.when - first.at) - .24) < .05)
      await wait(async () => Number(await timeline().inputValue()) >= 9, 'animation frame clock advances with audio')
      const previewSound = await page.evaluate(() => { const { context, analyser } = window.__animationAudioProbe.contexts[0], samples = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(samples); return { state: context.state, currentTime: context.currentTime, rms: Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length) } })
      assert.equal(previewSound.state, 'running'); assert(previewSound.rms > .005, 'The real decoded preview must produce nonzero scheduled samples: ' + JSON.stringify(previewSound))
      await click(editor().getByRole('button', { name: /^(暂停|Pause)$/u }), 'pause synchronized preview')
      const pausedFrame = await timeline().inputValue(); await delay(150); assert.equal(await timeline().inputValue(), pausedFrame)
      const stopped = await page.evaluate(() => window.__animationAudioProbe.stops.length); assert(stopped >= 1)
      await seek(15); await click(editor().getByRole('button', { name: /^(播放|Play)$/u }), 'resume soundtrack at selected frame')
      const resumed = await wait(() => page.evaluate(() => window.__animationAudioProbe.starts[1]), 'resumed native decoded source')
      assert(Math.abs(resumed.offset - .4) < .0001); assert(Math.abs(resumed.duration - .2) < .0001)
      await click(editor().getByRole('button', { name: /^(暂停|Pause)$/u }), 'pause resumed preview')
      const audioFacts = await page.evaluate(() => ({ decoded: window.__animationAudioProbe.decoded, starts: window.__animationAudioProbe.starts, stopCount: window.__animationAudioProbe.stops.length, gains: window.__animationAudioProbe.gains.map(gain => gain.gain.value) }))
      assert.equal(audioFacts.decoded.length, 1); assert(audioFacts.gains.every(gain => Math.abs(gain - 1.4) < .0001)); await capture('03-managed-audio-synchronized-timeline')
      return { nativeDialogReturnStub: true, managedAudioSha256: hash(wave), clock: { pausedFrame, stopped }, previewSound, ...audioFacts, probe: 'Observed real AudioContext decoding/schedule/nonzero samples; audio output redirected to a silent analyser sink only for acceptance' }
    }, 90000)
    await check('A05-real-mp4-library-A08-human-edit-frozen-source', async () => {
      await seek(0); await saveEditor(); const current = await document(); sourceRevision = current.revision
      const old = await page.evaluate(id => window.videoTool.animation.renders(id), animationId)
      await click(editor().getByRole('button', { name: /^(导出视频|Render video)$/u }), 'render MP4 with native production encoder')
      const accepted = await wait(async () => (await page.evaluate(id => window.videoTool.animation.renders(id), animationId)).find(render => !old.some(value => value.id === render.id)), 'accepted immutable render')
      assert.match(accepted.environmentSnapshot?.fingerprint || '', /^[a-f0-9]{64}$/u); assert.equal(accepted.environmentSnapshot.compiler.version, '5.8.3'); assert.equal(accepted.environmentSnapshot.renderer.electron, '41.2.1'); assert.equal(accepted.environmentSnapshot.encoder.packageVersion, '4.1.0'); assert.match(accepted.environmentSnapshot.encoder.sha256, /^[a-f0-9]{64}$/u); assert.equal(accepted.environmentSnapshot.fonts.length, 2); assert(accepted.environmentSnapshot.fonts.every(font => /^[a-f0-9]{64}$/u.test(font.sha256)))
      assert(!['succeeded', 'failed', 'cancelled', 'interrupted'].includes(accepted.state), 'The manual edit must occur while rendering is active')
      await editor().getByRole('textbox', { name: /^(动画名称|Animation title)$/u }).fill(title + ' human edit during render'); await saveEditor()
      rendered = await wait(async () => { const value = (await page.evaluate(id => window.videoTool.animation.renders(id), animationId)).find(render => render.id === accepted.id); if (['failed', 'cancelled', 'interrupted'].includes(value.state)) throw Error(JSON.stringify(value)); return value.state === 'succeeded' ? value : undefined }, 'actual video encode verify and publish', 180000)
      assert.equal(rendered.sourceRevision, sourceRevision); assert.equal((await document()).content.title, title + ' human edit during render')
      assert.deepEqual(rendered.environmentSnapshot, accepted.environmentSnapshot)
      const library = await page.evaluate(() => window.videoTool.listWorkbenchLibrary({ scope: { kind: 'local' }, category: 'video', limit: 100 })); assert(library.items.some(item => item.entry.id === rendered.entryId && item.entry.source.kind === 'managed_file' && item.entry.source.fileId === rendered.contentId))
      await app.evaluate(({ dialog }, file) => { const original = dialog.showSaveDialog; dialog.showSaveDialog = async () => { dialog.showSaveDialog = original; return { canceled: false, filePath: file } } }, exported)
      const article = editor().locator('.animation-outputs article').filter({ hasText: `r${sourceRevision} · MP4` }).first(); await click(article.getByRole('button', { name: /^(保存到本地|Save file)$/u }), 'export verified managed MP4 original'); await wait(() => fs.existsSync(exported), 'exported MP4 original')
      assert.equal(hash(exported) + '.mp4', rendered.contentId)
      const encoder = path.join(path.dirname(asar), 'app.asar.unpacked/node_modules/@ffmpeg-installer/win32-x64/ffmpeg.exe'), video = verifyVideo(encoder, exported, output)
      await capture('04-real-video-with-audio-and-human-edit'); report.render = rendered
      return { renderId: rendered.id, sourceRevision, contentId: rendered.contentId, entryId: rendered.entryId, originalSha256: hash(exported), video, humanEditPreserved: true }
    }, 240000)
    await check('A08-native-restore-source-and-restart-editable-engineering', async () => {
      const article = editor().locator('.animation-outputs article').filter({ hasText: `r${sourceRevision} · MP4` }).first(); await click(article.getByRole('button', { name: /^(恢复源版本|Restore source)$/u }), 'restore immutable render source as a new revision')
      await wait(async () => (await document()).content.title === title, 'source restoration')
      const before = await document(); assert(before.revision > sourceRevision); assert.equal(before.content.source, sourceText)
      await seek(30); await click(editor().getByRole('button', { name: /^(预览当前帧|Preview frame)$/u }), 'capture reproducible frame before restart')
      await wait(async () => /(?:帧|Frame) 30(?:$|\s)/u.test(await editor().locator('.animation-preview-facts').innerText()), 'source frame 30 before restart')
      const beforeFrameHash = digest(await editor().locator('.animation-stage img').getAttribute('src'))
      if (options.relaunch === false) throw Error('Restart acceptance requires options.relaunch to be true or a relaunch callback')
      if (typeof options.relaunch === 'function') { const replacement = await options.relaunch({ application: app, profile, env, args, executablePath: executable }); app = replacement.application || replacement; await connect(); launchNumber++ }
      else { await close(); await launch() }
      await reopen(title); const after = await document(); assert.deepEqual(after.content, before.content); assert.equal(after.revision, before.revision)
      assert((await page.evaluate(id => window.videoTool.animation.renders(id), animationId)).some(value => value.id === rendered.id && value.contentId === rendered.contentId))
      const recoveredEnvironment = await page.evaluate(() => window.videoTool.animation.environment()); assert.equal(recoveredEnvironment.snapshot?.fingerprint, rendered.environmentSnapshot.fingerprint)
      await seek(30); await click(editor().getByRole('button', { name: /^(预览当前帧|Preview frame)$/u }), 'preview recovered editable source'); await editor().locator('.animation-stage img').waitFor()
      await wait(async () => /(?:帧|Frame) 30(?:$|\s)/u.test(await editor().locator('.animation-preview-facts').innerText()), 'source frame 30 after restart')
      const afterFrameHash = digest(await editor().locator('.animation-stage img').getAttribute('src')); assert.equal(afterFrameHash, beforeFrameHash); await capture('05-restart-source-and-render-history')
      return { beforeRevision: before.revision, afterRevision: after.revision, sourceHash: digest(after.content.source), representativeFrame: 30, beforeFrameHash, afterFrameHash, environmentFingerprint: recoveredEnvironment.snapshot.fingerprint, retainedAssetCount: after.content.assets.length, retainedRenderId: rendered.id, launchNumber }
    }, 100000)
    await check('dual-theme-bilingual-narrow-window', async () => {
      const views = []
      for (const [appearanceTheme, interfaceLanguage] of [['dark', 'zh'], ['dark', 'en'], ['light', 'zh'], ['light', 'en']]) {
        await saveEditor(); await page.evaluate(async patch => { await window.videoTool.patchUserPreferences({ clientId: 'animation-ui-acceptance', operationId: crypto.randomUUID(), sequence: Date.now(), patch }) }, { appearanceTheme, interfaceLanguage }); await page.reload(); await page.locator('.app-settings-button').waitFor(); await reopen(title)
        // The production window has a 980px physical minimum. A supported 125%
        // content scale exercises the actual <850 CSS-pixel responsive layout
        // without silently overriding that product constraint.
        await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows().find(window => !window.isDestroyed()); window?.setSize(1000, 1100); window?.webContents.setZoomFactor(1.25) })
        await click(editor().locator('.animation-mobile-tabs').getByRole('button', { name: /^(参数|Parameters)$/u }), 'open collapsed narrow inspector')
        const facts = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, width: innerWidth, scrollWidth: document.documentElement.scrollWidth, inspectorVisible: getComputedStyle(document.querySelector('.animation-inspector')).display !== 'none', title: document.querySelector('.animation-title').value }))
        facts.physicalWindow = await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows().find(window => !window.isDestroyed()); return { size: window?.getSize(), minimum: window?.getMinimumSize(), zoom: window?.webContents.getZoomFactor() } })
        assert.equal(facts.theme, appearanceTheme); assert(facts.width < 850); assert(facts.scrollWidth <= facts.width + 1); assert.equal(facts.inspectorVisible, true)
        await resetAnimationScroll(page); facts.topGeometry = await readAnimationGeometry(page); assertAnimationGeometry(facts.topGeometry, { toolbarAtTop: true })
        await capture(`06-${appearanceTheme}-${interfaceLanguage}-narrow-top`)
        // The responsive inspector can be taller than the entire viewport.
        // Scrolling that aside "if needed" accepts a partly visible heading;
        // align the small heading explicitly so this capture includes controls.
        // This is screenshot preparation, not a native-scroll interaction claim.
        await editor().locator('.animation-inspector > .animation-section-heading').evaluate(heading => heading.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' }))
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        facts.parametersGeometry = await readAnimationGeometry(page); assertAnimationGeometry(facts.parametersGeometry)
        facts.parametersControls = await page.evaluate(() => [...document.querySelectorAll('.animation-inspector > label')].slice(0, 5).map(label => {
          const control = label.querySelector('input,select,button'), box = control.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2
          return { label: label.textContent.trim(), left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height, fullyVisible: box.width > 0 && box.height > 0 && box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight, centreHit: control.contains(document.elementFromPoint(x, y)) }
        }))
        assert.equal(facts.parametersControls.length, 5, 'Narrow parameters capture must include Width, Height, FPS, Frames and Background controls.')
        for (const control of facts.parametersControls) assert(control.fullyVisible && control.centreHit, 'Narrow parameters screenshot does not actually show an unobscured control: ' + JSON.stringify(control))
        await capture(`06-${appearanceTheme}-${interfaceLanguage}-narrow-parameters`); views.push(facts)
      }
      return { views, nativeIme: 'Unrun', publicApiWrites: 'Only theme/language preparation; all creative edits through visible UI' }
    }, 90000)
    assert.equal(hash(asar), packageIdentity.asarSha256); report.packageUnchanged = true; report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'; report.error = String(error.stack || error)
    if (page) { await capture('failure').catch(() => {}); const body = await bounded(page.locator('body').innerText(), 'failure DOM', 5000).catch(() => 'Unavailable'); fs.writeFileSync(path.join(output, 'failure-dom.txt'), body) }
  } finally {
    if (app) await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find(window => !window.isDestroyed())?.webContents.setZoomFactor(1) }).catch(() => {})
    if (app && preferences && options.restorePreferences !== false) await page.evaluate(async patch => window.videoTool.patchUserPreferences({ clientId: 'animation-ui-acceptance', operationId: crypto.randomUUID(), sequence: Date.now(), patch }), { appearanceTheme: preferences.appearanceTheme, interfaceLanguage: preferences.interfaceLanguage }).catch(() => {})
    if (!options.keepOpen) await close().catch(error => { report.cleanupError = String(error.message) })
    report.finishedAt = new Date().toISOString(); save()
  }
  return { status: report.status, report: reportFile, output, packageIdentity, animationId, renderId: rendered?.id, checks: report.checks.map(({ id, status }) => ({ id, status })), error: report.error }
}
module.exports = { runCreativeHarnessAnimationPackagedUiAcceptance, readAnimationGeometry, assertAnimationGeometry, resetAnimationScroll }
