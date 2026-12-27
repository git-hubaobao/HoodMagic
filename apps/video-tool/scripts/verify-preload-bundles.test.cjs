'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { checkPreload, verifyPreloadBundles } = require('./verify-preload-bundles.cjs')

test('rejects a sibling bundle require that an Electron sandbox cannot load', () => {
  assert.throws(() => checkPreload('require("./chunks/shared.cjs")', 'index.cjs'), /self-contained/)
})
test('rejects a retired media role exposed by the Main preload', () => {
  assert.throws(() => checkPreload('require("electron").contextBridge.exposeInMainWorld("chatMediaWindow", {})', 'index.cjs'), /unexpected window role/)
})
test('loads all current built entry points with only the sandbox Electron import', () => {
  verifyPreloadBundles()
})
test('rejects old production methods even when exposed on the main window role', () => {
  for (const method of ['chatMediaSessions', 'openChatMediaWindow', 'createConversation', 'createVideoTask', 'createImageTask']) {
    assert.throws(() => checkPreload(
      `require("electron").contextBridge.exposeInMainWorld("videoTool", { ${method}: {} })`, 'index.cjs',
    ), /Retired production bridge/)
  }
})
test('Canvas sessions allow annotation saving but reject an ordinary task API', () => {
  const built = fs.readFileSync(path.join(__dirname, '../out/preload/index.cjs'), 'utf8')
  const main = checkPreload(built, 'index.cjs').get('videoTool')
  const api = main.canvasMediaSessions
  assert.equal('chatMediaSessions' in main, false)
  assert.equal(typeof api.projectVideoAnnotationDocument, 'function')
  assert.equal(typeof api.saveVideoAnnotationTarget, 'function')
  assert.equal(typeof api.importLocalAssets, 'function')
  assert.equal(api.createVideoTask, undefined)
  const namespaces = JSON.stringify({ canvasMediaSessions: [...Object.keys(api), 'createVideoTask'] })
  assert.throws(() => checkPreload(
    `require("electron").contextBridge.exposeInMainWorld("videoTool",Object.fromEntries(Object.entries(${namespaces}).map(([name,keys])=>[name,Object.fromEntries(keys.map(key=>[key,()=>{}]))])))`,
    'index.cjs',
  ), /exactly their narrow session bridge/)
})
