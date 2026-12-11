'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { installUploadGate, releaseUploadGate, cleanupUploadGate, runAudioBoundaryCases } = require('./audio-boundaries.cjs')
function fixture(original, wrap = false) {
  const webContents = {}, map = new Map([['video-tool:upload-local-asset-file', original]])
  globalThis.__mediaInAppAudit = { electron: { BrowserWindow: { fromId: () => ({ webContents, isDestroyed: () => false }) }, ipcMain: { _invokeHandlers: map, removeHandler: c => map.delete(c), handle: (c, fn) => map.set(c, wrap ? (...args) => fn(...args) : fn) } } }
  return { webContents, map, call: (request, sender = webContents) => map.get('video-tool:upload-local-asset-file')({ sender }, request) }
}
test('original import executes exactly once, identical successful reply held and restored', async () => {
  const result = { asset: { id: 'actual' }, cancelled: false }; let calls = 0
  const original = async () => { calls++; return result }, f = fixture(original)
  installUploadGate(1, 'token', 'synthetic.mp4')
  let returned = false
  const pending = f.call({ fileName: 'synthetic.mp4', assetType: 'Video', targetLibrary: 'local' }).then(r => { returned = true; return r })
  await new Promise(r => setImmediate(r))
  assert.equal(calls, 1); assert.equal(returned, false)
  releaseUploadGate('token'); assert.equal(await pending, result)
  assert.throws(() => releaseUploadGate('token'))
  cleanupUploadGate('token'); assert.equal(f.map.get('video-tool:upload-local-asset-file'), original)
})
test('other window/file never delayed and no synthetic handler response invented', async () => {
  const result = { actual: true }, f = fixture(async () => result)
  installUploadGate(1, 'token', 'synthetic.mp4')
  assert.equal(await f.call({ fileName: 'other.mp4' }), result)
  assert.equal(await f.call({ fileName: 'synthetic.mp4' }, {}), result)
  assert.equal(globalThis.__mediaInAppAudit.audioBoundaryGate.consumed, 0)
  await assert.rejects(f.call({ fileName: 'synthetic.mp4', targetLibrary: 'cloud', assetType: 'Video' }))
  cleanupUploadGate('token')
})
test('cleanup during production import cannot strand its eventual reply', async () => {
  let finish; const result = { asset: { id: 'actual' } }, f = fixture(() => new Promise(r => { finish = r }))
  installUploadGate(1, 'token', 'synthetic.mp4')
  const pending = f.call({ fileName: 'synthetic.mp4', targetLibrary: 'local', assetType: 'Video' })
  cleanupUploadGate('token'); finish(result); assert.equal(await pending, result)
})
test('profile mismatch stops before runtime calls', async () => {
  let called = false
  await assert.rejects(runAudioBoundaryCases({ config: { profile: '/isolated', temporary: '/tmp', output: '/tmp' }, report: { runtime: { profile: '/other' } }, driver: { useWindow: () => { called = true } } }), /profile mismatch/)
  assert.equal(called, false)
})

test('Electron registration wrapper identity is tracked without masking original execution', async () => {
  const original = async () => ({ asset: { id: 'actual' } }), f = fixture(original, true)
  installUploadGate(1, 'token', 'synthetic.mp4')
  const pending = f.call({ fileName: 'synthetic.mp4', targetLibrary: 'local', assetType: 'Video' })
  await new Promise(r => setImmediate(r))
  assert.notEqual(globalThis.__mediaInAppAudit.audioBoundaryGate.registered, globalThis.__mediaInAppAudit.audioBoundaryGate.wrapper)
  releaseUploadGate('token'); assert.equal((await pending).asset.id, 'actual')
  cleanupUploadGate('token'); assert.equal(globalThis.__mediaInAppAudit.audioBoundaryGate, undefined)
  assert.equal((await f.call({})).asset.id, 'actual')
})
test('concurrently replaced upload handler is not overwritten', () => {
  const f = fixture(async () => ({}), true)
  installUploadGate(1, 'token', 'synthetic.mp4')
  const concurrent = () => 'other'; f.map.set('video-tool:upload-local-asset-file', concurrent)
  assert.throws(() => cleanupUploadGate('token'), /changed concurrently/)
  assert.equal(f.map.get('video-tool:upload-local-asset-file'), concurrent)
  delete globalThis.__mediaInAppAudit.audioBoundaryGate
})
test('cold coverage cannot pass without successful Chat and Canvas fixtures', async () => {
  const { verifyColdAudioBoundaryState } = require('./audio-boundaries.cjs')
  const report = { observations: [] }
  await verifyColdAudioBoundaryState({ driver: {}, prior: {}, report, assert })
  assert.equal(report.observations[0].status, 'Blocked')
})
test('cold coverage rejects same process before native UI', async () => {
  const { verifyColdAudioBoundaryState } = require('./audio-boundaries.cjs')
  await assert.rejects(verifyColdAudioBoundaryState({
    driver: { main: async () => ({ pid: 123, profile: '/isolated' }) },
    prior: { audioBoundaries: { runtime: { pid: 123, profile: '/isolated' }, coldFixtures: { chat: {}, canvas: {} } } }, report: {}, assert,
  }), /distinct App process/)
})
