'use strict'
// Production-bundle audit. No application API, IPC handler, database service,
// rendering service or provider endpoint is replaced. Only save-picker choices
// select an owned local evidence path; all mutations are native UI actions.
const { app, BrowserWindow, dialog, session } = require('electron')
const fs = require('node:fs'), path = require('node:path'), { pathToFileURL } = require('node:url')
const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const within = (root, value) => { const p = path.relative(root, value); return !!p && !path.isAbsolute(p) && p !== '..' && !p.startsWith('..' + path.sep) }
if (!within(path.join(config.applicationRoot, 'tmp'), config.profile) || !within(path.join(config.root, 'output'), config.output) || app.getPath('userData') !== config.profile) throw Error('Invalid isolated Director Main/UI profile')
app.setAppPath(config.applicationRoot); app.setName('HoodMagic'); app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
const result = { kind: 'production-main-preload-app-director', phase: config.phase, actualUserData: app.getPath('userData'), checks: [], network: [], windows: [], messages: [] }
const saves = []
let finished = false, window
const emit = text => { fs.appendFileSync(path.join(config.output, config.phase + '-steps.log'), new Date().toISOString() + ' ' + text + '\n'); console.log('[director Main/UI] ' + text) }
const finish = error => {
  if (finished) return; finished = true; result.ok = !error; result.finishedAt = new Date().toISOString()
  if (error) result.error = String(error.stack || error)
  fs.writeFileSync(path.join(config.output, config.phase + '-result.json'), JSON.stringify(result, null, 2), { flag: 'wx' })
  if (error) app.exit(1)
  else { const forced = setTimeout(() => app.exit(2), 20000); forced.unref(); app.quit() }
}
process.on('uncaughtException', finish); process.on('unhandledRejection', finish)
dialog.showOpenDialog = async () => { throw Error('Unexpected open-file picker') }
dialog.showSaveDialog = async () => { const filePath = saves.shift(); if (!filePath || !within(config.output, filePath)) throw Error('Unexpected save-file picker'); emit('save-picker ' + path.basename(filePath)); return { canceled: false, filePath } }
dialog.showMessageBox = async () => { throw Error('Unexpected native confirmation') }
require('node:diagnostics_channel').channel('undici:request:create').subscribe(() => { result.network.push('main'); finish(Error('Offline acceptance attempted Main network')) })
app.on('browser-window-created', (_event, candidate) => {
  candidate.webContents.on('did-finish-load', () => { result.windows.push({ url: path.basename(candidate.webContents.getURL()), sandbox: candidate.webContents.getLastWebPreferences().sandbox, contextIsolation: candidate.webContents.getLastWebPreferences().contextIsolation, nodeIntegration: candidate.webContents.getLastWebPreferences().nodeIntegration }) })
  candidate.webContents.on('console-message', (_event, level, message) => { if (level >= 2 && result.messages.length < 100) result.messages.push(String(message).slice(0, 1500)) })
  candidate.webContents.on('render-process-gone', (_event, details) => { if (!finished) finish(Error('Renderer exited: ' + details.reason)) })
})
const wait = async (fn, label, milliseconds = 30000) => { const started = Date.now(); for (;;) { const value = await fn(); if (value) return value; if (Date.now() - started > milliseconds) throw Error('Timed out: ' + label); await new Promise(resolve => setTimeout(resolve, 80)) } }
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => { result.network.push({ kind: 'renderer', method: details.method }); callback({ cancel: true }) })
  window = await wait(() => BrowserWindow.getAllWindows().find(candidate => /\/renderer\/index.html/.test(candidate.webContents.getURL()) && !candidate.webContents.isLoading()), 'production Main window')
  const prefs = window.webContents.getLastWebPreferences()
  if (prefs.nodeIntegration || !prefs.contextIsolation || !prefs.sandbox) throw Error('Production security settings changed')
  result.security = { nodeIntegration: prefs.nodeIntegration, contextIsolation: prefs.contextIsolation, sandbox: prefs.sandbox }
  window.setSize(1500, 960); window.webContents.setBackgroundThrottling(false); window.show(); window.focus()
  const ev = (fn, ...args) => window.webContents.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')', true)
  const paint = () => ev(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const capture = async name => { await paint(); const image = await window.webContents.capturePage(); if (image.isEmpty()) throw Error('Empty screenshot'); fs.writeFileSync(path.join(config.output, config.phase + '-' + name + '.png'), image.toPNG(), { flag: 'wx' }) }
  const click = async (selector, text) => {
    const point = await wait(() => ev((selector, text) => {
      const element = [...document.querySelectorAll(selector)].find(item => item.getClientRects().length && !item.disabled && (!text || item.textContent.trim() === text || item.getAttribute('aria-label') === text))
      if (!element) return null; element.scrollIntoView({ block: 'nearest' }); const r = element.getBoundingClientRect()
      const x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2), hit = document.elementFromPoint(x, y)
      if (!hit || !element.contains(hit)) return null
      return { x, y }
    }, selector, text), 'click ' + selector + ' ' + (text || ''))
    window.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 }); window.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 }); await paint()
  }
  const key = code => { window.webContents.sendInputEvent({ type: 'keyDown', keyCode: code }); window.webContents.sendInputEvent({ type: 'keyUp', keyCode: code }) }
  const set = async (selector, value, commit = true) => { await ev((selector, value) => { const input = document.querySelector(selector); if (!input) throw Error('Missing field'); input.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })) }, selector, String(value)); if (commit) key('Return'); await paint() }
  const scene = () => ev(async () => { const id = document.querySelector('.director-editor')?.dataset.sceneId; return id ? window.videoTool.getDirectorScene(id) : null })
  const save = async () => { await click('.director-header-tools button', '保存'); await wait(() => ev(() => document.querySelector('.director-editor')?.dataset.dirty === 'false' && [...document.querySelectorAll('.director-header-tools button')].some(button => button.textContent.trim() === '保存' && !button.disabled)), 'acknowledged scene save'); return scene() }
  const ready = () => wait(() => ev(() => document.querySelector('.director-editor')?.dataset.phase === 'ready' && document.querySelector('.director-viewport canvas')?.width > 0), 'real Director editor')
  await wait(() => ev(() => !!window.videoTool && !!document.querySelector('.app-shell .sidebar') && !!document.querySelector('.app-shell .app-workspace > .workspace-content') && !document.querySelector('.loading-pane')), 'complete AppShell')
  await click('.sidebar button', '导演台')
  if (config.phase === 'restart') {
    await wait(() => ev(() => !!document.querySelector('.director-editor') || !!document.querySelector('.director-scene-open')), 'restored Director workspace')
    if (!(await ev(() => !!document.querySelector('.director-editor')))) await click('.director-scene-open')
    await ready()
    result.scene = await scene()
    if (JSON.stringify(result.scene) !== JSON.stringify(config.previous.scene)) throw Error('Cross-process scene differs')
    result.exports = await ev(id => window.videoTool.listDirectorExports(id), result.scene.id)
    if (result.exports.length !== config.previous.exports.length || result.exports.some(job => job.state !== 'completed')) throw Error('Cross-process export state differs')
    await capture('persisted-editor')
    await click('.director-more-actions > button'); await click('[role=menuitem]', '导出任务')
    const video = result.exports.find(job => job.kind === 'video')
    await click('[data-export-id="' + video.id + '"] .director-job-thumbnail')
    await wait(() => ev(() => { const video = document.querySelector('.director-preview-dialog video'); return video?.videoWidth > 0 }), 'restarted original video')
    await capture('persisted-video-preview'); await click('.director-preview-dialog button', '关闭预览')
    await click('.director-jobs-dialog button', '关闭')
    result.checks.push('cross-process-scene-equality', 'cross-process-exports', 'restarted-original-preview')
  } else {
    await click('.director-catalog-header button', '新建场景'); await ready()
    await set('input[aria-label="场景名称"]', 'Main UI 联合验收')
    await click('.director-palette button', '方体')
    result.created = await save(); if (result.created.content.objects.length !== 4) throw Error('UI object addition was not persisted')
    await click('.director-stage-toolbar button', '调整镜头')
    const before = result.created.content.cameras[0].keyframes[0].position
    const center = await ev(() => { const r = document.querySelector('.director-viewport canvas').getBoundingClientRect(); return { x: Math.round(r.x + r.width * .55), y: Math.round(r.y + r.height * .45) } })
    window.webContents.sendInputEvent({ type: 'mouseDown', ...center, button: 'left', clickCount: 1 })
    for (let i = 1; i <= 10; i++) { window.webContents.sendInputEvent({ type: 'mouseMove', x: center.x + i * 8, y: center.y + i * 2, modifiers: ['leftButtonDown'] }); await new Promise(resolve => setTimeout(resolve, 20)) }
    window.webContents.sendInputEvent({ type: 'mouseUp', x: center.x + 80, y: center.y + 20, button: 'left', clickCount: 1 }); await paint()
    await click('.director-timeline button', '记录机位')
    const moved = await save()
    if (JSON.stringify(before) === JSON.stringify(moved.content.cameras[0].keyframes[0].position)) throw Error('Native camera drag did not persist')
    await click('.director-timeline button', '运镜预设'); await click('[role=menuitem]', '环绕主体'); await click('.director-preset-controls button', '应用预设')
    result.scene = await save()
    if (result.scene.content.cameras.length !== 2 || result.scene.content.shots.length !== 2) throw Error('UI preset did not preserve the first shot')
    await wait(() => ev(() => [...document.querySelectorAll('.director-keyframe-preview img')].length >= 2 && [...document.querySelectorAll('.director-keyframe-preview img')].every(i => i.complete && i.naturalWidth > 0)), 'actual keyframe thumbnails')
    result.overlayGeometry = []
    for (const [width, height, zoom] of [[1500,960,1],[980,640,1],[980,640,1.25],[980,640,1.5]]) {
      window.setSize(width, height); window.webContents.setZoomFactor(zoom); await paint(); await paint()
      await ev(() => document.querySelector('.director-viewport').scrollIntoView({ block: 'center' })); await paint()
      const geometry = await ev(() => {
        const viewport = document.querySelector('.director-viewport'), label = viewport.querySelector('.director-view-label'), composition = viewport.querySelector('.director-composition-frame>span'), hint = viewport.querySelector('.director-viewport-hint')
        const rect = element => { const r = element.getBoundingClientRect(); return { left:r.left, right:r.right, top:r.top, bottom:r.bottom, width:r.width, height:r.height } }
        const v=rect(viewport), a=rect(label), b=rect(composition), h=rect(hint), stage=rect(viewport.closest('.director-stage')), body=rect(viewport.closest('.director-editor-body'))
        const overlaps = (a,b) => Math.min(a.right,b.right)-Math.max(a.left,b.left)>1 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1
        if (!h.width || !h.height || getComputedStyle(hint).display==='none') throw Error('Camera instructions were hidden')
        if (overlaps(a,b) || overlaps(b,h) || overlaps(a,h)) throw Error('Camera overlay labels overlap: '+JSON.stringify({a,b,h}))
        if (h.left<v.left || h.right>v.right+1 || h.bottom>v.bottom+1 || b.right>v.right+1) throw Error('Camera labels escaped viewport')
        if (h.bottom>stage.bottom+1 || h.bottom>body.bottom+1 || h.top<stage.top || h.top<body.top) throw Error('Camera instructions clipped by editor body')
        return { viewport:v, viewLabel:a, compositionLabel:b, hint:h, stage, body }
      })
      result.overlayGeometry.push({ width, height, zoom, ...geometry }); await capture('camera-overlays-'+width+'-'+Math.round(zoom*100))
    }
    window.setSize(1500,960); window.webContents.setZoomFactor(1); await paint(); await paint()
    await capture('saved-scene-and-keyframes')
    await click('.director-back'); await wait(() => ev(() => !!document.querySelector('.director-scene-art img')?.naturalWidth), 'persisted scene preview'); await capture('saved-scene-catalog')
    await click('.director-scene-open'); await ready()
    const complete = async (oldIds, filename) => {
      await wait(() => ev(() => !!document.querySelector('.director-jobs-dialog')), 'jobs dialog')
      const job = await wait(async () => { const jobs = await ev(id => window.videoTool.listDirectorExports(id), result.scene.id), job = jobs.find(item => !oldIds.includes(item.id)); if (job && ['failed', 'cancelled', 'interrupted'].includes(job.state)) throw Error('Real export failed: ' + JSON.stringify(job)); return job?.state === 'completed' ? job : null }, 'real export completion ' + filename, 180000)
      await wait(() => ev(id => document.querySelector('[data-export-id="' + id + '"]')?.dataset.state === 'completed', job.id), 'completed UI receipt')
      saves.push(path.join(config.output, filename)); await click('[data-export-id="' + job.id + '"] button', '导出原件')
      await wait(() => fs.existsSync(path.join(config.output, filename)) && fs.statSync(path.join(config.output, filename)).size > 0, 'real original file')
      await capture('completed-' + filename.replace(/\..+$/, ''))
      if (job.kind === 'video') {
        await click('[data-export-id="' + job.id + '"] .director-job-thumbnail')
        result.playback = await wait(() => ev(async () => { const video = document.querySelector('.director-preview-dialog video'); if (!video?.videoWidth) return null; video.muted = true; await video.play(); await new Promise(resolve => setTimeout(resolve, 250)); video.pause(); return { width: video.videoWidth, height: video.videoHeight, duration: video.duration, currentTime: video.currentTime } }), 'actual MP4 playback')
        if (!(result.playback.currentTime > 0)) throw Error('Video playback did not advance')
        await capture('actual-video-playback'); await click('.director-preview-dialog button', '关闭预览')
      }
      await click('.director-jobs-dialog button', '关闭'); return job
    }
    const currentIds = async () => (await ev(id => window.videoTool.listDirectorExports(id), result.scene.id)).map(job => job.id)
    let ids = await currentIds(); await click('.director-export-menu > button'); await click('[role=menuitem]', '运镜视频'); await complete(ids, 'camera-original.mp4')
    ids = await currentIds(); await click('.director-export-menu > button'); await click('[role=menuitem]', '当前关键帧'); await complete(ids, 'current-frame.png')
    for (const [label, filename] of [['俯视轨迹图','trajectory-top.png'],['侧式轨迹图','trajectory-side.png'],['当前视角轨迹图','trajectory-editor.png']]) {
      ids = await currentIds(); await click('.director-header-tools button', '导出'); await click('[role=menuitem]', label); await complete(ids, filename)
    }
    saves.push(path.join(config.output, 'keyframes.zip')); await click('.director-export-menu > button'); await click('[role=menuitem]', '全部关键帧')
    await wait(() => fs.existsSync(path.join(config.output, 'keyframes.zip')) && fs.statSync(path.join(config.output, 'keyframes.zip')).size > 0, 'real keyframe archive', 120000)
    await wait(() => ev(() => [...document.querySelectorAll('.notification-card')].some(card => card.textContent.includes('关键帧 PNG 已导出'))), 'keyframe completion receipt')
    result.scene = await scene(); result.exports = await ev(id => window.videoTool.listDirectorExports(id), result.scene.id)
    if (result.exports.length !== 5 || result.exports.some(job => job.state !== 'completed' || job.sceneRevision !== result.scene.revision)) throw Error('Production export identity/revision mismatch')
    await capture('all-exports-complete')
    result.checks.push('native-ui-create-edit-save', 'native-camera-drag', 'preset-preserves-original-shot', 'real-keyframe-previews', 'SQLite-backed-scene-preview', 'ui-video-still-three-trajectories', 'actual-MP4-playback', 'ui-keyframe-ZIP')
  }
  if (saves.length || result.network.length) throw Error('Native save queue or network invariant failed')
  const privateWindows = BrowserWindow.getAllWindows().filter(candidate => candidate !== window)
  if (privateWindows.length) throw Error('Private render windows leaked: ' + privateWindows.length)
  if (result.windows.some(info => info.nodeIntegration || !info.contextIsolation || !info.sandbox)) throw Error('A window security contract failed')
  result.privateWindowsRemaining = 0; emit('all assertions passed; orderly production shutdown'); finish()
}).catch(async error => { if (window && !window.isDestroyed()) { try { result.failureDom = await window.webContents.executeJavaScript('document.body.innerText'); fs.writeFileSync(path.join(config.output, config.phase + '-failure.png'), (await window.webContents.capturePage()).toPNG()) } catch {} } finish(error) })
setTimeout(() => finish(Error('Director Main/UI scenario deadline')), 540000).unref()
import(pathToFileURL(path.join(config.applicationRoot, 'out/main/index.js')).href).catch(finish)
