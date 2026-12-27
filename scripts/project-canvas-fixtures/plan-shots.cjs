'use strict'
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const path = require('node:path')
const fs = require('node:fs')
const { root, fileHash } = require('./plan-electron.cjs')
const { wait } = require('../media-in-app-editing/electron-driver.cjs')
const model = 'doubao-seedance-2-5-260628'
const prompts = ['Opening view of a blue cube', 'Orbit the cube as in the camera rehearsal', 'Closing view of the cube']

// Fresh H.264 fixtures; correlate requestIndex to actual prompts later, not to queue order.
function videoRoutes(run, timeout = false) {
  const ffmpeg = require('node:module').createRequire(path.join(root, 'apps/video-tool/package.json')).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
  const task = '/api/v3/contents/generations/tasks', host = 'ark.cn-beijing.volces.com'
  const routes = [], hashes = []
  for (const i of [1, 2, 3]) {
    const id = `offline-shot-${i}`, file = path.join(run, `${id}.mp4`)
    const encoded = spawnSync(ffmpeg, ['-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=1280x720:rate=24:duration=5',
      '-vf',`hue=h=${i * 80}`,'-c:v','libx264','-crf','29','-preset','veryfast','-pix_fmt','yuv420p','-movflags','+faststart','-n',file],
    { windowsHide: true, timeout: 30000, encoding: 'utf8' })
    assert.equal(encoded.status, 0, encoded.stderr)
    hashes.push(fileHash(file))
    const post = { host, path: task, method: 'POST', model, requestIndex: i }
    if (timeout && i === 2) {
      routes.push({ ...post, status: 408, json: { error: { code: 'RequestTimeout', message: 'Synthetic request timeout' } } })
      continue
    }
    routes.push({ ...post, json: { id } },
      { host, path: `${task}/${id}`, method: 'GET', json: { id, model, status: 'succeeded', content: { video_url: `https://media-in-app-fixture.invalid/${id}.mp4` } } },
      { host: 'media-in-app-fixture.invalid', path: `/${id}.mp4`, method: 'GET', contentType: 'video/mp4', base64: fs.readFileSync(file).toString('base64') })
  }
  assert.equal(new Set(hashes).size, 3)
  return { routes, hashes }
}

