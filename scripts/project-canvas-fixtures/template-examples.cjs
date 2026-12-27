'use strict'
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const { createRequire } = require('node:module')
const path = require('node:path')
const { applicationRoot } = require('./toolbox-electron.cjs')
const sharp = createRequire(path.join(applicationRoot, 'package.json'))('sharp')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const marker = `private-exif-${randomUUID()}`

// Pick in non-alphabetical order; the fifth image is only for the rejected selection.
async function makeExamples(run) {
  const directory = path.join(run, 'synthetic-images')
  fs.mkdirSync(directory)
  const samples = []
  for (const name of ['private-3.png', 'private-1.jpg', 'private-4.jpeg', 'private-2.png', 'private-5.png']) {
    const i = samples.length, png = name.endsWith('.png')
    const width = 96 + i * 12, height = 60 + i * 4, orientation = png ? 1 : 6
    const image = sharp({ create: { width, height, channels: 4,
      background: { r: 40 * i, g: 180 - 35 * i, b: 110 + 22 * i, alpha: png ? 0.6 : 1 } } })
      .withMetadata({ orientation, exif: { IFD0: { Artist: marker } } })
    const bytes = await (png ? image.png() : image.jpeg()).toBuffer()
    const meta = await sharp(bytes).metadata()
    assert.ok(meta.exif?.includes(marker))
    assert.equal(meta.orientation, orientation)
    const file = path.join(directory, name)
    fs.writeFileSync(file, bytes, { flag: 'wx' })
    samples.push({ file, title: `Example ${i + 1}.png`, width: png ? width : height, height: png ? height : width,
      original: digest(bytes), pixels: digest(await sharp(bytes).rotate().ensureAlpha().raw().toBuffer()) })
  }
  return samples
}

function checkPrivacy(bytes) {
  assert.ok(!bytes.includes(marker), 'Private EXIF value leaked')
  assert.ok(!bytes.includes('synthetic-images') && !bytes.includes('private-'), 'Private path or filename leaked')
}

async function checkExamples(payload, blobs, samples) {
  const { entries, placements, folders } = payload.library
  for (const group of [entries, placements, payload.originals]) assert.equal(group.length, samples.length)
  assert.equal(blobs.size, samples.length)
  assert.deepEqual(folders, [])
  const result = []
  for (const sample of samples) {
    const entry = entries.find(e => e.title === sample.title)
    assert.equal(entry?.contentKind, 'image')
    const original = payload.originals.find(o => o.contentId === entry.contentId)
    assert.equal(original?.name, sample.title)
    assert.equal(original.mimeType, 'image/png')
    assert.equal(original.path, `blobs/${original.sha256}.png`)
    assert.equal(original.contentId, `${original.sha256}.png`)
    assert.deepEqual(entry.source, { kind: 'managed_file', fileId: original.contentId })
    const placement = placements.find(p => p.entryId === entry.id)
    assert.equal(placement?.origin, 'local')
    assert.equal(placement.folderId, null)
    const bytes = blobs.get(original.path)
    assert.equal(bytes?.length, original.sizeBytes)
    assert.equal(digest(bytes), original.sha256)
    assert.notEqual(original.sha256, sample.original)
    const meta = await sharp(bytes).metadata()
    assert.equal(meta.format, 'png')
    assert.ok(!meta.exif && !meta.xmp && !meta.iptc && !meta.icc && !meta.orientation)
    assert.equal(meta.width, sample.width)
    assert.equal(meta.height, sample.height)
    assert.equal(digest(await sharp(bytes).raw().toBuffer()), sample.pixels)
    result.push({ title: entry.title, contentId: original.contentId, width: meta.width, height: meta.height })
  }
  return result
}

async function checkLibrary(driver, expected = []) {
  const rows = await driver.evaluate(async () => {
    const api = window.videoTool
    const { items } = await api.listWorkbenchLibrary({ scope: { kind: 'local' } })
    return Promise.all(items.map(async ({ entry, placement }) => {
      const preview = await api.previewWorkbenchLibrary(entry.id, placement.id)
      if (placement.scope.kind !== 'local' || entry.source.kind !== 'managed_file' || preview.kind !== 'image' ||
          preview.mediaUrl !== `hoodmagic-image://workbench/${entry.source.fileId}`) throw Error(`Not a local image: ${entry.title}`)
      const image = new Image()
      image.src = preview.mediaUrl
      await image.decode()
      return { title: entry.title, contentId: entry.source.fileId, width: image.naturalWidth, height: image.naturalHeight }
    }))
  })
  rows.sort((a, b) => a.title.localeCompare(b.title))
  assert.deepEqual(rows, expected)
  return rows
}

module.exports = { makeExamples, checkPrivacy, checkExamples, checkLibrary }
