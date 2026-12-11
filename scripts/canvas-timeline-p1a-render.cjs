'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { createHash } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { sha } = require('./canvas-timeline-p0-fixtures.cjs')

const exec = promisify(execFile)
const hash = text => createHash('sha256').update(text).digest('hex')

async function operationFiles(profile) {
  const entries = await fs.readdir(path.join(profile, 'video-tool/canvas-local-media'), { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  return entries.filter(entry => entry.isFile() && /^[a-f0-9]{64}\.json$/u.test(entry.name)).map(entry => entry.name).sort()
}

async function probeOutput(ffmpeg, file, { durationMs: expectedMs, colours, frequencies }) {
  const run = args => exec(ffmpeg, ['-nostdin', '-hide_banner', ...args], { windowsHide: true, timeout: 30_000, encoding: 'buffer' })
  const { stderr, stdout } = await run(['-protocol_whitelist', 'file', '-i', file, '-map', '0:v:0', '-map', '0:a:0',
    '-progress', 'pipe:1', '-nostats', '-f', 'null', '-'])
  const log = stderr.toString('utf8')
  assert.match(log, /Video: h264[^\r\n]*\b1280x720\b[^\r\n]*\b30 fps\b/u)
  assert.match(log, /Audio: aac/u)
  const duration = /Duration: (\d+):(\d+):(\d+[.]\d+)/u.exec(log)
  assert(duration)
  const durationMs = Math.round((Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3])) * 1000)
  assert(Math.abs(durationMs - expectedMs) <= 1000 / 30, `Container duration ${durationMs}ms`)
  const frames = Number([...stdout.toString('utf8').matchAll(/^frame=(\d+)\r?$/gmu)].at(-1)?.[1])
  assert.equal(frames, Math.round(expectedMs * 30 / 1000))

  const videoSamples = []
  for (const [frame, colour] of [[0, colours[0]], [59, colours[0]], [60, colours[1]], [frames - 1, colours[1]]]) {
    const { stdout: pixel } = await run(['-v', 'error', '-protocol_whitelist', 'file', '-i', file, '-an',
      '-vf', `select=eq(n\\,${frame}),scale=1:1,format=rgb24`, '-frames:v', '1', '-f', 'rawvideo', 'pipe:1'])
    assert.equal(pixel.length, 3)
    const [red, green, blue] = pixel
    assert(colour === 'red' ? red > 200 && blue < 40 && green < 40 : blue > 200 && red < 40 && green < 40,
      `Frame ${frame}: expected ${colour}; got ${[...pixel]}`)
    videoSamples.push({ frame, colour, rgb: [...pixel] })
  }

  const audioSamples = []
  for (const [time, expectedHz] of [[0.10, frequencies[0]], [1.95, frequencies[0]], [2.01, frequencies[1]], [expectedMs / 1000 - 0.10, frequencies[1]]]) {
    const { stdout: pcm } = await run(['-v', 'error', '-ss', String(time), '-protocol_whitelist', 'file', '-i', file,
      '-map', '0:a:0', '-t', '0.04', '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1'])
    assert.equal(pcm.length, 3840)
    let crossings = 0, peak = 0, last = 0
    for (let offset = 0; offset < pcm.length; offset += 2) {
      const sample = pcm.readInt16LE(offset)
      peak = Math.max(peak, Math.abs(sample))
      if (sample > 0 && last <= 0) crossings++
      last = sample
    }
    const estimatedHz = crossings / 0.04
    assert(peak > 100 && Math.abs(estimatedHz - expectedHz) <= 40, `Audio at ${time}s: expected ${expectedHz}Hz; got ${estimatedHz}Hz (peak=${peak})`)
    audioSamples.push({ time, expectedHz, estimatedHz, peak })
  }
  return { durationMs, width: 1280, height: 720, fps: 30, frames, videoSamples, audioSamples }
}

