'use strict'
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const test = require('node:test')
const { plan, matches } = require('./retain-latest.cjs')

function release(version, date) {
  const name = 'HoodMagic-' + version + '-preview-Windows-x64-Online-Setup.exe'
  const hash = 'a'.repeat(64)
  const digest = 'sha256:' + createHash('sha256').update(hash + '  ' + name + '\n').digest('hex')
  return { tag_name: 'v' + version + '-preview', published_at: date, assets: [
    { name, digest: 'sha256:' + hash, size: 12 }, { name: 'SHA256SUMS.txt', digest },
  ] }
}
const old = release('1.0.9', '2026-12-01')
const latest = release('1.0.10', '2026-12-02')
const tag = latest.tag_name

test('retains latest, drafts and unrelated attachments', () => {
  const draft = { ...release('1.0.11', '2026-12-03'), draft: true }
  const extra = { ...old, assets: [...old.assets, { name: 'notes.pdf' }] }
  assert.deepEqual(plan([old, latest, draft], tag).remove, old.assets)
  assert.deepEqual(plan([extra, latest], tag).remove, [old.assets[0]])
  assert.deepEqual(plan([latest], tag).remove, [])
})
test('rejects missing assets, stale events and downgrades', () => {
  assert.throws(() => plan([old, latest], old.tag_name))
  assert.throws(() => plan([old, { ...latest, assets: [latest.assets[0]] }], tag))
  assert.throws(() => plan([old, { ...latest, published_at: '2026-11-01' }], tag))
})
test('requires a checksum for the exact file name and digest', () => {
  const { keep } = plan([latest], tag)
  assert(matches(keep))
  assert(!matches({ ...keep, manifest: old.assets[1] }))
  assert(!matches({ ...keep, installer: { ...keep.installer, digest: null } }))
})
