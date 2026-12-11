'use strict'
const { execFile } = require('node:child_process')
const { createHash } = require('node:crypto')
const { mkdir, readFile } = require('node:fs/promises')
const { createRequire } = require('node:module')
const path = require('node:path')
const { promisify } = require('node:util')

/**
 * Cold HTTPS materials for the actual built App's existing --provider-chain-test transport.
 * Generate every input in this run; callers persist assets before starting the isolated App.
 * The fixtures contain real decodable PNG/H.264/PCM media and never contact a supplier.
 */
async function canvasTemplateOriginalFixture({ applicationRoot, directory }) {
  const req = createRequire(path.join(applicationRoot, 'package.json'))
  await mkdir(directory, { recursive: true })
  const image = await req('sharp')({ create: { width: 128, height: 96, channels: 3, background: '#18a86b' } })
    .png()
    .toBuffer()
  const ffmpeg = req.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
  const encode = async (name, args) => {
    const output = path.join(directory, name)
    await promisify(execFile)(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', ...args, '-y', output], {
      windowsHide: true,
      timeout: 20000,
    })
    return readFile(output)
  }
  const video = await encode('template-original.mp4', [
    '-f',
    'lavfi',
    '-i',
    'color=c=steelblue:s=128x96:r=12',
    '-t',
    '0.75',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
  ])
  const audio = await encode('template-original.wav', [
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=0.75',
    '-c:a',
    'pcm_s16le',
    '-ar',
    '16000',
    '-ac',
    '1',
  ])
  const definitions = [
    { kind: 'image', extension: 'png', mimeType: 'image/png', bytes: image },
    { kind: 'video', extension: 'mp4', mimeType: 'video/mp4', bytes: video },
    { kind: 'audio', extension: 'wav', mimeType: 'audio/wav', bytes: audio },
  ]
  const host = 'template-original-fixture.invalid'
  const assets = definitions.map(({ kind, extension, mimeType, bytes }) => ({
    id: `template-remote-${kind}`,
    name: `Remote ${kind} original`,
    fileName: `original.${extension}`,
    assetType: kind === 'image' ? 'Image' : kind === 'video' ? 'Video' : 'Audio',
    status: 'Active',
    sourceType: 'remote',
    libraryKind: 'public_url',
    assetUrl: `https://${host}/original.${extension}`,
    url: `https://${host}/original.${extension}`,
    contentHash: createHash('sha256').update(bytes).digest('hex'),
    sizeBytes: bytes.length,
    mimeType,
  }))
  const nodes = definitions.map(({ kind }, index) => {
    const asset = assets[index]
    return {
      id: `template-${kind}-node`,
      type: `${kind}_asset`,
      position: { x: index * 300, y: 0 },
      data: { assetId: asset.id, assetUrl: asset.assetUrl, name: asset.name, namespace: 'public', status: 'Active' },
    }
  })
  const routes = definitions.map(({ extension, mimeType, bytes }) => ({
    host,
    method: 'GET',
    path: `/original.${extension}`,
    base64: bytes.toString('base64'),
    contentType: mimeType,
  }))
  return {
    assets,
    nodes,
    routes,
    expected: definitions.map(({ kind, bytes }, index) => ({
      kind,
      sha256: assets[index].contentHash,
      sizeBytes: bytes.length,
    })),
    media: { image, video, audio },
  }
}

module.exports = { canvasTemplateOriginalFixture }
