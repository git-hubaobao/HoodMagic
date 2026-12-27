'use strict'
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const {root, applicationRoot, launch, fileHash} = require('./project-canvas-fixtures/toolbox-electron.cjs')
const run = fs.mkdtempSync(path.join(root, 'tmp/director-menu-'))
const output = path.join(root, 'output', path.basename(run))
fs.mkdirSync(output, {recursive:true})
console.log(output)
const report = {status:'Failed', archive:fileHash(path.join(applicationRoot,'release/win-unpacked/resources/app.asar'))}
const read = d => d.evaluate(async () => {
  const api=window.videoTool, id=(await api.getSessionState()).activeWorkspaceItem.id
  const doc=await api.getWorkflowForCanvasItem(id)
  return doc.nodes.map(n=>({id:n.id, type:n.type, scene:n.data.documentId, position:n.position}))
})
async function test(d) {
  await d.surface(1440,900)
  await d.click('.nav-button',['画板','Canvas'])
  await d.click('.new-task-button',['新建画板','New Canvas'])
  await d.click('form button[type=submit]')
  await d.click('.canvas-start-actions .primary-button')
  const item = ['3D 导演台节点','3D Director node']
  await d.wait(()=>d.find('.canvas-context-menu button',item),'add node menu')
  await d.key('Escape')
  const point = await d.wait(()=>d.evaluate(()=>{
    const r=document.querySelector('.react-flow__pane').getBoundingClientRect()
    const x=r.left+r.width*0.32, y=r.top+r.height*0.3
    return document.elementFromPoint(x,y)?.classList.contains('react-flow__pane') && {x,y}
  }),'blank pane')
  await d.input([{type:'mouseMove',...point},...['mouseDown','mouseUp'].map(type=>({type,...point,button:'right',clickCount:1}))])
  await d.wait(()=>d.find('.canvas-context-menu button',item),'context menu')
  await d.capture('menu')
  await d.click('.canvas-context-menu button',item)
  await d.wait(()=>d.find('[data-port=motion_video]'),'video output')
  await d.wait(()=>d.find('[data-port=camera_frame]'),'frame output')
  report.node = await d.wait(async()=> (await read(d)).find(n=>n.type==='director_stage'),'saved stage')
  assert.equal((await read(d)).length,1)
  await d.capture('node')
  await d.click('.canvas-plugin-source button',['打开导演台','Open Director'])
  await d.wait(()=>d.find('.director-editor[data-phase=ready]'),'ready director')
  assert.equal(await d.evaluate(()=>document.querySelector('.director-editor').dataset.sceneId),report.node.scene)
  await d.capture('director')
  await d.click('.director-back')
  await d.wait(()=>d.find('[data-port=camera_frame]:enabled'),'loaded camera')
  await d.delay(750)
  await d.click('[data-port=camera_frame]')
  report.image=await d.wait(async()=> (await read(d)).find(n=>n.type==='image_asset'),'saved still',35000)
  await d.wait(()=>d.find('.react-flow__node-image_asset'),'image node')
  await d.delay(650)
  await d.capture('output')
  await d.click('[data-port=motion_video]')
  report.video=await d.wait(async()=> (await read(d)).find(n=>n.type==='video_asset'),'saved motion',150000)
  await d.wait(()=>d.find('.react-flow__node-video_asset'),'video node')
  await d.delay(650)
  await d.capture('motion')
}
launch({run,output,report},'app',null,async d=>{
  try {await test(d)} catch(e){await d.capture('failure');console.log(await d.evaluate(()=>document.body.innerText.slice(-650)));throw e}
},{packaged:true}).then(()=>{report.status='Passed'}).catch(e=>{
  report.error=String(e.stack||e);console.error(e);process.exitCode=1
}).finally(()=>fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)))
