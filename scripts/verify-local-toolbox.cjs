'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { root, launch } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const { isolate } = require('./project-canvas-fixtures/template-electron.cjs')
const run = fs.mkdtempSync(path.join(root, 'tmp/local-toolbox-'))
const output = path.join(root, 'output', path.basename(run))
fs.mkdirSync(output)
const report = { status: 'Failed', opened: [], packaged: process.argv.includes('--packaged') }
const editors = {
  storyboard: ['.storyboard-title', '.storyboard-sheet .storyboard-header > button:first-child'],
  editing: ['.ve-topbar h2', '.ve-topbar .ve-back'],
  animation: ['.animation-header .animation-title', '.animation-header .animation-actions:first-child button:first-child'],
  director: ['.top-bar-left', '.top-bar-left button', ['返回', 'Back']],
  photocraft: ['.photo-workspace[aria-busy=false] .photo-stage img', '.photo-workspace header button', ['返回', 'Back']],
}
async function verify(d) {
  await isolate(d)
  await d.surface(1280, 840)
  await d.click('.project-home-actions .primary-button')
  await d.wait(() => d.find('.creative-composer textarea'), 'local assistant')
  const list = () => d.evaluate(async () => {
    const api = window.videoTool
    const session = (await api.creative({ type:'snapshot' })).snapshot.sessions.find(s=>s.value.role==='primary')
    const {result, error} = await api.creative({ type:'canvasPlugin', action:'list', localSessionId:session.id })
    if (error || result.project.id !== session.projectId) throw Error(error?.messageEn || 'Wrong project')
    return result.documents.map(({pluginId,boardId,id,nodeId}) => ({pluginId,boardId,id,nodeId}))
  })
  await d.click('.nav-button', ['工具箱', 'Toolbox'])
  assert.deepEqual(await list(), [])
  for (const [id, [editor, back, labels]] of Object.entries(editors)) {
    report.stage = id
    const name = '.toolbox-directory[data-return="dir:' + id + '"]'
    await d.click(name)
    await d.wait(() => d.find(editor), id + ' first editor')
    const docs = await list()
    const doc = docs.find(item=>item.pluginId === id)
    assert.ok(doc?.boardId && doc.nodeId)
    assert.equal(docs.length, report.opened.length + 1)
    report.opened.push(doc)
    await d.click(back, labels)
    await d.click(name)
    await d.wait(() => d.find(name + '[aria-pressed=true]'), id + ' directory')
    await d.wait(() => d.find('.toolbox-original'), id + ' work')
    assert.deepEqual(await list(), docs)
    await d.click('.toolbox-create[data-return="new:' + id + '"]')
    await d.wait(() => d.find(editor), id + ' second editor')
    const next = await list()
    const sibling = next.find(item=>item.pluginId===id && item.id!==doc.id)
    assert.equal(sibling?.boardId, doc.boardId)
    assert.notEqual(sibling.nodeId, doc.nodeId)
    assert.ok(next.some(item=>item.id===doc.id && item.nodeId===doc.nodeId))
    assert.equal(next.length, docs.length+1)
    report.opened.push(sibling)
    await d.click(back, labels)
    await d.wait(() => d.find(name), id + ' return to directory')
  }
  await d.capture('local-toolbox')
  report.stage = 'second board'
  const original = report.opened[0].boardId
  const scope = '.toolbox-board [aria-haspopup=listbox]'
  await d.click('.toolbox-add-board')
  await d.wait(() => d.evaluate(selector => {
    const board = document.querySelector(selector)
    return !!board && !board.disabled && !document.querySelector('.toolbox-original')
  }, scope), 'empty second board')
  const other = await d.evaluate(selector=>document.querySelector(selector).dataset.value, scope)
  assert.ok(other && other !== original)
  await d.click('.toolbox-directory[data-return="dir:storyboard"]')
  await d.wait(() => d.find(editors.storyboard[0]), 'second board storyboard')
  const all = await list()
  assert.equal(all.length, 11)
  assert.equal(all.filter(item=>item.boardId===other && item.pluginId==='storyboard').length, 1)
  for (const doc of report.opened) assert.ok(all.some(item=>item.boardId===original && item.id===doc.id && item.nodeId===doc.nodeId))
  await d.click(editors.storyboard[1])
  await d.wait(() => d.find(scope), 'return to second board')
  await d.click(scope)
  await d.click('[role=option][data-value="' + original + '"]')
  await d.wait(() => d.evaluate(()=>document.querySelectorAll('.toolbox-list:not(.toolbox-recent) .toolbox-original').length===10), 'first board works')
  await d.capture('local-toolbox-multi-board')
  report.stage='project mentions'
  const refs=await d.evaluate(async()=>{
    const api=window.videoTool
    const session=(await api.creative({type:'snapshot'})).snapshot.sessions.find(s=>s.value.role==='primary')
    const {result,error}=await api.creative({type:'inputReferences',projectId:session.projectId})
    if(error)throw Error(error.code)
    return result.filter(r=>r.kind==='object').map(({id,objectKind})=>({id,objectKind}))
  })
  report.missing=all.filter(doc=>!refs.some(ref=>ref.id===doc.id)).map(doc=>doc.pluginId)
  report.references=refs.length
  assert.deepEqual(report.missing,[])
  assert.ok([original,other].every(id=>refs.some(ref=>ref.id===id)))
  report.stage='mention menu'
  await d.click('.nav-button',['创作助手','Creative Assistant'])
  const mention='.creative-composer button[aria-label="引用画布或作品"],.creative-composer button[aria-label="Mention canvas or work"]'
  await d.wait(()=>d.find(mention),'mention button')
  await d.click(mention)
  await d.wait(()=>d.evaluate(ids=>ids.every(id=>Array.from(document.querySelectorAll('[data-reference-id]')).some(el=>el.dataset.referenceId===id)),refs.map(ref=>ref.id)),'two canvases and eleven works')
  await d.capture('mention-menu')
  const pick=id=>d.click('[data-reference-id="'+id+'"]')
  await pick(other)
  await d.wait(()=>d.find('.creative-composer .creative-input-reference'),'second board attached')
  await d.click(mention)
  const sibling=all.find(doc=>doc.boardId===other)
  await d.wait(()=>d.find('[data-reference-id="'+sibling.id+'"]'),'second board work')
  await pick(sibling.id)
  await d.wait(()=>d.evaluate(()=>document.querySelectorAll('.creative-composer .creative-input-reference').length===2),'two selected references')
  await d.capture('mention-selection')
}
launch({run,output,report}, 'host', null, async d => {
  try { await verify(d) }
  catch (error) {
    report.screen = await d.evaluate(() => document.body.innerText.slice(-900)).catch(()=>null)
    await d.capture('failure').catch(()=>{})
    throw error
  }
}, { packaged: report.packaged }).then(()=>{report.status='Passed'}).catch(error=>{
  report.error=String(error.stack)
  process.exitCode=1
}).finally(()=>{
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2))
  console.log(output,report.status,report.stage,report.error,report.screen)
})
