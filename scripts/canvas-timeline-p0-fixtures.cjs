'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { pipeline } = require('node:stream/promises')
const { createWriteStream } = require('node:fs')
const { createHash } = require('node:crypto')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { readRuntimeContract, ARCHIVE_NAME } = require('./lib/opencode-runtime-bundle.cjs')

const exec = promisify(execFile)
const sha = async file => createHash('sha256').update(await fs.readFile(file)).digest('hex')

async function createVideos(directory, appRequire) {
  const ffmpeg = path.join(path.dirname(appRequire.resolve('@ffmpeg-installer/win32-x64/package.json')), 'ffmpeg.exe')
  const run = args => exec(ffmpeg, args, { windowsHide: true, timeout: 30_000 })
  const { stdout } = await run(['-version'])
  const fixtures = []
  for (const [label, colour, frequency] of [['P0 source A', 'red', 440], ['P0 source B', 'blue', 880]]) {
    const file = path.join(directory, `${label}.mp4`)
    await run(['-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i', `color=c=${colour}:s=320x180:r=25:d=6`,
      '-f', 'lavfi', '-i', `sine=frequency=${frequency}:sample_rate=48000:duration=5.9`, '-t', '6',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', file])
    const { stderr } = await run(['-nostdin', '-hide_banner', '-protocol_whitelist', 'file', '-i', file,
      '-map', '0:v:0', '-map', '0:a:0', '-f', 'null', '-'])
    assert.match(stderr, /Duration: 00:00:06\.00/u)
    assert.match(stderr, /Video: h264/u)
    assert.match(stderr, /Audio: aac/u)
    fixtures.push({ label, file, contentHash: await sha(file), durationMs: 6000, audio: { codec: 'aac', frequency } })
  }
  assert.notEqual(fixtures[0].contentHash, fixtures[1].contentHash)
  return { version: stdout.split(/\r?\n/u)[0], executable: ffmpeg, fixtures }
}

async function prepareRuntime(root, directory, appRequire, suppliedArchive) {
  const candidates = suppliedArchive ? [path.resolve(suppliedArchive)] : [
    'tmp/creative-runtime', 'tmp/package-resources/creative-runtime', 'apps/video-tool/release/win-unpacked/resources/creative-runtime',
  ].map(candidate => path.join(root, candidate, ARCHIVE_NAME))
  let archive
  for (const file of candidates) {
    if (await fs.stat(file).then(stat => stat.isFile(), () => false)) { archive = file; break }
  }
  assert(archive, 'Provide the pinned Windows archive with --opencode-archive=<path>; this harness never downloads it.')
  const contract = await readRuntimeContract(root)
  const { open } = appRequire('yauzl')
  assert.equal(await sha(archive), contract.archiveSha256, 'OpenCode archive checksum')
  const executable = path.join(directory, 'opencode.exe')
  const zip = await promisify(open)(archive, { lazyEntries: true, autoClose: false })
  try {
    await new Promise((resolve, reject) => {
      zip.once('error', reject)
      zip.once('end', () => reject(Error('Pinned archive has no opencode.exe')))
      zip.on('entry', entry => {
        if (entry.fileName !== 'opencode.exe') { zip.readEntry(); return }
        zip.openReadStream(entry, (error, stream) => {
          if (error) { reject(error); return }
          pipeline(stream, createWriteStream(executable, { flags: 'wx' })).then(resolve, reject)
        })
      })
      zip.readEntry()
    })
  } finally { zip.close() }
  assert.equal(await sha(executable), contract.executableSha256, 'OpenCode executable checksum')
  return { archive, executable, version: contract.version, executableSha256: contract.executableSha256 }
}

function timeline(graph, setup, expectedOut = 5000) {
  assert.equal(graph.id, setup.workflowId)
  assert.equal(graph.nodes.length, 3, 'two originals and one editable timeline, no generation nodes')
  const nodes = graph.nodes.filter(node => node.type === 'edit_sequence')
  assert.equal(nodes.length, 1)
  const [node] = nodes
  assert.equal(node.data.name, setup.timelineName)
  const { sequence } = node.data
  assert.equal(sequence.tracks.length, 1)
  const [track] = sequence.tracks
  assert.equal(track.kind, 'video')
  assert.equal(track.clips.length, 2)
  const clips = [...track.clips].sort((a, b) => a.startMs - b.startMs)
  for (const [index, clip] of clips.entries()) {
    const source = setup.sources[index]
    const original = graph.nodes.find(candidate => candidate.id === source.nodeId)
    assert.equal(original?.type, 'video_asset')
    assert.equal(original.data.assetId, source.assetId)
    assert.deepEqual(clip.source, { nodeId: source.nodeId, assetId: source.assetId, contentHash: source.contentHash, durationMs: source.durationMs })
    assert.equal(clip.muted, false, 'keep source audio')
    assert.equal(clip.startMs, index === 0 ? 0 : 2000)
    assert.equal(clip.inMs, index === 0 ? 0 : 2000)
    if (index === 0) assert.equal(clip.outMs, 2000)
    else if (expectedOut !== null) assert.equal(clip.outMs, expectedOut)
  }
  assert.equal(graph.edges.length, 2)
  const edges = [...graph.edges].sort((a, b) => a.order - b.order)
  for (const [index, edge] of edges.entries()) {
    assert.equal(edge.order, index)
    assert.equal(edge.sourceNodeId, setup.sources[index].nodeId)
    assert.equal(edge.sourceHandle, 'video')
    assert.equal(edge.targetNodeId, node.id)
    assert.equal(edge.targetHandle, 'sequenceMedia')
  }
  const durationMs = Math.max(...clips.map(clip => clip.startMs + clip.outMs - clip.inMs))
  const identities = { nodeId: node.id, sequenceId: sequence.id, trackId: track.id, clipIds: clips.map(clip => clip.id), edgeIds: edges.map(edge => edge.id) }
  assert(Object.values(identities).flat().every(id => typeof id === 'string' && id), 'durable identities')
  assert.notEqual(clips[0].id, clips[1].id)
  return { graphRevision: graph.revision, sequenceRevision: sequence.revision, identities, clips, edges, durationMs }
}

module.exports = { createVideos, prepareRuntime, sha, timeline }
