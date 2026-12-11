'use strict'
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const req = createRequire(path.join(applicationRoot, 'package.json'))

;(async () => {
  const temporaryRoot = path.join(root, 'tmp/canvas-reload-notification-template')
  fs.mkdirSync(temporaryRoot, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(temporaryRoot, 'run-'))
  const output = path.join(root, 'output/canvas-reload-notification-template', path.basename(temporary))
  const profile = path.join(temporary, 'profile')
  fs.mkdirSync(output, { recursive: true })
  fs.mkdirSync(profile)
  const ffmpeg = req.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
  const encode = (args, file) => {
    const result = cp.spawnSync(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', ...args, '-n', file], { windowsHide: true, timeout: 20000 })
    if (result.status !== 0) throw Error(String(result.stderr))
    return fs.readFileSync(file)
  }
  const bytes = {
    image: await req('sharp')({ create: { width: 160, height: 120, channels: 3, background: '#30a45d' } }).png().toBuffer(),
    video: encode(['-f', 'lavfi', '-i', 'color=c=blue:s=160x120:d=2', '-pix_fmt', 'yuv420p'], path.join(temporary, 'fixture.mp4')),
    audio: encode(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'libmp3lame'], path.join(temporary, 'fixture.mp3')),
  }
  const descriptions = { image: ['Image', 'image/png', 'png'], video: ['Video', 'video/mp4', 'mp4'], audio: ['Audio', 'audio/mpeg', 'mp3'] }
  const originals = Object.entries(bytes).map(([kind, content]) => ({
    kind, id: `reload-audit-remote-${kind}`, name: `Remote ${kind} original`,
    assetType: descriptions[kind][0], mimeType: descriptions[kind][1], fileName: `fixture.${descriptions[kind][2]}`,
    assetUrl: `https://canvas-reload-fixture.invalid/${kind}.${descriptions[kind][2]}`,
    sizeBytes: content.length, contentHash: crypto.createHash('sha256').update(content).digest('hex'),
  }))
  const fixturePath = path.join(temporary, 'transport.json')
  fs.writeFileSync(fixturePath, JSON.stringify({
    logPath: path.join(output, 'provider-requests.ndjson'),
    routes: [
      ...originals.map((original) => ({ host: 'canvas-reload-fixture.invalid', method: 'GET', path: `/${original.kind}.${descriptions[original.kind][2]}`, base64: bytes[original.kind].toString('base64'), contentType: original.mimeType })),
      { host: 'workspace.cn-beijing.maas.aliyuncs.com', method: 'POST', path: '/api/v1/services/aigc/video-generation/video-synthesis', json: { output: { task_id: 'canvas-reload-held-video', task_status: 'PENDING' } } },
      { host: 'workspace.cn-beijing.maas.aliyuncs.com', method: 'GET', path: '/api/v1/tasks/canvas-reload-held-video', requestIndex: 1, json: { output: { task_id: 'canvas-reload-held-video', task_status: 'PENDING' } } },
      { host: 'workspace.cn-beijing.maas.aliyuncs.com', method: 'GET', path: '/api/v1/tasks/canvas-reload-held-video', json: { output: { task_id: 'canvas-reload-held-video', task_status: 'SUCCEEDED', video_url: 'https://canvas-reload-fixture.invalid/video.mp4' } } },
    ],
  }))
  const auditPath = path.join(applicationRoot, 'src/test-support/canvasReloadTemplateApplicationAudit.cjs')
  console.log(`CANVAS_RELOAD_AUDIT_OUTPUT ${output}`)
  for (const phase of ['init', 'initial', 'restart']) {
    if (phase === 'initial') {
      // Only this newly generated isolated fixture is seeded. Product storage
      // and production profiles never receive test data or direct writes.
      const dataPath = path.join(profile, 'video-tool/data.json')
      const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'))
      data.assetCache.items.push(...originals.map(({ kind: _kind, ...original }) => ({
        ...original, url: original.assetUrl, status: 'Active', sourceType: 'remote', libraryKind: 'public_url',
      })))
      fs.writeFileSync(dataPath, JSON.stringify(data))
    }
    const configPath = path.join(temporary, `${phase}.json`)
    fs.writeFileSync(configPath, JSON.stringify({ root, applicationRoot, profile, output, phase, originals }))
    const environment = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixturePath }
    delete environment.ELECTRON_RUN_AS_NODE
    delete environment.ELECTRON_RENDERER_URL
    const child = cp.spawn(req('electron'), [auditPath, configPath, `--user-data-dir=${profile}`, '--provider-chain-test'], { cwd: root, env: environment, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const log = fs.openSync(path.join(output, `${phase}-process.log`), 'w')
    child.stdout.on('data', (buffer) => { fs.writeSync(log, buffer); process.stdout.write(buffer) })
    child.stderr.on('data', (buffer) => fs.writeSync(log, buffer))
    const exit = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve) })
    fs.closeSync(log)
    if (exit !== 0) throw Error(`Canvas reload audit phase ${phase} failed; inspect ${output}`)
    if (phase === 'initial') {
      // Make the original source unavailable before reopening the real App.
      // Committed template bytes, not source URLs or a warm process, must suffice.
      const dataPath = path.join(profile, 'video-tool/data.json')
      const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'))
      data.assetCache.items = data.assetCache.items.filter((asset) => !originals.some((original) => original.id === asset.id))
      fs.writeFileSync(dataPath, JSON.stringify(data))
      const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'))
      fixture.routes = []
      fs.writeFileSync(fixturePath, JSON.stringify(fixture))
    }
  }
  console.log(`CANVAS_RELOAD_TEMPLATE_APPLICATION_PASSED ${output}`)
})().catch((error) => { console.error(error); process.exitCode = 1 })
