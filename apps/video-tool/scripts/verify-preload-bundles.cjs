'use strict'

const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const mediaMethods = [
  'readSession', 'setMode', 'saveDraft', 'download', 'submit', 'close',
  'onSessionChanged', 'notifyPlayback', 'onPlaybackChanged',
  'captureVideoAnnotationFrame', 'loadVideoAnnotationDocument', 'saveVideoAnnotationDocument',
  'projectVideoAnnotationDocument', 'saveVideoAnnotationTarget',
  'listAssets', 'importVideoDocument', 'importLocalAssets', 'markDraftChanged',
]

/** Build-time load check, not a replacement for the real Electron acceptance. */
function checkPreload(source, filename) {
  const exposed = new Map()
  const ipcRenderer = {
    invoke: () => Promise.resolve(undefined),
    on() {}, send() {}, removeListener() {},
  }
  const electron = { contextBridge: { exposeInMainWorld: (key, value) => exposed.set(key, value) }, ipcRenderer }
  const context = vm.createContext({
    require(name) {
      if (name !== 'electron') throw Error(`Sandbox preload must be self-contained; unsupported require(${JSON.stringify(name)}) in ${filename}`)
      return electron
    },
    process: { env: {}, argv: [] },
    window: { addEventListener() {} },
    document: { querySelectorAll: () => [], getElementById: () => null },
    module: { exports: {} }, exports: {},
    setTimeout, clearTimeout, console,
  })
  new vm.Script(source, { filename }).runInContext(context, { timeout: 2_000 })
  if (filename === 'index.cjs') {
    if (!exposed.has('videoTool') || [...exposed.keys()].some(key => !['videoTool', 'hoodmagic'].includes(key)))
      throw Error('Main preload exposed an unexpected window role.')
    const api = exposed.get('videoTool')
    const retired = ['chatMediaSessions', 'openChatMediaWindow', 'createConversation',
      'createVideoTask', 'regenerateVideoTask', 'createImageTask', 'regenerateImageTask']
    if (retired.some(name => name in api)) throw Error('Retired production bridge exposed by main preload.')
    const methods = [...mediaMethods, 'recoverSubmission', 'cancelGeneration']
    const bridge = api.canvasMediaSessions
    if (!bridge || Object.keys(bridge).sort().join() !== [...methods].sort().join() ||
        methods.some(method => typeof bridge[method] !== 'function')) {
      throw Error('Canvas media sessions must expose exactly their narrow session bridge.')
    }
    if (exposed.has('chatMediaWindow') || exposed.has('canvasMediaWindow')) throw Error('Retired media roles must not be exposed.')
  }
  return exposed
}

function verifyPreloadBundles(directory = path.join(__dirname, '..', 'out', 'preload')) {
  for (const entry of ['index.cjs', 'startupRecovery.cjs', 'directorRender.cjs']) {
    checkPreload(fs.readFileSync(path.join(directory, entry), 'utf8'), entry)
  }
  for (const entry of ['chatMediaWindow.cjs', 'canvasMediaWindow.cjs']) {
    if (fs.existsSync(path.join(directory, entry))) throw Error(`Retired media preload remains in build: ${entry}`)
  }
}

if (require.main === module) verifyPreloadBundles()
module.exports = { checkPreload, verifyPreloadBundles }
