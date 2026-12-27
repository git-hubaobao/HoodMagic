'use strict'
// U06. Real development Electron, WARP, local exports and a file-only restart.
// No remote models, credentials, picker automation or real profile.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { root, applicationRoot, launch, fileHash } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const { toolbox } = require('./project-canvas-fixtures/toolbox-api.cjs')

fs.mkdirSync(path.join(root, 'tmp'), { recursive: true })
const run = fs.mkdtempSync(path.join(root, 'tmp/ux-director-'))
const output = path.join(root, 'output/ux-20261216/C', path.basename(run))
fs.mkdirSync(output, { recursive: true })
const file = path.join(run, 'Director.hoodcreative')
const report = { status: 'Failed', modelCalls: 'Unrun', checks: [], build: {} }
const context = { run, output, report }
const save = () => fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(report, null, 2))
const step = name => { report.stage = name; console.log(name); save() }

async function editor(driver, fresh) {
  await driver.surface(1440, 900)
  await driver.click('.nav-button', ['工具箱', 'Toolbox'])
  await driver.click('[data-return="dir:director"]')
  await driver.click(fresh ? '.director-catalog-header [data-classic-scene]' : '.director-scene-open')
  return driver.wait(() => driver.evaluate(() => {
    const editor = document.querySelector('.director-editor[data-phase="ready"]')
    return editor?.querySelector('.director-viewport canvas')?.width && editor.dataset.sceneId
  }), 'Director viewport and scene identity')
}

async function arrange(d) {
  const catalog = toolbox(d, report)
  report.book = await catalog.create('storyboard', '预演回传')
  report.edit = await catalog.create('editing', '预演剪辑')
  step('Create the scene from the Director directory')
  const id = await editor(d, true)
  const read = () => d.evaluate(id => window.videoTool.getDirectorScene(id), id)
  const before = await read()
  assert.deepEqual(before.content.stage, { format: 'hoodmagic.director', version: 2 })
  assert.equal(before.content.objects.filter(obj => obj.actor).length, 1)
  step('Duplicate and lock the second actor, draw an arc and bind the camera')
  const header = '.director-header-tools button', fields = '.director-inspector-fields button'
  await d.click('.director-object-name', ['角色', 'Person'])
  await d.click(fields, ['复制', 'Duplicate'])
  await d.click('.director-object-row:last-child button:last-child')
  await d.click('.director-object-name', ['角色', 'Person'])
  await d.click('.director-path-buttons button', ['弧线', 'arc'])
  await d.click(fields, ['机位跟拍', 'Follow with camera'])
  await d.click(header, ['撤销', 'Undo'])
  assert.ok(await d.find(fields, ['机位跟拍', 'Follow with camera']))
  await d.click(header, ['重做', 'Redo'])
  assert.ok(await d.find(fields, ['解除跟拍', 'Stop following']))
  await d.capture('U06-actors-follow')
  await d.click(header, ['保存', 'Save'])
  const scene = await d.wait(async () => {
    const saved = await read()
    return saved.revision > before.revision && saved.content.cameras[0].travelWithTarget && saved
  }, 'acknowledged saved scene')
  report.scene = scene
  const actors = scene.content.objects.filter(obj => obj.actor)
  assert.equal(actors.length, 2)
  assert.equal(actors[0].actor.gait, 'walk')
  assert.ok(actors[0].positionKeys.length >= 3)
  assert.ok(actors[1].locked)
  assert.notDeepEqual(actors[1].position, actors[0].position)
  assert.equal(scene.content.cameras[0].targetObjectId, actors[0].id)
  report.checks.push('native input: duplicate, lock, arc, follow, undo, redo, save')
  step('Play and pause, check that the original revision stays unchanged')
  const frame = () => d.evaluate(() => Number(document.querySelector('.director-editor input[type=range][max="119"]').value))
  await d.click('.director-editor button', ['播放预览', 'Play preview'])
  await d.wait(async () => await frame() > 4, 'motion playback')
  await d.click('.director-editor button', ['暂停预览', 'Pause preview'])
  const stopped = await frame()
  await d.delay(400)
  assert.equal(await frame(), stopped)
  assert.equal((await read()).revision, scene.revision)
  report.checks.push('play, pause, no automatic save during playback')
  step('Reject stale scene changes, retain saved scene')
  const stale = await d.evaluate(async (id, revision, content) => {
    try { await window.videoTool.saveDirectorScene({ operationId: crypto.randomUUID(), sceneId: id, expectedRevision: revision, content }) }
    catch (error) { return error.code || error.message }
  }, id, before.revision, before.content)
  assert.match(stale, /revision|conflict/)
  assert.deepEqual((await read()).content, scene.content)
  report.checks.push('stale write rejected: ' + stale)
  const initial = fileHash(file)
  await d.evaluate(() => {
    window.__keys = []
    window.addEventListener('keydown', e => window.__keys.push([e.key, e.ctrlKey, e.defaultPrevented, e.target.className]), true)
  })
  await d.main(() => {
    const audit = globalThis.__mediaInAppAudit
    audit.receipts = []
    for(const [key,handler] of audit.electron.ipcMain._invokeHandlers) {
      if(!key.includes('creative')) continue
      audit.electron.ipcMain._invokeHandlers.set(key,async (event,...args) => {
        try {
          const result = await handler(event,...args)
          audit.receipts.push([key,args[0]?.type,args[0]?.type==='saveProjectFile' ? JSON.stringify(result).slice(0,450) : 'read'])
          return result
        } catch(e) { audit.receipts.push([key,args[0]?.type,e.message]);throw e }
      })
    }
  })
  await d.key('S', ['control'])
  await d.delay(900)
  report.saveState = await d.evaluate(() => ({ keys:window.__keys, notices:document.querySelector('.notification-host')?.innerText }))
  report.saveState.receipts = await d.main(()=>globalThis.__mediaInAppAudit.receipts)
  console.log(report.saveState, initial, fileHash(file))
  await d.wait(() => !fs.existsSync(file + '.lock') && fileHash(file) !== initial, 'project checkpoint', 30000)
  report.checks.push('project checkpoint persisted')
}

