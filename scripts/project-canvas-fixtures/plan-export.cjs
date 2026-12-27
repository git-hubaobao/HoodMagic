'use strict'
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { launch, root, fileHash } = require('./plan-electron.cjs')
const { proof } = require('./plan-shots.cjs')
const { wait } = require('../media-in-app-editing/electron-driver.cjs')

const frameBytes = 32 * 18 * 3
function decode(file, count) {
  const ffmpeg = require('node:module').createRequire(path.join(root, 'apps/video-tool/package.json')).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
  const result = spawnSync(ffmpeg, ['-nostdin','-v','error','-xerror','-i',file,'-map','0:v:0','-vsync','0',
    '-vf','scale=32:18:flags=area','-pix_fmt','rgb24','-f','rawvideo','pipe:1'], { windowsHide: true, timeout: 30000, maxBuffer: 2**21 })
  assert.equal(result.status, 0, String(result.stderr))
  assert.equal(result.stdout.length, count * frameBytes, 'unexpected decoded frame count')
  return result.stdout
}
const frame = (data, i) => data.subarray(i * frameBytes, (i + 1) * frameBytes)
const distance = (a,b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / frameBytes

// Compare sampled frames to the actual synthetic request bodies' output files, not labels.
function verifyFrames(file, { report, run }) {
  const decoded = decode(file, 510)
  const samples = report.hashes.map((hash,i) => {
    const input = path.join(run, `offline-shot-${i+1}.mp4`)
    assert.equal(fileHash(input),hash)
    return decode(input,120)
  })
  const positions = report.source.targets.map((nodeId, i) => {
    const selection = report.source.selections.find(s => s.nodeId === nodeId)
    const offset = 60 + i * 150
    if (!selection) {
      assert.equal(report.mode,'timeout'); assert.equal(i,1)
      const gap = decoded.subarray(offset * frameBytes, (offset+150) * frameBytes)
      assert(gap.every(v => v <= 5), 'expected 150 black frames at shot two')
      return { offset, blackFrames: 150 }
    }
    const index = report.hashes.indexOf(selection.original.sha256)
    const differences = [1,2,3,4].map(t => {
      const scores = samples.map(input => distance(frame(decoded,offset + t*30),frame(input,t*24)))
      assert(scores[index] < 10 && scores.every((v,j) => j === index || v > 25), JSON.stringify(scores))
      return scores[index]
    })
    return { offset, input: selection.original.sha256, differences }
  })
  return { frames: 510, positions, decodedHash: createHash('sha256').update(decoded).digest('hex') }
}

async function exportEdit(driver, trace, project, ctx, phase) {
  const { report, output, stage, passed } = ctx
  stage(`${phase}: verify every clip original and render real MP4`)
  const editProjectId = report.source.edit.editProjectId, pin = { editProjectId, expectedRevision: project.revision }
  assert.equal(project.id, editProjectId)
  const clips = [...project.sequence.tracks[0].clips].sort((a,b) => a.startMs-b.startMs)
  const expected = [report.source.title, ...report.source.selections].map(c => c.original)
  assert.deepEqual(clips.map(c => c.source.assetId), expected.map(o => `${o.sha256}.mp4`))
  const { sources } = await driver.evaluate(pin => window.videoTool.getEditProjectPlayback(pin),pin)
  assert.equal(sources.length, clips.length)
  trace.playback = []
  for (const [i,c] of clips.entries()) {
    const original = await proof(driver,sources.find(s => s.clipId === c.id).url,'video')
    assert.deepEqual(original, expected[i]); trace.playback.push({clipId:c.id, original})
  }
  const file = path.join(output, `${phase}.mp4`)
  assert(!fs.existsSync(file))
  // Replace only the destination chooser, not IPC, rendering, probing or publication.
  await driver.main(file => {
    const audit = globalThis.__mediaInAppAudit, dialog = audit.electron.dialog
    audit.savedChooser = dialog.showSaveDialog
    dialog.showSaveDialog = async options => {
      if (options.filters?.[0]?.extensions?.[0] !== 'mp4') throw Error('Unexpected save dialog')
      return { canceled: false, filePath: file }
    }
  }, file)
  let started
  try {
    started = await driver.evaluate(input => window.videoTool.startEditProjectExport(input),
      { ...pin, width: 640, height: 360, frameRate: { numerator: 30, denominator: 1 }, subtitleMode: 'none' })
  } finally {
    await driver.main(() => {
      const audit = globalThis.__mediaInAppAudit
      audit.electron.dialog.showSaveDialog = audit.savedChooser; delete audit.savedChooser
    })
  }
  assert.equal(started.cancelled,false)
  const jobId = started.job.id
  const job = await wait(async () => {
    const current = trace.job = await driver.evaluate(input => window.videoTool.getEditProjectExport(input),{editProjectId,jobId})
    return current.status !== 'rendering' && current
  }, 'native edit export',120000)
  assert.deepEqual(job, {id:jobId, editProjectId, revision:project.revision, status:'complete', progress:1, fileName:path.basename(file)})
  trace.export = { file, bytes:fs.statSync(file).size, sha256:fileHash(file), ...verifyFrames(file,ctx) }
  const meta = await driver.evaluate(id => window.videoTool.getLatestEditProjectExport(id),editProjectId)
  assert.deepEqual(meta,job)
  await checkDelivery(driver,report.source,trace.export.sha256)
  passed(`${phase}: assistant lists verified native delivery with the correct edit and board`)
  passed(`${phase}: exact playback hashes, native export and full 510-frame decode with shot positions`)
}

async function checkDelivery(driver,source,sha256) {
  const response = await driver.evaluate(scope=>window.videoTool.creative({type:'canvasPlan',...scope,action:'list'}),source.scope)
  assert.equal(response.result?.deliveries?.length,1,JSON.stringify(response.error ?? response.result?.deliveries))
  const [delivery] = response.result.deliveries
  assert.equal(delivery.editProjectId,source.edit.editProjectId)
  assert.equal(delivery.nodeId,source.edit.nodeId)
  assert.equal(delivery.contentId,`${sha256}.mp4`)
  assert.equal(delivery.current,true)
  assert.equal(delivery.revision,source.cut.revision)
  const original = await proof(driver,`hoodmagic-media://workbench/${delivery.contentId}`,'video')
  assert.equal(original.sha256,sha256)
  const result = await driver.evaluate(r=>window.videoTool.creative(r),{type:'locateObject',projectId:source.scope.projectId,
    objectKind:'edit_project',objectId:delivery.editProjectId,revision:delivery.revision})
  assert.equal(result.result?.id,delivery.editProjectId,JSON.stringify(result.error))
}

async function migrate(ctx, file) {
  const { report, run, stage, passed } = ctx, src = report.source
  stage('migrate only the saved file into a new profile without any provider routes')
  report.checkpoint = fileHash(file)
  const clean = path.join(run, 'copy'), moved = path.join(clean, 'moved.hoodcreative')
  fs.mkdirSync(clean); fs.copyFileSync(file,moved,fs.constants.COPYFILE_EXCL)
  assert.deepEqual(fs.readdirSync(clean), ['moved.hoodcreative'])
  await launch(ctx,'reopen',moved,[],async (driver,trace) => {
    const graph = await driver.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), src.scope.boardId)
    assert.equal(graph.id,src.terminal.workflowId)
    const node = graph.nodes.find(n => n.id === src.edit.nodeId)
    assert.equal(node?.type,'edit_sequence'); assert.equal(node.data.editProjectId,src.edit.editProjectId)
    const project = await driver.evaluate(id => window.videoTool.getEditProject(id),src.edit.editProjectId)
    assert.equal(project.revision,src.cut.revision); assert.deepEqual(project.canvas,src.cut.canvas)
    assert.deepEqual(project.sequence,src.cut.sequence); assert.deepEqual(project.assets,src.cut.assets)
    const plans = () => driver.evaluate(async scope => (await window.videoTool.creative({type:'canvasPlan', ...scope, action:'list'})).result.plans,src.scope)
    const history = await plans(); assert.equal(history.length,1)
    const receipt = trace.history = history[0]
    assert.equal(receipt.historical,true); assert.equal(receipt.canResume,false); assert(!receipt.canCancel)
    assert.deepEqual(receipt.budget,{maxCalls:0,uploadNodeIds:[]}); assert.equal(receipt.fingerprint,undefined)
    assert.notEqual(receipt.operationId,src.terminal.operationId); assert.deepEqual(receipt.targetNodeIds,src.targets)
    assert.equal(receipt.state,src.terminal.state); assert.equal(receipt.steps.length,3)
    for (const [i,step] of receipt.steps.entries()) {
      const prior = src.terminal.steps[i]
      assert.equal(step.nodeId,prior.nodeId); assert.equal(step.state,prior.state); assert.equal(step.inputFingerprint,undefined)
      assert.deepEqual(step.sourceNodeIds,prior.sourceNodeIds); assert.equal(step.outputRefs.length,prior.outputRefs.length)
      if (step.state === 'unknown') { assert.equal(step.runId,undefined); continue }
      assert.notEqual(step.runId,prior.runId); assert.notEqual(step.outputRefs[0].artifactId,prior.outputRefs[0].artifactId)
      const view = await driver.evaluate(input => window.videoTool.getVideoGenerationNodeView(input), { workflowId:graph.id, nodeId:step.nodeId })
      assert.equal(view.selection?.artifactId,step.outputRefs[0].artifactId); assert.equal(view.selection.runId,step.runId)
      assert.equal(view.activeArtifact.id,view.selection.artifactId)
      const original = await proof(driver,view.activeArtifact.locator.url,'video')
      assert.deepEqual(original,src.selections.find(s => s.nodeId === step.nodeId).original)
    }
    passed('Migrated edit binding, timeline, original selection hashes and read-only plan history')
    await checkDelivery(driver,src,src.export.sha256)
    if (report.agent) {
      const history = await driver.evaluate(async scope => (await window.videoTool.creative({type:'canvasWorker',...scope,action:'list'})).result.workers,src.scope)
      assert.equal(history.length,1);assert(history[0].historical);assert.equal(history[0].batch.canRollback,false)
      assert.deepEqual(history[0].batch.changedNodeIds,[src.book.sourceNodeId,...src.targets])
      const delivery='.canvas-plan-delivery'
      await wait(()=>driver.find(`${delivery} video`),'assistant delivery player')
      const played=await driver.evaluate(async selector=>{
        const video=document.querySelector(selector); video.scrollIntoView({block:'center'});video.muted=true
        await video.play();const src=video.currentSrc;video.pause();return src
      },`${delivery} video`)
      assert(played.includes(src.export.sha256))
      await driver.capture('delivery')
      await driver.click(`${delivery} button`,['打开画板','Open board'])
      await wait(()=>driver.evaluate(id=>document.querySelector('.canvas-workbench')?.dataset.workspaceId===id,src.scope.boardId),'same board')
      await driver.click('.nav-button',['创作助手','Creative Assistant'])
      await wait(()=>driver.find(`${delivery} button`),'assistant export links')
      await driver.evaluate(selector=>document.querySelector(selector).scrollIntoView({block:'center'}),delivery)
      await driver.click(`${delivery} button`,['继续剪辑','Continue editing'])
      await wait(()=>driver.find('.video-editing-workspace .ve-upper'),'edit project opened')
      await driver.capture('continue-editing')
      passed('Cold assistant playback, real board and editing navigation; worker history has no rollback authority')
    }
    await exportEdit(driver,trace,project,ctx,'reopen')
    assert.deepEqual(trace.playback,src.playback); assert.equal(trace.export.decodedHash,src.export.decodedHash)
    assert.deepEqual(await plans(),history)
  })
  assert.equal(fileHash(file),report.checkpoint); assert.equal(fileHash(moved),report.checkpoint)
  passed('Fresh profile exported the same frames; zero calls and unchanged project files')
}
module.exports = { exportEdit, migrate }
