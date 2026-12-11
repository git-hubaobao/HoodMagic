'use strict'
// Actual application + Main IPC + controlled image protocol. No provider/network fixture.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')
const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const req = createRequire(path.join(applicationRoot, 'package.json'))
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

async function electronAudit(config) {
  const { app, BrowserWindow, session } = require('electron')
  app.setPath('userData', config.profile)
  const result = { phase: config.phase, status: 'Failed', checks: [], network: [] }
  const done = async error => {
    if (error) result.error = error.stack
    else result.status = 'Passed'
    fs.writeFileSync(path.join(config.output, `${config.phase}.json`), JSON.stringify(result, null, 2))
    console.log(`VIDEO_THUMBNAILS_${result.status.toUpperCase()}: ${config.output}`)
    if (!error && config.keepOpen) {
      BrowserWindow.getAllWindows().find(win => !win.isDestroyed())?.show()
      return
    }
    app.exit(error ? 1 : 0)
  }
  try {
    app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
      (details, callback) => { result.network.push(details.url.split('?')[0]); callback({ cancel: true }) },
    ))
    await import(pathToFileURL(path.join(applicationRoot, 'out/main/index.js')).href)
    await app.whenReady()
    let win
    for (let i = 0; i < 400; i++) {
      win = BrowserWindow.getAllWindows().find(window => !window.isDestroyed() && window.webContents.getURL().includes('index.html'))
      if (win && await win.webContents.executeJavaScript('Boolean(window.videoTool)').catch(() => false)) break
      await delay(50)
    }
    if (!win) throw Error('Application window did not start')
    const ev = (fn, ...args) => win.webContents.executeJavaScript(`(${fn})(${args.map(arg => JSON.stringify(arg)).join(',')})`, true)
    const wait = async (fn, label) => {
      for (let i = 0; i < 240; i++) { if (await ev(fn)) return; await delay(50) }
      throw Error(`Timed out: ${label}`)
    }
    if (config.phase === 'first') {
      const ids = {}
      for (const name of ['landscape', 'portrait', 'absent', 'corrupt']) {
        const uploaded = await ev(async (filePath, name) => window.videoTool.uploadLocalAssetFile({
          assetType: 'Video', targetLibrary: 'local', filePath, fileName: name + '.mp4', name,
        }), config.inputs[name], name)
        if (!uploaded.asset) throw Error(`Upload failed: ${name}`)
        ids[name] = uploaded.asset.id
      }
      const missing = path.join(config.profile, 'video-tool', 'local-assets', ids.absent + '.mp4')
      if (!/^[a-zA-Z0-9_-]+$/.test(ids.absent)) throw Error('Invalid owned fixture identity')
      fs.unlinkSync(missing)
      fs.writeFileSync(path.join(config.output, 'ids.json'), JSON.stringify(ids))
      const state = await ev(async () => window.videoTool.createWorkspaceItem({ kind: 'canvas', title: '视频缩略图验证' }))
      const item = state.workspaceItems.find(item => item.title === '视频缩略图验证')
      await ev(async (id, assetId) => {
        await window.videoTool.setActiveWorkspaceItem(id)
        const workflow = await window.videoTool.getWorkflowForCanvasItem(id)
        const asset = await window.videoTool.getAsset(assetId)
        await window.videoTool.saveWorkflow({ workflow: { ...workflow, nodes: [{
          id: 'thumbnail-video-node', type: 'video_asset', position: { x: 100, y: 80 },
          data: { assetId: asset.id, assetUrl: asset.assetUrl, name: asset.name, status: 'Active', namespace: 'public' },
        }], edges: [] }, expectedRevision: workflow.revision })
      }, item.id, ids.landscape)
    }
    const assets = await ev(async () => (await window.videoTool.listAssets({ libraryKind: 'local' })).items)
    for (const name of ['landscape', 'portrait']) {
      const asset = assets.find(asset => asset.name === name)
      if (asset?.previewState !== 'ready' || !asset.thumbnailUrl?.startsWith('hoodmagic-image://workbench/'))
        throw Error(`Missing Main cover: ${name}`)
      if (asset.localFilePath || asset.contentHash) throw Error('Main-only original fields escaped IPC')
    }
    if (assets.find(asset => asset.name === 'corrupt')?.originalAvailability !== 'available' ||
      assets.find(asset => asset.name === 'corrupt')?.previewState !== 'failed') throw Error('Corrupt cover misclassified')
    if (assets.find(asset => asset.name === 'absent')?.originalAvailability !== 'missing') throw Error('Missing original misclassified')
    result.checks.push('production-upload-list-IPC-cover-and-availability')
    result.assets = assets
    if (config.phase === 'restart') {
      const first = JSON.parse(fs.readFileSync(path.join(config.output, 'first.json'), 'utf8'))
      for (const name of ['landscape', 'portrait']) {
        if (first.assets.find(asset => asset.name === name).thumbnailUrl !== assets.find(asset => asset.name === name).thumbnailUrl)
          throw Error('Restart changed a cover identity')
      }
      result.checks.push('cross-process-restart-reuses-cover-identities')
    }
    win.reload()
    await wait(() => Boolean(document.querySelector('.workflow-node .node-upload-trigger')), 'video node')
    await ev(() => document.querySelector('.workflow-node .node-upload-trigger').click())
    await wait(() => [...document.querySelectorAll('.node-upload-menu button')].some(button => /素材库选择|Choose from assets/.test(button.textContent)), 'library action')
    await ev(() => [...document.querySelectorAll('.node-upload-menu button')].find(button => /素材库选择|Choose from assets/.test(button.textContent)).click())
    await wait(() => document.querySelectorAll('.canvas-asset-list img').length >= 2 &&
      [...document.querySelectorAll('.canvas-asset-list img')].every(image => image.complete && image.naturalWidth > 0), 'decoded Main covers')
    const facts = await ev(() => ({
      players: document.querySelectorAll('.canvas-asset-list video,.canvas-asset-list audio').length,
      rows: [...document.querySelectorAll('.canvas-asset-item')].map(row => ({
        text: row.textContent, disabled: row.disabled, state: row.querySelector('[data-preview-state]')?.dataset.previewState,
      })),
    }))
    if (facts.players || !facts.rows.some(row => row.text.includes('corrupt') && !row.disabled && row.state === 'preview_failed') ||
      !facts.rows.some(row => row.text.includes('absent') && row.disabled && row.state === 'missing')) throw Error('Drawer state/selection regression')
    result.facts = facts
    result.checks.push('actual-drawer-decoded-images-no-list-players-preview-failure-selectable')
    for (const sample of [{ width: 1440, height: 900, zoom: 1 }, { width: 1024, height: 768, zoom: 1.25 }]) {
      win.setSize(sample.width, sample.height); win.webContents.setZoomFactor(sample.zoom)
      await delay(300)
      const name = `${config.phase}-${sample.width}-${sample.zoom}.png`
      fs.writeFileSync(path.join(config.output, name), (await win.webContents.capturePage()).toPNG())
    }
    if (result.network.length) throw Error('Unexpected renderer/application network')
    result.checks.push('isolated-profile-offline-normal-and-narrow-window')
    await done()
  } catch (error) { await done(error) }
}