async function render(d, kind) {
  step('Render ' + kind + ' from the frozen scene via the production bridge')
  const scene = report.scene
  const request = { operationId: randomUUID(), sceneId: scene.id, expectedRevision: scene.revision,
    shotId: scene.content.activeShotId, kind, spec: { fps: 24, aspect: '16:9', resolution: '720p' },
    ...(kind === 'image' ? { imageFrame: 60 } : {}) }
  const accepted = await d.evaluate(request => window.videoTool.startDirectorExport(request), request)
  const job = await d.wait(async () => {
    const current = await d.evaluate(id => window.videoTool.getDirectorExport(id), accepted.id)
    if (['failed', 'interrupted', 'cancelled'].includes(current.state)) throw Error(JSON.stringify(current))
    if (current.state !== 'completed') await d.delay(400)
    return current.state === 'completed' && current
  }, kind + ' completion', 300000)
  assert.equal(job.sceneRevision, scene.revision)
  assert.equal(job.width, 1280)
  assert.equal(job.height, 720)
  assert.ok(job.contentId && job.previewUrl)
  if (kind === 'video') {
    assert.equal(job.frameCount, 120)
    assert.equal(job.durationSeconds, 5)
  }
  const decoded = await d.evaluate(async job => {
    if (job.kind === 'image') {
      const image = new Image()
      image.src = job.previewUrl
      await image.decode()
      return [image.naturalWidth, image.naturalHeight]
    }
    const video = document.createElement('video')
    const loaded = new Promise((resolve, reject) => {
      video.onloadeddata = resolve
      video.onerror = () => reject(Error(video.error?.message))
    })
    video.src = job.previewUrl
    await loaded
    const result = [video.videoWidth, video.videoHeight, video.duration]
    video.removeAttribute('src'); video.load()
    return result
  }, job)
  assert.deepEqual(decoded, kind === 'image' ? [1280, 720] : [1280, 720, 5])
  report[kind] = job
  report.checks.push('Main rendered and Chromium decoded ' + kind + ' ' + decoded.join(' × '))
  return job
}

