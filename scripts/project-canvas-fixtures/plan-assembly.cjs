'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { wait } = require('../media-in-app-editing/electron-driver.cjs')
const { randomUUID } = require('node:crypto')

// Use only candidate identities returned by Main; the independently verified originals
// in trace are assertions, never alternate paths or caller-supplied source locators.
async function assembly({ creative, scope, trace, graph, readEdit, stage, passed }) {
  const call = action => creative({ type: 'shotAssembly', ...scope, ...action })
  stage('list native shot candidates')
  const list = trace.candidates = await call({ action: 'list' })
  assert.equal(list.boardId, scope.boardId); assert.equal(list.workflowRevision, (await graph()).revision)
  assert.equal(list.titles.length, 1); assert.equal(list.videos.length, 3); assert.equal(list.edits.length, 1)
  const { editProjectId, revision } = trace.edit, [candidate] = list.edits
  assert.equal(candidate.editProjectId, editProjectId); assert.equal(candidate.revision, revision); assert.equal(candidate.nodeId, trace.edit.nodeId)
  const original = ({ adoptionId, contentId }) => ({ adoptionId, contentId })
  const title = original(list.titles[0])
  assert.equal(list.titles[0].nodeId, trace.title.nodeId)
  assert.deepEqual(title, { adoptionId: trace.title.operationId, contentId: trace.title.contentId })
  const shots = trace.selections.map(s => {
    const video = list.videos.find(v => v.nodeId === s.nodeId)
    assert(video); assert.equal(video.adoptionId, s.artifactId); assert.equal(video.contentId, `${s.original.sha256}.mp4`)
    return original(video)
  })
  passed('Exactly one title, three pinned generation originals and one bound edit, no Director source as output')
  const ids = [title, ...shots].map(c => c.contentId)
  const durations = [trace.title, ...trace.selections].map(x => Math.round(x.original.duration * 1000))
  const starts = durations.map((_, i) => durations.slice(0, i).reduce((sum, ms) => sum + ms, 0))
  trace.assembly = []
  async function apply(label, action, command, slots, expectedStarts = starts) {
    stage(label)
    const receipt = await call({ action, command })
    const evidence = { label, receipt }; trace.assembly.push(evidence)
    assert.equal(receipt.operationId, command.operationId); assert.equal(receipt.editProjectId, editProjectId)
    assert.equal(receipt.current, true); assert.equal(receipt.duplicate, false)
    const project = await readEdit(); assert.equal(project.revision, receipt.resultingRevision)
    assert.equal(project.sequence.tracks.length, 1)
    const track = project.sequence.tracks[0]; assert.equal(track.kind, 'video')
    const clips = [...track.clips].sort((a,b) => a.startMs - b.startMs)
    evidence.timeline = clips.map(c => ({ id: c.id, assetId: c.source.assetId, startMs: c.startMs, durationMs: c.outMs - c.inMs }))
    assert.deepEqual(clips.map(c => c.source.assetId), slots.map(i => ids[i]))
    assert.deepEqual(clips.map(c => c.startMs), slots.map(i => expectedStarts[i]))
    assert.deepEqual(clips.map(c => c.outMs), slots.map(i => durations[i]))
    assert(clips.every(c => c.inMs === 0 && c.outMs === c.source.durationMs))
    assert.deepEqual((project.assets ?? []).map(a => a.id).sort(), slots.map(i => ids[i]).sort())
    evidence.replay = await call({ action, command })
    assert.deepEqual(evidence.replay, { ...receipt, duplicate: true })
    const unchanged = await readEdit()
    assert.equal(unchanged.revision, project.revision); assert.deepEqual(unchanged.sequence, project.sequence)
    passed(`${label} and idempotent replay`)
    return { revision: project.revision, clips }
  }
  const full = { operationId: randomUUID(), editProjectId, expectedRevision: revision, title, shots }
  await apply('assemble title and three shots', 'assemble', full, [0,1,2,3])
  const undone = await apply('undo full assembly', 'undo', full, [])
  const short = { ...full, operationId: randomUUID(), expectedRevision: undone.revision, shots: [shots[0], { gapMs: 4000 }, shots[2]] }
  await apply('reserve four seconds at shot two', 'assemble', short, [0,1,3], [0,2000,7000,11000])
  stage('reject oversized fill without shifting shot three')
  const before = await readEdit()
  const tooLong = { operationId: randomUUID(), assembly: short, second: shots[1] }
  await assert.rejects(call({ action: 'assemble', command: tooLong }), error => {
    const match = /hoodmagic_creative_error:([^\n]+)/.exec(error.message)
    if (!match) return false
    trace.oversized = { code: JSON.parse(match[1]).code, revision: before.revision, gapMs: 4000, durationMs: durations[2] }
    return !!trace.oversized.code
  })
  // The public IPC intentionally reports a generic failure. Check the isolated Main
  // diagnostic as well, so an unrelated denial cannot satisfy the negative test.
  const logs = path.join(trace.runtime.profile, 'video-tool/diagnostics/logs')
  trace.oversized.reason = await wait(() => {
    for (const file of fs.readdirSync(logs).filter(name => name.endsWith('.jsonl'))) {
      const lines = fs.readFileSync(path.join(logs, file), 'utf8').split('\n').slice(0,-1)
      for (const line of lines) {
        const record = JSON.parse(line)
        if (record.fields?.requestType === 'shotAssembly' && record.event === 'request_failed') return JSON.parse(record.fields.error).message
      }
    }
  }, 'native reason for refusing oversized shot', 5000)
  assert.equal(trace.oversized.reason, 'shot_assembly_gap_too_short')
  assert.deepEqual(await readEdit(), before)
  passed('Five-second fill rejected, four-second gap and full edit unchanged')
  const reset = await apply('undo four-second gap', 'undo', short, [])
  const gap = { ...full, operationId: randomUUID(), expectedRevision: reset.revision, shots: [shots[0], { gapMs: 5000 }, shots[2]] }
  const partial = await apply('reserve five-second gap at shot two', 'assemble', gap, [0,1,3])
  const fill = { operationId: randomUUID(), assembly: gap, second: shots[1] }
  const filled = await apply('fill only shot two', 'assemble', fill, [0,1,2,3])
  assert.deepEqual(filled.clips.filter((_, i) => i !== 2), partial.clips)
}
module.exports = { assembly }