async function proof(driver, url, kind) {
  assert.match(url, /^hoodmagic-(?:image|media|workbench):\/\//)
  const bytes = await driver.main(async url => {
    const result = await globalThis.__mediaInAppAudit.electron.net.fetch(url, { redirect: 'error', cache: 'no-store' })
    if (!result.ok) throw Error(`Controlled media protocol: ${result.status}`)
    const data = new Uint8Array(await result.arrayBuffer())
    return { sha256: process.getBuiltinModule('node:crypto').createHash('sha256').update(data).digest('hex'), bytes: data.length }
  }, url)
  const decoded = await driver.evaluate(async (url, kind) => {
    if (kind === 'image') {
      const img = new Image(); img.src = url; await img.decode()
      return { width: img.naturalWidth, height: img.naturalHeight }
    }
    const video = document.createElement('video')
    try {
      await new Promise((resolve, reject) => {
        video.onloadeddata = resolve; video.onerror = () => reject(Error('Video decode failed'))
        video.preload = 'auto'; video.muted = true; video.src = url
      })
      return { width: video.videoWidth, height: video.videoHeight, duration: video.duration }
    } finally { video.removeAttribute('src'); video.load() }
  }, url, kind)
  assert(bytes.bytes && decoded.width && decoded.height && (kind === 'image' || decoded.duration > 0))
  return { ...bytes, ...decoded }
}

async function director(driver, scope, graph, trace) {
  const scene = await driver.evaluate(async () => {
    const api = window.videoTool
    const initial = await api.createDirectorScene({ operationId: crypto.randomUUID(), title: 'Cube rehearsal' })
    const content = structuredClone(initial.content)
    content.timeline.frameCount = 96
    content.shots = content.shots.map(s => ({ ...s, firstFrame: 0, lastFrame: 95 }))
    content.cameras = content.cameras.map(c => {
      const start = c.keyframes[0], [x, y, z] = start.position
      return { ...c, keyframes: [{ ...start, frame: 0 }, { ...start, frame: 95, position: [x+3, y+1, z-2] }] }
    })
    content.objects.push({ id: crypto.randomUUID(), name: 'Cube', kind: 'box', position: [0,1,0], quaternion: [0,0,0,1],
      scale: [2,2,2], color: '#2e88dc', visible: true, locked: false })
    const saved = await api.saveDirectorScene({ operationId: crypto.randomUUID(), sceneId: initial.id, expectedRevision: initial.revision, content })
    return { sceneId: saved.id, expectedRevision: saved.revision, shotId: saved.content.activeShotId }
  })
  trace.references = []
  for (const variant of [{ kind: 'image', imageFrame: 0 }, { kind: 'video' }, { kind: 'image', imageFrame: 95 }]) {
    const pending = await driver.evaluate(input => window.videoTool.startDirectorExport(input), {
      ...scene, ...variant, operationId: randomUUID(), spec: { resolution: '720p', aspect: '16:9', fps: 24 } })
    const result = await wait(async () => {
      const item = await driver.evaluate(id => window.videoTool.getDirectorExport(id), pending.id)
      if (['failed','cancelled','interrupted'].includes(item.state)) throw Error(`Director: ${item.state} ${item.errorCode}`)
      return item.state === 'completed' && item
    }, `director ${variant.kind}`, 120000)
    assert.equal(result.sceneRevision, scene.expectedRevision); assert.equal(result.sceneId, scene.sceneId)
    const request = { operationId: randomUUID(), exportId: result.id, target: { kind: 'canvas', workspaceItemId: scope.boardId, expectedGraphRevision: (await graph()).revision } }
    const receipt = await driver.evaluate(input => window.videoTool.attachDirectorExport(input), request)
    assert.equal(receipt.entryId, result.entryId); assert.equal(receipt.workspaceItemId, scope.boardId)
    const current = await graph(), node = current.nodes.find(n => n.id === receipt.nodeId)
    assert.equal(node?.type, 'imported_result'); assert.equal(node.data.mediaKind, variant.kind)
    const preview = await driver.evaluate((workflowId, ref) => window.videoTool.previewImportedCanvasResult(workflowId, ref), current.id, node.data.reference)
    assert.equal(preview.availability, 'available'); assert.deepEqual(preview.reference, node.data.reference)
    const original = await proof(driver, preview.mediaUrl, variant.kind)
    assert.equal(result.contentId.split('.')[0], original.sha256)
    trace.references.push({ ...variant, ...scene, exportId: result.id, nodeId: node.id, entryId: receipt.entryId, reference: node.data.reference, original })
  }
  assert.equal(new Set(trace.references.map(r => r.original.sha256)).size, 3)
}

async function title(driver, scope, graph, trace) {
  const api = (action, input) => driver.evaluate((action, input) => window.videoTool.animation[action](input), action, input)
  const doc = await api('create', { template: 'remotion-title', operationId: randomUUID(), title: 'Three views', width: 640, height: 360, frameCount: 60 })
  const task = await api('render', { animationId: doc.id, expectedRevision: doc.revision, format: 'mp4', operationId: randomUUID() })
  const done = await wait(async () => {
    const item = (await api('renders', doc.id)).find(t => t.id === task.id)
    if (['failed','cancelled','interrupted'].includes(item.state)) throw Error(`Title: ${item.state} ${JSON.stringify(item.error)}`)
    return item.state === 'succeeded' && item
  }, 'local title MP4', 90000)
  assert.equal(done.completedFrames, 60); assert.equal(done.environmentSnapshot.renderer.engine, 'Remotion Player')
  const request = { operationId: randomUUID(), renderId: done.id, target: { kind: 'canvas', workspaceItemId: scope.boardId,
    expectedGraphRevision: (await graph()).revision, x: 1100, y: 120 } }
  const adoption = await driver.evaluate(async request => (await window.videoTool.creative({ type: 'adoptAnimation', request })).result, request)
  assert.equal(adoption.renderId, done.id); assert.equal(adoption.contentId, done.contentId); assert.equal(adoption.animationId, doc.id)
  const node = (await graph()).nodes.find(n => n.id === adoption.nodeId)
  assert.equal(node?.type, 'video_asset')
  const original = await proof(driver, node.data.assetUrl, 'video')
  assert.equal(done.contentId.split('.')[0], original.sha256)
  trace.title = { ...adoption, statusOnAdopt: node.data.status, assetId: node.data.assetId, original }
}
module.exports = { videoRoutes, proof, director, title, model, prompts }
