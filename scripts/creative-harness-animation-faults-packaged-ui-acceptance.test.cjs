'use strict'

// Fault-target safety checks only; these tests never start Electron or crash a
// renderer. The complete production App evidence is collected by the helper.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { selectAnimationSandbox } = require('./creative-harness-animation-faults-packaged-ui-acceptance.cjs')
const sandbox = (patch = {}) => ({ windowId: 2, webContentsId: 12, destroyed: false, visible: false, animationPage: true, faultMarkerMatched: true, offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, preloadAbsent: true, ...patch })
const select = (windows, patch = {}) => selectAnimationSandbox({ windows, baselineIds: [1], appWebContentsId: 11, ...patch })

test('only a new, hidden, matching, fully isolated animation sandbox can be selected', () => {
  const candidate = sandbox(), main = sandbox({ windowId: 1, webContentsId: 11, visible: true, animationPage: false, offscreen: false, preloadAbsent: false })
  assert.equal(select([main, candidate]), candidate)
  assert.equal(select([candidate], { baselineIds: [1, 2] }), undefined, 'Never inject into a pre-existing window.')
  assert.equal(select([sandbox({ windowId: 20, webContentsId: 11 })]), undefined, 'Always exclude the actual App webContents identity.')
})

test('refuses every weakened isolation property, unrelated document, or missing fault marker', () => {
  for (const patch of [{ destroyed: true }, { visible: true }, { animationPage: false }, { faultMarkerMatched: false }, { offscreen: false }, { sandbox: false }, { contextIsolation: false }, { nodeIntegration: true }, { preloadAbsent: false }]) {
    assert.equal(select([sandbox(patch)]), undefined, JSON.stringify(patch))
  }
})

test('fails closed if more than one new matching sandbox exists', () => {
  assert.throws(() => select([sandbox(), sandbox({ windowId: 3, webContentsId: 13 })]), /ambiguous/u)
})

test('requires an identified real App renderer before any target selection', () => {
  for (const appWebContentsId of [undefined, null, 0, -1, 1.5, '11']) assert.throws(() => select([sandbox()], { appWebContentsId }), /real App renderer/u)
})
