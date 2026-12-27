'use strict'
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {createRequire}=require('node:module')
const {execFileSync}=require('node:child_process')
const {root,applicationRoot,fileHash,launch}=require('./project-canvas-fixtures/toolbox-electron.cjs')
const base=path.join(root,'tmp/project-canvas')
fs.mkdirSync(base,{recursive:true})
const run=fs.mkdtempSync(path.join(base,'interrupted-'))
const output=path.join(root,'output/project-canvas',path.basename(run))
fs.mkdirSync(output,{recursive:true})
const report={status:'Failed',stage:'fixture'}
const context={run,output,report}
async function main(){
  const vitest=path.join(path.dirname(createRequire(path.join(applicationRoot,'package.json')).resolve('vitest/package.json')),'vitest.mjs')
  const log=execFileSync(process.execPath,[vitest,'run','src/main/projects/legacy/LegacyDesktop.test.ts','-t','checks a native directory','--reporter=verbose'],
    {cwd:applicationRoot,windowsHide:true,env:{...process.env,TEMP:run,TMP:run,HOODMAGIC_MIGRATION_SAMPLE:'1'},encoding:'utf8'})
  const {profile,suffix}=JSON.parse(log.match(/DESKTOP_SAMPLE=(\{[^\n]+\})/)[1])
  assert.equal(path.dirname(fs.realpathSync(profile)),base)
  assert.match(path.basename(profile),/^legacy-[a-zA-Z0-9_-]+$/)
  const files=['data.json','generation-storage/generation-runtime.sqlite'].map(p=>path.join(profile,p))
  const hashes=files.map(fileHash)
  const target=path.join(run,'result.hoodcreative')
  const select=async(d,expected)=>{
    await d.main((folder,file)=>{
      const dialog=globalThis.__mediaInAppAudit.electron.dialog
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]})
      dialog.showSaveDialog=async()=>({canceled:false,filePath:file})
    },profile,target)
    await d.click('.creative-sidebar-heading .action-menu-trigger')
    await d.click('[role=menuitem]',['迁移旧版作品…','Migrate older work…'])
    await d.click('[data-migration=browse]')
    await d.wait(()=>d.find('[data-migration=project]'),'catalog')
    const index=await d.evaluate(suffix=>[...document.querySelectorAll('[data-migration=project]')].findIndex(b=>b.textContent.endsWith(suffix)),suffix)
    assert.ok(index>=0)
    await d.click('[data-migration=project]',null,index)
    await d.wait(()=>d.evaluate(phase=>document.querySelector('.legacy-review')?.dataset.phase===phase,expected),expected)
  }
  await launch(context,'home',null,async d=>{
    report.stage='copy in fresh profile'
    await select(d,'ready')
    await d.click('[data-migration=destination]')
    await d.main(target=>{
      const files=process.getBuiltinModule('fs/promises')
      const link=files.link
      files.link=async(part,file)=>{
        await link(part,file)
        if(file===target){
          globalThis.__mediaInAppAudit.afterLink=true
          await new Promise(()=>{})
        }
      }
      process.getBuiltinModule('module').syncBuiltinESMExports()
    },target)
    await d.click('[data-migration=copy]')
    await d.wait(()=>d.main(()=>globalThis.__mediaInAppAudit.afterLink===true),'paused after actual link')
    assert.equal(fs.statSync(target).nlink,2)
    report.sha256=fileHash(target)
  },{interruptAfterVerify:true})
  report.interruption=report.home
  assert.equal(fs.statSync(target).nlink,2)
  await launch(context,'home',null,async d=>{
    report.stage='resume prepared receipt'
    await select(d,'prepared')
    await d.capture('prepared')
    await d.click('[data-migration=copy]')
    await d.wait(()=>d.evaluate(()=>{
      const err=document.querySelector('.legacy-migration [role=alert]')
      if(err)throw Error(err.innerText)
      return document.querySelector('.legacy-review')?.dataset.phase==='published'
    }),'published')
    report.linksAfter=fs.statSync(target).nlink
    assert.equal(report.linksAfter,1)
    assert.equal(fileHash(target),report.sha256)
    assert.deepEqual(files.map(fileHash),hashes)
    assert.equal(fs.readdirSync(run).filter(name=>name.endsWith('.hoodcreative')).length,1)
    await d.click('[data-migration=rollback]')
    await d.wait(()=>d.evaluate(()=>document.querySelector('.legacy-review')?.dataset.phase==='original'),'rollback')
    assert.equal(fileHash(target),report.sha256)
  },{restart:true})
  await launch(context,'reopened',{file:target},async d=>{
    await d.wait(()=>d.find('.creative-composer textarea'),'live project')
    report.boards=await d.evaluate(async()=> (await window.videoTool.creative({type:'canvasPlugin',action:'list'})).result.boards.length)
    assert.equal(report.boards,2)
  })
  report.stage='complete'
  report.status='Passed'
}
main().catch(error=>{report.error=String(error.stack);process.exitCode=1}).finally(()=>{
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(report,null,2))
  console.log(output,report.status,report.stage,report.error??'')
})
