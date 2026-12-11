#!/usr/bin/env node
'use strict'
// Standalone acceptance test for the built production bundle. Existing installed
// Electron, FFmpeg, sharp and yauzl only. All state stays in owned tmp/output.
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process'), crypto = require('node:crypto')
const assert = require('node:assert/strict'), { createRequire } = require('node:module'), { DatabaseSync } = require('node:sqlite')
const root = path.resolve(__dirname, '..'), applicationRoot = path.join(root, 'apps/video-tool'), appRequire = createRequire(path.join(applicationRoot, 'package.json'))
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex'), hash = file => sha(fs.readFileSync(file))
const walk = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(path.join(directory, entry.name)) : [path.join(directory, entry.name)])
const readZip = file => new Promise((resolve, reject) => appRequire('yauzl').open(file, { lazyEntries: true }, (error, zip) => {
  if (error) return reject(error)
  const files = []
  zip.on('error', reject); zip.on('end', () => resolve(files)); zip.on('entry', entry => zip.openReadStream(entry, (error, stream) => {
    if (error) return reject(error)
    const parts = []; stream.on('error', reject); stream.on('data', bytes => parts.push(bytes)); stream.on('end', () => { files.push({ name: entry.fileName, bytes: Buffer.concat(parts) }); zip.readEntry() })
  })); zip.readEntry()
}))
async function main() {
  const temporaryParent = path.join(applicationRoot, 'tmp/director-main-ui'), outputParent = path.join(root, 'output/ux-reliability/director-main-ui')
  fs.mkdirSync(temporaryParent, { recursive: true }); fs.mkdirSync(outputParent, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(temporaryParent, 'session-')), output = fs.mkdtempSync(path.join(outputParent, 'session-')), profile = path.join(temporary, 'profile'); fs.mkdirSync(profile)
  console.log('DIRECTOR_MAIN_UI_EVIDENCE ' + path.relative(root, output))
  const manifest = { startedAt: new Date().toISOString(), output: path.relative(root, output), profile: path.relative(root, profile), head: cp.execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), bundle: {}, phases: [] }
  for (const file of walk(path.join(applicationRoot, 'out')).filter(file => /\.(?:js|cjs|html|css)$/.test(file))) manifest.bundle[path.relative(applicationRoot, file)] = hash(file)
  fs.writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' })
  try {
    let previous
    for (const phase of ['create-export', 'restart']) {
      const configPath = path.join(temporary, phase + '.json')
      fs.writeFileSync(configPath, JSON.stringify({ root, applicationRoot, temporary, output, profile, phase, previous }), { flag: 'wx' })
      const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
      const child = cp.spawn(appRequire('electron'), [path.join(applicationRoot, 'src/test-support/directorMainUiApplicationAudit.cjs'), configPath, '--user-data-dir=' + profile], { cwd: applicationRoot, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      const fd = fs.openSync(path.join(output, phase + '-process.log'), 'wx')
      let tail = '', expired = false
      const append = bytes => { fs.writeSync(fd, bytes); tail = (tail + bytes.toString('utf8')).slice(-12000) }
      child.stdout.on('data', append); child.stderr.on('data', append)
      const timeout = setTimeout(() => { expired = true; child.kill() }, 570000)
      let code
      try { code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve) }) }
      finally { clearTimeout(timeout); fs.fsyncSync(fd); fs.closeSync(fd) }
      console.log(tail)
      const reportPath = path.join(output, phase + '-result.json'), report = fs.existsSync(reportPath) ? JSON.parse(fs.readFileSync(reportPath, 'utf8')) : null
      manifest.phases.push({ phase, code, expired, report: path.relative(root, reportPath) })
      assert.equal(expired, false); assert.equal(code, 0, report?.error || tail); assert.equal(report?.ok, true)
      assert.equal(report.actualUserData, profile); assert.equal(report.network.length, 0)
      previous = report
      for (const [file, expected] of Object.entries(manifest.bundle)) assert.equal(hash(path.join(applicationRoot, file)), expected, 'Bundle changed during same-session acceptance')
    }
    const databases = walk(profile).filter(file => file.endsWith('.sqlite'))
    let db
    for (const file of databases) {
      const candidate = new DatabaseSync(file, { readOnly: true })
      if (candidate.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='director_scenes'").get()) { assert.equal(db, undefined); db = candidate; manifest.database = path.relative(root, file) }
      else candidate.close()
    }
    assert.ok(db, 'Real director SQLite database absent')
    try {
      const scene = db.prepare('SELECT * FROM director_scenes WHERE id=?').get(previous.scene.id)
      assert.equal(scene.revision, previous.scene.revision); assert.deepEqual(JSON.parse(scene.content_json), previous.scene.content)
      const preview = db.prepare('SELECT * FROM director_scene_previews WHERE scene_id=?').get(scene.id)
      assert.equal(preview.scene_revision, scene.revision); assert.ok(preview.data_url.startsWith('data:image/png;base64,'))
      const sources = db.prepare('SELECT * FROM director_output_sources').all(); assert.equal(sources.length, 5)
      for (const source of sources) { const snapshot = JSON.parse(source.snapshot_json), job = previous.exports.find(job => job.id === source.export_id); assert.ok(job); assert.equal(source.content_id, job.contentId); assert.equal(snapshot.sceneRevision, scene.revision); assert.deepEqual(snapshot.scene, previous.scene.content); assert.equal(snapshot.sceneHash, job.sceneHash); const filename = snapshot.kind === 'video' ? 'camera-original.mp4' : snapshot.trajectory ? 'trajectory-' + snapshot.trajectory.kind + '.png' : 'current-frame.png'; assert.equal(hash(path.join(output, filename)), job.videoSha256, 'Exported original differs from Main-managed identity') }
      manifest.sqlite = { sceneId: scene.id, revision: scene.revision, objectCount: scene.object_count, cameraCount: scene.camera_count, shotCount: scene.shot_count, outputs: sources.length, previewRevision: preview.scene_revision }
    } finally { db.close() }
    const files = ['camera-original.mp4', 'current-frame.png', 'trajectory-top.png', 'trajectory-side.png', 'trajectory-editor.png', 'keyframes.zip']
    manifest.originals = files.map(name => ({ name, bytes: fs.statSync(path.join(output, name)).size, sha256: hash(path.join(output, name)) }))
    const video = previous.exports.find(job => job.kind === 'video')
    assert.equal(manifest.originals[0].sha256, video.videoSha256)
    const ffmpeg = appRequire.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
    const decode = cp.spawnSync(ffmpeg, ['-nostdin','-hide_banner','-loglevel','error','-protocol_whitelist','file,pipe','-threads','2','-i',path.join(output,'camera-original.mp4'),'-map','0:v:0','-an','-progress','pipe:1','-f','null','-'], { encoding: 'utf8', timeout: 120000, windowsHide: true })
    assert.equal(decode.status, 0, decode.stderr)
    const frameCounts = [...decode.stdout.matchAll(/^frame=(\d+)\r?$/gm)].map(match => Number(match[1]))
    assert.equal(frameCounts.at(-1), video.frameCount)
    manifest.video = { width: video.width, height: video.height, fps: video.fps, frames: frameCounts.at(-1), durationSeconds: video.durationSeconds, decoded: true }
    const sharp = appRequire('sharp')
    manifest.images = []
    for (const name of files.filter(name => name.endsWith('.png'))) {
      const image = sharp(path.join(output, name)), metadata = await image.metadata(), pixels = await image.raw().toBuffer()
      assert.equal(metadata.width, video.width); assert.equal(metadata.height, video.height); assert.ok(new Set(pixels).size > 16)
      manifest.images.push({ name, width: metadata.width, height: metadata.height, pixelSha256: sha(pixels) })
    }
    assert.equal(new Set(manifest.images.filter(image => image.name.startsWith('trajectory-')).map(image => image.pixelSha256)).size, 3)
    const zip = await readZip(path.join(output, 'keyframes.zip')), index = JSON.parse(zip.find(entry => entry.name === 'frames.json').bytes.toString('utf8'))
    assert.equal(index.sceneId, previous.scene.id); assert.equal(index.revision, previous.scene.revision)
    assert.deepEqual(zip.filter(entry => entry.name.endsWith('.png')).map(entry => entry.name), index.frames.map(frame => frame.name))
    assert.deepEqual(index.frames.map(frame => frame.frame), [...index.frames.map(frame => frame.frame)].sort((a,b) => a-b))
    for (const frame of index.frames) { const bytes = zip.find(entry => entry.name === frame.name).bytes, metadata = await sharp(bytes).metadata(); assert.equal(metadata.width, index.width); assert.equal(metadata.height, index.height) }
    assert.equal(index.sceneHash, video.sceneHash)
    const firstKey = zip.find(entry => entry.name === index.frames[0].name)
    assert.equal(index.frames[0].frame, 0)
    assert.equal(sha(await sharp(firstKey.bytes).raw().toBuffer()), manifest.images.find(image => image.name === 'current-frame.png').pixelSha256, 'Cold keyframe must match the UI-requested still')
    manifest.keyframes = index
    manifest.ok = true; manifest.finishedAt = new Date().toISOString()
    fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' })
    console.log('DIRECTOR_MAIN_UI_PASSED ' + path.relative(root, output))
  } catch (error) {
    manifest.ok = false; manifest.error = String(error.stack || error); manifest.finishedAt = new Date().toISOString()
    fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' }); throw error
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