async function runRender({ page, profile, workflowId, timeline, ffmpeg, until, priorOperations = [],
  colours = ['red', 'blue'], frequencies = [440, 880] }) {
  const { nodeId, sequenceId } = timeline.identities
  const { durationMs = 5000 } = timeline
  const editor = page.locator('.canvas-sequence-editor')
  const controls = editor.locator('.canvas-sequence-render')
  assert.deepEqual(await operationFiles(profile), [...priorOperations].sort(), 'only expected operations exist before the explicit click')
  const key = `hoodmagic.canvas.sequence.last-render:${JSON.stringify([workflowId, nodeId, sequenceId])}`
  const operation = () => page.evaluate(key => localStorage.getItem(key), key)
  assert.equal(await operation(), null)
  await controls.getByRole('button', { name: /^(Render locally|本地渲染)$/u }).click()
  const operationId = await until(operation, 'UI-owned render operation identity')
  assert.match(operationId, /^[0-9a-f-]{36}$/u)
  const identity = { workflowId, operationId }
  const get = () => page.evaluate(input => window.videoTool.getCanvasLocalMedia(input), identity)
  const receipt = await until(async () => {
    const current = await get()
    if (!current || current.state === 'running') return null
    assert.equal(current.state, 'succeeded', JSON.stringify(current))
    return current
  }, 'durable local render receipt', 60_000)
  assert.equal(receipt.workflowId, workflowId)
  assert.equal(receipt.operationId, operationId)
  assert.equal(receipt.nodeId, nodeId)
  assert.equal(receipt.sequenceRevision, timeline.sequenceRevision)
  assert.equal(receipt.current, true)
  assert.equal(receipt.durationMs, durationMs)
  assert.equal(receipt.artifacts.length, 1)
  const [artifact] = receipt.artifacts
  assert.equal(artifact.role, 'video')
  assert.match(artifact.contentId, /^[0-9a-f]{64}\.mp4$/u)
  assert.equal(artifact.previewUrl, `hoodmagic-media://workbench/${artifact.contentId}`)
  const basename = `${hash(JSON.stringify([workflowId, operationId]))}.json`
  const exactJournal = path.join(profile, 'video-tool/canvas-local-media', basename)
  assert.deepEqual(await operationFiles(profile), [...priorOperations, basename].sort(), 'one actual local operation, no retry')
  const journal = JSON.parse(await fs.readFile(exactJournal, 'utf8'))
  const { current, ...recordedReceipt } = receipt
  assert.deepEqual(journal.receipt, recordedReceipt)
  assert.equal(journal.sequenceId, sequenceId)

  // Read-only independent check: the original is registered and rooted to this operation, not merely previewable.
  const db = new DatabaseSync(path.join(profile, 'video-tool/generation-storage/generation-runtime.sqlite'), { readOnly: true })
  const ownerId = `canvas-media-${hash(JSON.stringify([workflowId, operationId]))}`
  let content
  try {
    content = db.prepare(`SELECT c.id, c.relative_path, c.mime_type, c.content_hash, c.size_bytes FROM workbench_content_roots r
      JOIN workbench_managed_content c ON c.id = r.content_id
      WHERE r.owner_kind = 'operation' AND r.owner_id = ? AND r.reference_id = 'video'`).get(ownerId)
  } finally { db.close() }
  assert.equal(content?.id, artifact.contentId)
  assert.equal(content.relative_path, `blobs/${artifact.contentId}`)
  assert.equal(content.mime_type, 'video/mp4')
  const original = path.join(profile, 'video-tool/workbench', content.relative_path)
  assert.equal((await fs.stat(original)).size, content.size_bytes)
  assert.equal(await sha(original), content.content_hash)
  assert.equal(content.content_hash, artifact.contentId.slice(0, -4))

  const preview = controls.locator('video')
  await preview.waitFor()
  assert.equal(await preview.getAttribute('src'), artifact.previewUrl)
  await preview.evaluate(video => { video.preload = 'metadata'; video.load() })
  const decodedPreview = await until(() => preview.evaluate(video => {
    if (video.error) throw Error(`Preview decoder error ${video.error.code}: ${video.error.message}`)
    return video.readyState >= 1 && { width: video.videoWidth, height: video.videoHeight, durationMs: video.duration * 1000 }
  }), 'Electron preview decodes Main-owned media protocol')
  assert.equal(decodedPreview.width, 1280)
  assert.equal(decodedPreview.height, 720)
  assert(Math.abs(decodedPreview.durationMs - durationMs) <= 1000 / 30)
  return { receipt, ownerId, original, content, preview: decodedPreview, decoded: await probeOutput(ffmpeg, original, { durationMs, colours, frequencies }) }
}

module.exports = { operationFiles, probeOutput, runRender }