async function reopen(d) {
  step('Read from the copied project in a fresh process and empty profile')
  assert.equal(await editor(d, false), report.scene.id)
  const scene = await d.evaluate(id => window.videoTool.getDirectorScene(id), report.scene.id)
  assert.deepEqual(scene.content, report.scene.content)
  assert.equal(scene.revision, report.scene.revision)
  await d.capture('U06-reopened')
  report.checks.push('file-only cold reopen with unchanged scene identity, content and revision')
  const still = await render(d, 'image')
  const video = await render(d, 'video')
  step('Attach the still to the original storyboard cell through Main')
  report.reference = await d.evaluate(async (bookId, exportId) => {
    const api = window.videoTool
    const book = await api.getStoryboardBook(bookId)
    const column = book.columns.find(column => column.kind === 'image')
    const cell = book.cells.find(cell => cell.columnId === column.columnId)
    const target = { bookId, columnId: cell.columnId, rowId: cell.rowId, cellId: cell.cellId }
    await api.attachStoryboardDirectorExport({ commandId: crypto.randomUUID(), exportId, target,
      expectedValueRevision: cell.valueRevision, role: 'reference_image' })
    const previews = await api.getStoryboardCellPreviews(target)
    return { target, director: previews[0]?.source.director }
  }, report.book.id, still.id)
  assert.equal(report.reference.director.exportId, still.id)
  assert.equal(report.reference.director.sceneId, report.scene.id)
  report.checks.push('original storyboard cell references the frozen still')
  step('Append video to the existing edit through Main and verify playback')
  report.timeline = await d.evaluate(async (editProjectId, exportId) => {
    const api = window.videoTool
    const { assetId } = await api.prepareDirectorCanvasAsset(exportId)
    const edit = await api.getEditProject(editProjectId)
    const { project } = await api.applyEditProjectCommand({ editProjectId, type: 'appendAsset', assetId,
      operationId: crypto.randomUUID(), expectedRevision: edit.revision })
    const { sources } = await api.getEditProjectPlayback({ editProjectId, expectedRevision: project.revision })
    return { editProjectId, assetId, clips: project.sequence.tracks.flatMap(track => track.clips.map(clip => clip.id)),
      playable: sources.filter(source => source.url).map(source => source.clipId) }
  }, report.edit.id, video.id)
  assert.equal(report.timeline.clips.length, 1)
  assert.deepEqual(report.timeline.clips, report.timeline.playable)
  report.checks.push('video added to editing timeline with a playable clip')
}

async function audit(phase, project, callback) {
  await launch(context, phase, project, async driver => {
    try { await callback(driver) }
    catch (error) {
      await driver.capture(phase + '-error').catch(() => {})
      report.failureText = await driver.evaluate(() => document.body.innerText.slice(0, 3600)).catch(() => null)
      throw error
    }
  })
}

async function main() {
  console.log(output)
  for (const entry of ['main/index.js', 'renderer/index.html']) report.build[entry] = fileHash(path.join(applicationRoot, 'out', entry))
  await audit('arrange', { file, createTitle: '双人预演' }, arrange)
  const copy = path.join(run, 'Reopened.hoodcreative')
  fs.copyFileSync(file, copy, fs.constants.COPYFILE_EXCL)
  const hash = fileHash(file)
  await audit('reopen', { file: copy }, reopen)
  assert.equal(fileHash(file), hash)
  report.status = 'Passed'
  step('Complete')
}
main().catch(error => { report.error = String(error.stack || error); console.error(error); process.exitCode = 1 }).finally(save)
