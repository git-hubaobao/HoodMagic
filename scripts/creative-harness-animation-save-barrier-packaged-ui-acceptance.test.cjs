'use strict'

// Offline checks only. No Electron process, user profile, Renderer, or provider.
const test = require('node:test')
const assert = require('node:assert/strict')
const { installAnimationSaveFault, controlAnimationSaveFault, assertSameSaveIdentity } = require('./creative-harness-animation-save-barrier-packaged-ui-acceptance.cjs')

test('animation save fault instrumentation remains narrowly scoped and restores its owner', async t => {
  const token = 'offline-token', animationId = 'offline-animation', senderId = 9
  const request = { operationId: '00000000-0000-4000-8000-000000000001', animationId, expectedRevision: 3, content: { title: 'offline', source: 'test source' } }
  const event = { sender: { id: senderId } }
  const calls = [], original = async (...args) => { calls.push(args); return { id: animationId, revision: 4 } }
  const ipcMain = { _invokeHandlers: new Map([['creative:animation', original]]) }
  let installed = false
  const control = action => controlAnimationSaveFault({ ipcMain }, { token, action })
  try {
    await t.test('unsupported handler storage and missing identity fail closed', () => {
      assert.throws(() => installAnimationSaveFault({ ipcMain: {} }, { token, animationId, webContentsId: senderId }), /Map is unavailable/u)
      assert.throws(() => installAnimationSaveFault({ ipcMain }, { token, animationId, webContentsId: 0 }), /Incomplete/u)
      assert.throws(() => installAnimationSaveFault({ ipcMain: { _invokeHandlers: new Map() } }, { token, animationId, webContentsId: senderId }), /handler is unavailable/u)
      assert.equal(ipcMain._invokeHandlers.get('creative:animation'), original)
    })
    // Recreate from source to exercise the same closure-free serialization used
    // by ElectronApplication.evaluate. This must not depend on module locals.
    const installInMain = Function('return (' + installAnimationSaveFault.toString() + ')')()
    const result = installInMain({ ipcMain }, { token, animationId, webContentsId: senderId })
    installed = true; assert.equal(result.installed, true)
    const wrapped = ipcMain._invokeHandlers.get('creative:animation')
    await t.test('only the exact sender, action, and new animation are intercepted', async () => {
      await assert.rejects(wrapped(event, 'save', [request]), /creative_animation_save_barrier_injected_failure/u)
      assert.equal(calls.length, 0)
      await wrapped({ sender: { id: 10 } }, 'save', [request])
      await wrapped(event, 'save', [{ ...request, animationId: 'another-animation' }])
      await wrapped(event, 'get', [animationId])
      assert.equal(calls.length, 3)
      const log = control('read'); assert.equal(log.attempts.length, 1); assert.equal(log.attempts[0].result, 'injected-rejection')
      assert.equal(log.attempts[0].payloadJson, JSON.stringify(request))
      assert.throws(() => installInMain({ ipcMain }, { token: 'another', animationId, webContentsId: senderId }), /already installed/u)
    })
    await t.test('fault removal delegates the unchanged request to original Main once', async () => {
      await assert.rejects(wrapped(event, 'save', [request]), /injected_failure/u)
      const disabled = control('disable'); assert.equal(disabled.enabled, false)
      const saved = await wrapped(event, 'save', [request]); assert.deepEqual(saved, { id: animationId, revision: 4 })
      assert.equal(calls.length, 4); assert.equal(calls[3][2][0], request)
      const log = control('read'), identity = assertSameSaveIdentity(log.attempts, { animationId, expectedRevision: 3, source: request.content.source })
      assert.equal(identity.operationId, request.operationId); assert.equal(identity.attempts, 3)
      assert.equal(log.attempts.filter(row => row.result === 'production-success').length, 1)
      assert.equal(log.attempts.at(-1).returnedRevision, 4)
      log.attempts[0].result = 'tampered-return-value'
      assert.equal(control('read').attempts[0].result, 'injected-rejection')
      assert.throws(() => assertSameSaveIdentity([{ ...log.attempts[0], operationId: 'different' }], { animationId, expectedRevision: 3, source: request.content.source }), /match/u)
    })
    await t.test('token mismatch and foreign replacement can never be overwritten', () => {
      assert.throws(() => controlAnimationSaveFault({ ipcMain }, { token: 'foreign', action: 'restore' }), /token mismatch/u)
      assert.equal(ipcMain._invokeHandlers.get('creative:animation'), wrapped)
      const foreign = () => 'another owner'
      ipcMain._invokeHandlers.set('creative:animation', foreign)
      assert.throws(() => control('restore'), /refusing to overwrite another handler/u)
      assert.equal(ipcMain._invokeHandlers.get('creative:animation'), foreign)
      // Only this offline fixture owns both references. Put its own wrapper
      // back to test the normal restoration path; no production App is used.
      ipcMain._invokeHandlers.set('creative:animation', wrapped)
      const restored = control('restore'); installed = false
      assert.equal(restored.restored, true); assert.equal(ipcMain._invokeHandlers.get('creative:animation'), original)
      assert.throws(() => control('read'), /token mismatch/u)
    })
  } finally { if (installed) control('restore') }
})
