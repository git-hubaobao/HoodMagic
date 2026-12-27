/** Run through creative-harness-animation-audit.cjs. This verifies production
 * animation modules in real Electron, not a full App/navigation acceptance. */
import { app, BrowserWindow } from 'electron'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createServer } from 'node:http'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { AnimationService } from '../apps/video-tool/src/main/animation/AnimationService'
import { ANIMATION_SCHEMA_SQL } from '../apps/video-tool/src/main/animation/AnimationStore'
import { ANIMATION_LIFECYCLE_SQL } from '../apps/video-tool/src/main/animation/AnimationLifecycleSchema'
import { SqliteAnimationStore } from '../apps/video-tool/src/main/animation/SqliteAnimationStore'
import { AnimationRenderWindow } from '../apps/video-tool/src/main/animation/AnimationRenderWindow'
import { compileAnimation } from '../apps/video-tool/src/main/animation/AnimationCompiler'
import { verifyDirectorVideo } from '../apps/video-tool/src/main/workbench/director/DirectorEncoder'
import { verifyAnimationAudio } from '../apps/video-tool/src/main/animation/AnimationAudio'
import { captureAnimationEnvironment } from '../apps/video-tool/src/main/animation/AnimationEnvironmentSnapshot'
import type { AnimationAsset, AnimationRender } from '../apps/video-tool/src/shared/animation/contracts'

