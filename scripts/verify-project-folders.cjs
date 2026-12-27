'use strict'
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const {root,launch}=require('./project-canvas-fixtures/toolbox-electron.cjs')
const {isolate}=require('./project-canvas-fixtures/template-electron.cjs')
const run=fs.mkdtempSync(path.join(root,'tmp/project-folders-'))
const output=path.join(root,'output',path.basename(run))
fs.mkdirSync(output)
const report={packaged:process.argv.includes('--packaged'),metrics:[]}
const pick=(d,path)=>d.main(p=>{globalThis.__mediaInAppAudit.directory=p},path)
const call=(d,q)=>d.evaluate(async r=>(await window.videoTool.creative(r.action==='list'||r.type==='recentProjectFolders'?r:{...r,operationId:crypto.randomUUID()})).result,q)
async function prepare(d){
  await isolate(d)
  await d.main(()=>{
    const a=globalThis.__mediaInAppAudit
    a.electron.dialog.showOpenDialog=async options=>{
      if(!options.properties.includes('openDirectory'))throw Error('Expected directory')
      const file=a.directory
      a.directory=null
      return {canceled:!file,filePaths:file?[file]:[]}
    }
  })
  await d.surface(1280,840)
  await d.wait(()=>d.find('.project-home-actions .primary-button,.creative-composer textarea'),'workspace')
  if(await d.find('.creative-composer textarea')){
    await d.capture('startup')
    await d.click('button[aria-label="项目栏菜单"],button[aria-label="Projects menu"]')
    await d.click('[role=menu] button',['返回首页','Back to home'])
  }
  await d.wait(()=>d.find('.project-home-actions .primary-button'),'home')
}
async function metrics(d,n){
  const state=await d.main(()=>{
    const {electron,child}=globalThis.__mediaInAppAudit
    const processes=electron.app.getAppMetrics()
    return {main:process.pid,windows:electron.BrowserWindow.getAllWindows().map(w=>[w.id,w.webContents.getOSProcessId()]),
      count:processes.length,workingSetMiB:Math.round(processes.reduce((v,p)=>v+p.memory.workingSetSize,0)/1024),child:!!child}
  })
  report.metrics.push({n,...state})
  assert.equal(state.windows.length,1)
  assert.equal(state.child,false)
  assert.equal(state.main,report.metrics[0].main)
  assert.deepEqual(state.windows,report.metrics[0].windows)
}
async function verify(d){
  await prepare(d)
  await metrics(d,0)
  await d.capture('home')
  await pick(d,run)
  await d.click('.project-home-actions .secondary-button')
  await d.click('.text-input-dialog input')
  await d.evaluate(()=>{
    const input=document.querySelector('.text-input-dialog input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Studio')
    input.dispatchEvent(new Event('input',{bubbles:true}))
  })
  await d.click('.text-input-dialog button',['选择位置…','Choose location…'])
  await d.wait(()=>d.find('.creative-composer textarea'),'first project')
  const snapshot=()=>d.evaluate(async()=>(await window.videoTool.creative({type:'snapshot'})).snapshot)
  const initial=await snapshot()
  const projectId=initial.projects[0].id,sessionId=initial.sessions[0].id
  report.first={projectId,sessionId}
  await metrics(d,1)
  await d.capture('assistant')
  const boardId=initial.tasks[0].value.workspaceItemId
  const boards=await call(d,{type:'canvasPlugin',action:'list',localSessionId:sessionId})
  const expectedGraphRevision=boards.boards.find(b=>b.id===boardId).revision
  const book=await call(d,{type:'canvasPlugin',action:'create',localSessionId:sessionId,boardId,expectedGraphRevision,pluginId:'storyboard',title:'Opening'})
  assert.ok(book.id)
  report.book=book.id
  const session=(await snapshot()).sessions.find(s=>s.id===sessionId)
  await call(d,{type:'saveSessionDraft',sessionId,expectedRevision:session.revision,draft:'Studio-only draft'})
  const read=(name,file)=>JSON.parse(fs.readFileSync(path.join(run,name,'.hoodmagic',file+'.json'),'utf8'))
  await d.wait(()=>fs.existsSync(path.join(run,'Studio','.hoodmagic','storyboard.json'))&&read('Studio','sessions')[0].value.draft==='Studio-only draft','folder writes')
  assert.equal(read('Studio','storyboard')[0].id,book.id)
  assert.equal(read('Studio','boards')[0].boardId,boardId)
  for(let n=2;n<=8;n++){
    const title='Studio'+n
    await pick(d,run)
    const p=await call(d,{type:'createProjectFolder',title})
    assert.notEqual(p.projectId,projectId)
    assert.equal(read(title,'sessions')[0].projectId,p.projectId)
    assert.equal(fs.existsSync(path.join(run,title,'.hoodmagic','storyboard.json')),false)
  }
  const recent=await call(d,{type:'recentProjectFolders'})
  assert.equal(recent.length,8)
  for(const {key} of recent)await call(d,{type:'reopenProjectFolder',key})
  await metrics(d,8)
  assert.equal((await snapshot()).projects.length,8)
  assert(!fs.existsSync(path.join(run,'host','profile','project-domains')))
  const existing=path.join(run,'Existing')
  fs.mkdirSync(existing)
  fs.writeFileSync(path.join(existing,'original.txt'),'original')
  await pick(d,existing)
  const imported=await call(d,{type:'openProjectFolder'})
  assert.ok(imported.projectId)
  assert.equal(fs.readFileSync(path.join(existing,'original.txt'),'utf8'),'original')
  const moved=path.join(run,'Moved')
  fs.renameSync(existing,moved)
  await pick(d,moved)
  assert.deepEqual(await call(d,{type:'openProjectFolder'}),imported)
  const copy=path.join(run,'Copy')
  fs.cpSync(moved,copy,{recursive:true})
  for(const [dir,req] of [[copy,{type:'openProjectFolder'}],[run,{type:'createProjectFolder',title:'Studio'}]]){
    await pick(d,dir)
    const refused=await d.evaluate(async r=>{try{await window.videoTool.creative({...r,operationId:crypto.randomUUID()});return false}catch{return true}},req)
    assert.equal(refused,true)
  }
  await metrics(d,9)
}
async function restart(d){
  await prepare(d)
  await d.wait(()=>d.find('.recent-project'),'recent projects')
  await d.capture('recent')
  await pick(d,path.join(run,'Studio'))
  await d.click('.project-home-actions .secondary-button',['打开项目文件夹','Open project folder'])
  await d.wait(()=>d.evaluate(id=>document.querySelector('.creative-composer')?.dataset.sessionId===id,report.first.sessionId),'restored session')
  await d.wait(()=>d.evaluate(()=>document.querySelector('.creative-composer textarea')?.value==='Studio-only draft'),'restored draft')
  await d.capture('restored')
  const catalog=await call(d,{type:'canvasPlugin',action:'list',localSessionId:report.first.sessionId})
  assert.ok(catalog.documents.some(x=>x.id===report.book))
  report.restored=true
}
async function main(){
  console.log(output)
  await launch({run,output,report},'host',null,verify,{packaged:report.packaged})
  await launch({run,output,report},'host',null,restart,{packaged:report.packaged,restartPreferences:true})
  report.status='Passed'
  console.log(report.metrics)
}
main().catch(e=>{report.error=String(e.stack);console.error(e);process.exitCode=1}).finally(()=>fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)))
