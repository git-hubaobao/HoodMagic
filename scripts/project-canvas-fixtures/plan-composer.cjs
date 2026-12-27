'use strict'
const assert = require('node:assert/strict')
const { wait } = require('../media-in-app-editing/electron-driver.cjs')

// With no second adoption, drive the real composer, never synthesize a candidate or edit command.
async function composeGap({ driver, creative, scope, trace, readEdit, stage, passed }) {
  stage('ShotComposer: leave missing second shot empty')
  const list = trace.candidates = await creative({ type: 'shotAssembly', ...scope, action: 'list' })
  assert.equal(list.boardId, scope.boardId)
  assert.deepEqual(list.edits.map(e => [e.editProjectId,e.revision,e.nodeId]), [[trace.edit.editProjectId,trace.edit.revision,trace.edit.nodeId]])
  assert.deepEqual(list.titles.map(t => [t.nodeId,t.adoptionId,t.contentId]), [[trace.title.nodeId,trace.title.operationId,trace.title.contentId]])
  assert.equal(list.videos.length, 2)
  const videos = trace.selections.map(s => {
    const v = list.videos.find(v => v.nodeId === s.nodeId)
    assert.equal(v.adoptionId, s.artifactId); assert.equal(v.contentId, `${s.original.sha256}.mp4`)
    return v
  })
  await driver.click('.nav-button', ['画板', 'Canvas', 'Boards'])
  await wait(() => driver.find('.creative-canvas-dock-toggle'), 'canvas dock')
  if (!await driver.find('.board-agent-log')) await driver.click('.creative-canvas-dock-toggle')
  const composer = '.board-agent .shot-composer'
  await wait(() => driver.evaluate(() => [...document.querySelectorAll('.board-agent [data-plan-id] summary')].some(e => e.innerText.includes('2/3'))), 'two delivered before opening composer')
  await driver.paint()
  await driver.click(`${composer} summary`)
  await wait(() => driver.find(`${composer}[open] button`).then(b => b?.point), 'visible read button', 5000)
  await driver.click(`${composer} button`, ['读取本板选片','Read board selections'])
  await wait(() => driver.evaluate(sel => document.querySelectorAll(`${sel} select`).length === 5, composer), 'five shot selectors')
  const key = ({adoptionId,contentId}) => JSON.stringify({adoptionId,contentId})
  const values = [trace.edit.editProjectId,key(list.titles[0]),key(videos[0]),'gap',key(videos[1])]
  const options = await driver.evaluate((sel,values) => [...document.querySelectorAll(`${sel} select`)].map((e,i) => {
    if (e.matches(':disabled')) throw Error('disabled picker')
    e.value = values[i]; e.dispatchEvent(new Event('change',{ bubbles:true }))
    return [...e.options].map(o => o.value).sort()
  }), composer, values)
  const choices = ['',...videos.map(key)].sort()
  assert.deepEqual(options, [['',values[0]],['',values[1]],choices,[...choices,'gap'].sort(),choices])
  assert.deepEqual(await driver.evaluate(sel => [...document.querySelectorAll(`${sel} select`)].map(e => e.value), composer),values)
  assert.equal(await driver.evaluate(sel => document.querySelector(`${sel} input[type=number]`).valueAsNumber, composer),5)
  await driver.capture('leave-gap')
  await driver.click(`${composer} button`, ['写入空剪辑','Assemble into empty edit'])
  trace.composer = await wait(() => driver.evaluate(sel => document.querySelector(`${sel} [role=status]`)?.textContent, composer), 'assemble receipt')
  const project = await readEdit(), [track] = project.sequence.tracks
  assert.match(trace.composer,new RegExp(`^(已写入剪辑版本 |Saved revision )${project.revision}[。. ]`))
  assert.equal(project.revision, trace.edit.revision + 4)
  assert.equal(project.sequence.tracks.length,1); assert.equal(track.kind,'video')
  const ids = [list.titles[0],...videos].map(v => v.contentId)
  assert.deepEqual(project.assets.map(a => a.id).sort(),[...ids].sort())
  assert.deepEqual(track.clips.map(c => [c.source.assetId,c.startMs,c.inMs,c.outMs]),ids.map((id,i) => [id,[0,2000,12000][i],0,[2000,5000,5000][i]]))
  await driver.capture('gap-saved')
  passed('ShotComposer offered only 1 and 3, saved the title, both selected shots and the exact five-second gap')
}
module.exports = { composeGap }