const root = resolve(process.argv.find((value) => value.startsWith('--audit-root='))!.slice('--audit-root='.length)), output = join(root, 'output/creative-harness/animation'), temporary = join(root, 'tmp/creative-harness-animation-audit')
app.setPath('userData', join(temporary, 'profile'))
app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.on('window-all-closed', () => { /* The audit keeps Main alive between isolated render jobs. */ })
const sha = (value: Uint8Array) => createHash('sha256').update(value).digest('hex')
const report: Record<string, unknown> = { status: 'Running', evidenceClass: 'Real Electron / production animation service + sandbox + TypeScript worker + FFmpeg; isolated SQLite persistence port; not full App', paidRequests: 0, globalConfigurationChanged: false, startedAt: new Date().toISOString() }
const delay = (ms: number) => new Promise((done) => setTimeout(done, ms))
async function settled(service: AnimationService, animationId: string, renderId: string, deadlineMs = 20000): Promise<AnimationRender> {
  const deadline = Date.now() + deadlineMs
  while (Date.now() < deadline) { const render = (await service.renders(animationId)).find(item => item.id === renderId); if (render && ['succeeded', 'failed', 'cancelled', 'interrupted'].includes(render.state)) return render; await delay(20) }
  throw new Error('The production animation job did not settle within its acceptance deadline.')
}
async function rendering(service: AnimationService, animationId: string, renderId: string): Promise<void> {
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) { const render = (await service.renders(animationId)).find(item => item.id === renderId); if (render?.state === 'rendering' && BrowserWindow.getAllWindows().length === 1) { await delay(150); return } if (render && ['failed', 'cancelled', 'succeeded'].includes(render.state)) throw new Error('The fault fixture did not enter the rendering stage: ' + render.error); await delay(20) }
  throw new Error('The fault fixture never entered its isolated render window.')
}
async function main() {
  await mkdir(output, { recursive: true }); await mkdir(temporary, { recursive: true }); await app.whenReady()
  const db = new DatabaseSync(join(temporary, `animation-${Date.now()}.sqlite`))
  db.exec(`CREATE TABLE workbench_managed_content(id TEXT PRIMARY KEY,content_hash TEXT,mime_type TEXT); CREATE TABLE workbench_content_roots(owner_kind TEXT,owner_id TEXT,reference_id TEXT,content_id TEXT,PRIMARY KEY(owner_kind,owner_id,reference_id)); ${ANIMATION_SCHEMA_SQL}`)
  db.exec(ANIMATION_LIFECYCLE_SQL)
  const store = new SqliteAnimationStore(db, () => new Date().toISOString())
  const sampleRate = 48000, samples = sampleRate, wave = Buffer.alloc(44 + samples * 2)
  wave.write('RIFF'); wave.writeUInt32LE(wave.length - 8, 4); wave.write('WAVEfmt ', 8); wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22); wave.writeUInt32LE(sampleRate, 24); wave.writeUInt32LE(sampleRate * 2, 28); wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34); wave.write('data', 36); wave.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) wave.writeInt16LE(Math.round(Math.sin(i * Math.PI * 2 * 440 / sampleRate) * 10000), 44 + i * 2)
  const wavePath = join(temporary, 'sound.wav'); await writeFile(wavePath, wave)
  const asset: AnimationAsset = { id: 'audit-sound', contentId: 'audit-sound.wav', sha256: sha(wave), mimeType: 'audio/wav', name: '440 Hz tone.wav' }
  db.prepare('INSERT INTO workbench_managed_content(id,content_hash,mime_type) VALUES(?,?,?)').run(asset.contentId, asset.sha256, asset.mimeType)
  let publishedPath = ''
  const service = new AnimationService({ persistence: { execute: async (request) => { db.exec('BEGIN IMMEDIATE'); try { const result = store.execute(request); db.exec('COMMIT'); return result } catch (error) { db.exec('ROLLBACK'); throw error } } }, directory: join(temporary, `renders-${Date.now()}`), assets: { read: async () => ({ bytes: wave, mimeType: asset.mimeType, path: wavePath }), import: async () => asset, publish: async (path, render) => { publishedPath = join(output, `${render.id}.${render.format}`); const bytes = await readFile(path); await writeFile(publishedPath, bytes); return { contentId: sha(bytes) + '.' + render.format, entryId: 'audit-entry-' + render.id, previewUrl: 'hoodmagic-media://workbench/' + sha(bytes) + '.' + render.format } }, exportFile: async () => {} } })
  try {
    let doc = await service.create({ operationId: `audit-create-${Date.now()}`, title: 'Animation acceptance', template: 'title' })
    doc = await service.save({ animationId: doc.id, expectedRevision: doc.revision, operationId: `audit-edit-${Date.now()}`, content: { ...doc.content, width: 320, height: 180, frameCount: 30, layers: [{ ...doc.content.layers[2]!, startFrame: 0, endFrame: 30 }], assets: [asset], audio: [{ id: 'soundtrack', assetId: asset.id, startFrame: 0, trimStartSeconds: 0, durationFrames: 30, volume: 0.6 }], source: 'function render(context: AnimationContext) { const {ctx,width,height,frame}=context; if(typeof process!=="undefined" || typeof require!=="undefined" || window.videoTool) throw new Error("node_or_bridge_exposed"); ctx.fillStyle="#ff0000";ctx.fillRect(frame*5,20,30,30);ctx.fillStyle="#00ff00";ctx.fillRect(150,80,20,20); }' } })
    const preview = await service.preview({ animationId: doc.id, expectedRevision: doc.revision, frame: 0 }), again = await service.preview({ animationId: doc.id, expectedRevision: doc.revision, frame: 0 })
    assert.equal(preview.sourceHash, again.sourceHash); assert.equal(preview.dataUrl, again.dataUrl)
    await writeFile(join(output, 'preview-frame-0.png'), Buffer.from(preview.dataUrl.split(',')[1]!, 'base64'))
    const facts = await sharp(Buffer.from(preview.dataUrl.split(',')[1]!, 'base64')).raw().toBuffer({ resolveWithObject: true })
    assert.equal(facts.info.width, 320); assert.equal(facts.info.height, 180)
    const green = (85 * 320 + 155) * facts.info.channels; assert(facts.data[green + 1]! > 240); assert(facts.data[green]! < 10)
    const different = await service.preview({ animationId: doc.id, expectedRevision: doc.revision, frame: 20 }); assert.notEqual(different.dataUrl, preview.dataUrl)
    await writeFile(join(output, 'preview-frame-20.png'), Buffer.from(different.dataUrl.split(',')[1]!, 'base64'))
    const environmentBefore = await captureAnimationEnvironment()
    const render = await service.render({ operationId: `audit-mp4-${Date.now()}`, animationId: doc.id, expectedRevision: doc.revision, format: 'mp4' })
    assert.equal(render.environmentSnapshot?.fingerprint, environmentBefore.fingerprint); assert(render.environmentSnapshot?.fonts.every(font => /^[a-f0-9]{64}$/u.test(font.sha256))); assert.notEqual(render.environmentSnapshot?.capturedAt, environmentBefore.capturedAt)
    const oldRevision = doc.revision
    doc = await service.save({ animationId: doc.id, expectedRevision: doc.revision, operationId: `audit-human-edit-${Date.now()}`, content: { ...doc.content, title: 'Human edit while rendering' } })
    let completed: AnimationRender | undefined
    const deadline = Date.now() + 120000
    while (Date.now() < deadline) { completed = (await service.renders(doc.id)).find((item) => item.id === render.id); if (completed && ['succeeded', 'failed', 'cancelled'].includes(completed.state)) break; await delay(100) }
    assert.equal(completed?.state, 'succeeded', completed?.error); assert.equal(completed?.sourceRevision, oldRevision); assert.equal((await service.get(doc.id)).content.title, 'Human edit while rendering')
    const video = await verifyDirectorVideo(publishedPath, { width: 320, height: 180, fps: 30, frameCount: 30 }); await verifyAnimationAudio(publishedPath)
    const restored = await service.restore({ animationId: doc.id, expectedRevision: doc.revision, operationId: `audit-restore-${Date.now()}`, sourceRevision: oldRevision }); assert.equal(restored.content.title, 'Animation acceptance')
    const idleDeadline = Date.now() + 3000
    while (BrowserWindow.getAllWindows().length && Date.now() < idleDeadline) await delay(25)
    assert.equal(BrowserWindow.getAllWindows().length, 0)
    let networkRequests = 0, blockedNavigations = 0
    const server = createServer((_request, response) => { networkRequests++; response.end('This loopback fixture must never be read by animation code.') })
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
    const address = server.address(); assert(address && typeof address === 'object'); const target = `http://127.0.0.1:${address.port}/unapproved`, sentinel = join(temporary, 'ungranted-file.txt'); await writeFile(sentinel, 'Main-only sentinel')
    try {
      const securityCompilation = await compileAnimation(`async function render(context: AnimationContext){if(typeof process!=="undefined"||typeof require!=="undefined"||globalThis.videoTool||globalThis.electron)throw Error("exposed");let blocked=false;try{await fetch(${JSON.stringify(target)})}catch{blocked=true}if(!blocked)throw Error("network_exposed");let fileBlocked=false;try{await fetch(${JSON.stringify(pathToFileURL(sentinel).href)})}catch{fileBlocked=true}if(!fileBlocked)throw Error("file_exposed");if(window.open(${JSON.stringify(target)})!==null)throw Error("popup_exposed");window.location.href=${JSON.stringify(target)};await new Promise(done=>setTimeout(done,100));if(location.href!=="https://animation.invalid/")throw Error("navigation_exposed");context.ctx.fillStyle="#00ff00";context.ctx.fillRect(0,0,320,180)}`)
      assert.equal(securityCompilation.ok, true)
      const isolated = await AnimationRenderWindow.open({ ...doc.content, audio: [], assets: [] }, securityCompilation.javascript, [])
      BrowserWindow.getAllWindows()[0]!.webContents.on('will-navigate', event => { assert(event.defaultPrevented); blockedNavigations++ })
      try { const pixels = await isolated.frame(0); assert(pixels.rgba[1]! > 240); await writeFile(join(output, 'sandbox-security-frame.png'), pixels.png) } finally { await isolated.dispose() }
      assert.equal(networkRequests, 0); assert.equal(blockedNavigations, 1)
    } finally { await new Promise<void>((done, reject) => server.close(error => error ? reject(error) : done())) }
    assert.equal(BrowserWindow.getAllWindows().length, 0)
    const originalContent = restored.content, publishedHash = sha(await readFile(publishedPath)), heartbeat = { ticks: 0, maximumGapMs: 0 }, gaps: number[] = []
    let lastTick = Date.now()
    const interval = setInterval(() => { const at = Date.now(); heartbeat.ticks++; gaps.push(at - lastTick); lastTick = at }, 50)
    const faultResults: Record<string, unknown> = {}
    let current = restored
    try {
      current = await service.save({ operationId: `audit-hang-source-${Date.now()}`, animationId: current.id, expectedRevision: current.revision, content: { ...originalContent, title: 'Preserved infinite-loop source', assets: [], audio: [], source: 'function render(context: AnimationContext) { while (true) {} }' } })
      const timeout = await service.render({ operationId: `audit-timeout-${Date.now()}`, animationId: current.id, expectedRevision: current.revision, format: 'png' }), began = Date.now()
      const timedOut = await settled(service, current.id, timeout.id)
      assert.equal(timedOut.state, 'failed'); assert.equal(timedOut.error, 'animation_render_timeout'); assert.equal(timedOut.contentId, undefined); assert(heartbeat.ticks > 100); assert.equal(BrowserWindow.getAllWindows().length, 0)
      faultResults.infiniteLoop = { state: timedOut.state, diagnostic: timedOut.error, elapsedMs: Date.now() - began, mainHeartbeatTicks: heartbeat.ticks }
      const cancel = await service.render({ operationId: `audit-cancel-${Date.now()}`, animationId: current.id, expectedRevision: current.revision, format: 'png' })
      await rendering(service, current.id, cancel.id)
      const cancelAt = Date.now(); await service.cancel(cancel.id); const cancelled = await settled(service, current.id, cancel.id)
      const cancellationMs = Date.now() - cancelAt
      assert.equal(cancelled.state, 'cancelled'); assert.equal(cancelled.contentId, undefined); assert(cancellationMs < 2500); assert.equal(BrowserWindow.getAllWindows().length, 0)
      faultResults.cancel = { state: cancelled.state, elapsedMs: cancellationMs, sourceRevision: cancelled.sourceRevision }
      const crash = await service.render({ operationId: `audit-crash-${Date.now()}`, animationId: current.id, expectedRevision: current.revision, format: 'png' })
      await rendering(service, current.id, crash.id)
      const crashAt = Date.now(); BrowserWindow.getAllWindows()[0]!.webContents.forcefullyCrashRenderer(); const crashed = await settled(service, current.id, crash.id)
      assert.equal(crashed.state, 'failed'); assert.equal(crashed.error, 'animation_renderer_crashed'); assert.equal(crashed.contentId, undefined); assert.equal(BrowserWindow.getAllWindows().length, 0)
      faultResults.crash = { state: crashed.state, diagnostic: crashed.error, elapsedMs: Date.now() - crashAt }
      assert.equal((await service.get(current.id)).content.source, current.content.source); assert.equal(sha(await readFile(publishedPath)), publishedHash)
      assert.equal((await service.renders(current.id)).find(item => item.id === render.id)?.state, 'succeeded')
      current = await service.save({ operationId: `audit-continue-source-${Date.now()}`, animationId: current.id, expectedRevision: current.revision, content: originalContent })
      const continued = await service.render({ operationId: `audit-after-faults-${Date.now()}`, animationId: current.id, expectedRevision: current.revision, format: 'png', frame: 20 }), continuation = await settled(service, current.id, continued.id)
      assert.equal(continuation.state, 'succeeded', continuation.error)
      const freshFrame = await service.preview({ animationId: current.id, expectedRevision: current.revision, frame: 0 }); assert.equal(freshFrame.dataUrl, preview.dataUrl)
      const environmentAfter = await captureAnimationEnvironment(); assert.equal(environmentAfter.fingerprint, environmentBefore.fingerprint)
      report.environment = { before: environmentBefore, render: render.environmentSnapshot, after: environmentAfter, stableFingerprint: true, freshWindowRepresentativeFrameEqual: true }
      faultResults.preservation = { sourceRetained: true, priorCompletedOutputHashRetained: publishedHash, subsequentJobState: continuation.state, subsequentRenderId: continuation.id }
    } finally { clearInterval(interval); heartbeat.maximumGapMs = Math.max(0, ...gaps) }
    await service.dispose()
    assert(heartbeat.maximumGapMs < 2000); assert.equal(BrowserWindow.getAllWindows().length, 0)
    report.faults = { ...faultResults, mainHeartbeat: heartbeat, fullAppOperability: 'Unrun in this module audit; parent owns packaged App acceptance' }
    report.status = 'Passed'; report.preview = { width: 320, height: 180, frame0Hash: sha(Buffer.from(preview.dataUrl)), frame20Hash: sha(Buffer.from(different.dataUrl)), cachedRepeatFrame: true, freshIndependentWindowFrameEqual: true }; report.video = { ...video, audioDecode: 'Passed', renderId: render.id, sourceRevision: oldRevision }; report.manualEdit = { currentRevision: doc.revision, exportSourceRevision: oldRevision, preserved: true }; report.security = { node: 'Blocked', genericAppBridge: 'Blocked', network: 'Blocked', file: 'Blocked', popup: 'Blocked', navigation: 'Blocked', loopbackRequestCount: networkRequests, preventedNavigationCount: blockedNavigations, isolatedWindowsDisposed: true }; report.versions = (await service.versions(doc.id)).length
  } finally { await service.dispose(); db.close() }
}
main().catch((error) => { report.status = 'Failed'; report.error = error instanceof Error ? error.stack : String(error); process.exitCode = 1 }).finally(async () => { await mkdir(output, { recursive: true }); await writeFile(join(output, 'animation-audit.json'), JSON.stringify({ ...report, finishedAt: new Date().toISOString() }, null, 2)); console.log(JSON.stringify(report)); app.exit(report.status === 'Passed' ? 0 : 1) })