async function run() {
  const parent = path.join(root, 'tmp/video-asset-thumbnails')
  fs.mkdirSync(parent, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(parent, 'electron-'))
  const output = path.join(root, 'output/video-asset-thumbnails', path.basename(temporary))
  fs.mkdirSync(output, { recursive: true })
  const profile = path.join(temporary, 'profile'); fs.mkdirSync(profile)
  const inputs = {}
  const ffmpeg = req.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
  for (const [name, size, color] of [['landscape', '320x180', 'red'], ['portrait', '180x320', 'blue'], ['absent', '320x180', 'yellow']]) {
    inputs[name] = path.join(temporary, name + '.mp4')
    const encoded = cp.spawnSync(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
      '-i', `color=c=${color}:s=${size}:r=12`, '-t', '2', '-an', '-c:v', 'libx264', '-n', inputs[name]],
    { windowsHide: true, timeout: 15000 })
    if (encoded.status !== 0) throw Error(`Fixture encode failed: ${encoded.stderr}`)
  }
  inputs.corrupt = path.join(temporary, 'corrupt.mp4'); fs.writeFileSync(inputs.corrupt, 'invalid local fixture')
  for (const phase of ['first', 'restart']) {
    const configPath = path.join(temporary, phase + '.json')
    const keepOpen = process.argv.includes('--keep-open') && phase === 'restart'
    fs.writeFileSync(configPath, JSON.stringify({ profile, inputs, output, phase, keepOpen }))
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
    const child = cp.spawn(req('electron'), [__filename, '--electron-audit', configPath], {
      cwd: applicationRoot, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    })
    const log = fs.openSync(path.join(output, phase + '-process.log'), 'w')
    child.stdout.on('data', bytes => { fs.writeSync(log, bytes); process.stdout.write(bytes) })
    child.stderr.on('data', bytes => fs.writeSync(log, bytes))
    const deadline = keepOpen ? undefined : setTimeout(() => child.kill(), 90000)
    const code = await new Promise((yes, no) => { child.once('error', no); child.once('close', yes) })
    clearTimeout(deadline); fs.closeSync(log)
    if (code !== 0) throw Error(`Electron audit failed: ${output}`)
  }
  console.log(`Passed: ${output}`)
}
if (process.argv.includes('--electron-audit')) electronAudit(JSON.parse(fs.readFileSync(process.argv[3], 'utf8')))
else run().catch(error => { console.error(error); process.exitCode = 1 })
