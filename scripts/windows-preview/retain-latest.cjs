'use strict'

const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const repo = 'git-hubaobao/HoodMagic'
const base = 'repos/' + repo + '/releases'
const sums = 'SHA256SUMS.txt'
const sha = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex')
const gh = (...args) => execFileSync('gh', ['api', ...args], { maxBuffer: 256 * 1024 * 1024 })

function preview(release) {
  if (release.draft || !release.published_at || !/^v\d+\.\d+\.\d+(-preview)?$/.test(release.tag_name)) return
  const name = 'HoodMagic-' + release.tag_name.slice(1) + '-Windows-x64-Online-Setup.exe'
  const installer = release.assets.find(asset => asset.name === name)
  if (!installer) return
  const manifest = release.assets.find(asset => asset.name === sums)
  return { release, installer, manifest, version: release.tag_name.slice(1).replace(/-preview$/, '') }
}

function plan(releases, tag) {
  const entries = releases.map(preview).filter(Boolean)
  const keep = entries.find(entry => entry.release.tag_name === tag)
  assert(keep?.manifest && keep.installer.size > 0, 'Missing published installer or manifest')
  const remove = []
  for (const old of entries) {
    if (old === keep) continue
    assert(old.release.published_at < keep.release.published_at &&
      (old.version.localeCompare(keep.version, 'en', { numeric: true }) < 0 ||
       (old.version === keep.version && tag === 'v' + keep.version)), 'Refusing to remove a newer release')
    remove.push(old.installer)
    // Keep shared checksum files when they cover other assets.
    if (old.manifest && old.release.assets.length === 2 && matches(old)) remove.push(old.manifest)
  }
  return { keep, remove }
}

function matches({ installer, manifest }) {
  if (!/^sha256:[a-f0-9]{64}$/.test(installer.digest)) return false
  const line = installer.digest.slice(7) + '  ' + installer.name
  return ['\n', '\r\n'].some(eol => sha(line + eol) === manifest.digest)
}

function main(tag, flag) {
  const list = () => JSON.parse(gh(base + '?per_page=100', '--paginate', '--slurp')).flat()
  const { keep, remove } = plan(list(), tag)
  assert(matches(keep), 'The published manifest does not match the installer digest')
  for (const asset of [keep.manifest, keep.installer]) {
    assert.equal(asset.state, 'uploaded')
    const bytes = gh(base + '/assets/' + asset.id, '-H', 'Accept: application/octet-stream')
    assert.equal(bytes.length, asset.size)
    assert.equal(sha(bytes), asset.digest)
    console.log('Verified', asset.name, asset.digest)
  }
  console.log('Obsolete assets', remove.map(asset => [asset.id, asset.name]))
  if (flag !== '--apply' || !remove.length) return
  const fresh = plan(list(), tag)
  assert.deepEqual(fresh.keep.release.assets.map(a => a.id), keep.release.assets.map(a => a.id))
  assert.deepEqual(fresh.remove.map(a => a.id), remove.map(a => a.id))
  for (const asset of remove) gh('-X', 'DELETE', base + '/assets/' + asset.id)
  assert.equal(plan(list(), tag).remove.length, 0)
}

module.exports = { plan, matches }
if (require.main === module) main(...process.argv.slice(2))
