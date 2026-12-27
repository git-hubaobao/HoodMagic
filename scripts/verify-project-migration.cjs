'use strict'
// Exercise real menus and the production Main write path. Substitute only the
// native file chooser results with paths created for this test run.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const { execFileSync } = require('node:child_process')
const { root, applicationRoot, launch, fileHash } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const local = createRequire(path.join(applicationRoot,'package.json'))
const {connect,wait} = require('./media-in-app-editing/electron-driver.cjs')
const {inspectorPort} = require('./project-canvas-fixtures/inspector-port.cjs')
const base = path.join(root,'tmp/project-canvas')
fs.mkdirSync(base,{recursive:true})
const run = fs.mkdtempSync(path.join(base,'desktop-app-'))
const output = path.join(root,'output/project-canvas',path.basename(run))
fs.mkdirSync(output,{recursive:true})
const report = { status:'Failed',stage:'native fixture' }
console.log(output)
async function main() {
  const vitest = path.join(path.dirname(local.resolve('vitest/package.json')),'vitest.mjs')
  const log = execFileSync(process.execPath,[vitest,'run','src/main/projects/legacy/LegacyDesktop.test.ts','-t','checks a native directory|can publish a book-free project','--reporter=verbose','--testTimeout=30000'],
    {cwd:applicationRoot,windowsHide:true,env:{...process.env,TEMP:run,TMP:run,HOODMAGIC_MIGRATION_SAMPLE:'1'},encoding:'utf8'})
  fs.writeFileSync(path.join(output,'fixture.log'),log)
  const {profile,suffix} = JSON.parse(log.match(/DESKTOP_SAMPLE=(\{[^\n]+\})/)[1])
  const scoped = JSON.parse(log.match(/SCOPED_SAMPLE=(\{[^\n]+\})/)[1])
  assert.equal(path.dirname(fs.realpathSync(scoped.profile)),base)
  assert.match(path.basename(scoped.profile),/^legacy-[a-zA-Z0-9_-]+$/)
  assert.equal(path.dirname(fs.realpathSync(profile)), base)
  assert.match(path.basename(profile),/^legacy-[a-zA-Z0-9_-]+$/)
  const source = [path.join(profile,'data.json'),path.join(profile,'generation-storage/generation-runtime.sqlite'),path.join(profile,'edit-projects/projects.json')]
  const before = source.map(fileHash)
  const file = path.join(run,'copy.hoodcreative')
  await launch({run,output,report},'home',null,async d=>{
    report.stage='home: navigation'
    const labels = await d.evaluate(()=>[...document.querySelectorAll('.nav-button')].map(e=>e.getAttribute('aria-label')))
    assert.equal(labels.length,7); report.labels=labels
    await d.wait(()=>d.evaluate(()=>!!document.querySelector('.creative-sidebar-heading')), 'assistant project menu',30000)
    const zip = path.join(run,'originals.zip')
    await d.main((folder,target,zip)=>{
      const dialog = globalThis.__mediaInAppAudit.electron.dialog
      dialog.showOpenDialog = async options => { if(!options.properties.includes('openDirectory')) throw Error('unexpected picker'); return {canceled:false,filePaths:[folder]} }
      dialog.showSaveDialog = async options=>({canceled:false,filePath:options.defaultPath==='originals.zip'?zip:target})
    },profile,file,zip)
    const click = value=>d.click('[data-migration="'+value+'"]')
    const phase = async name=>{
      report.stage='home: '+name
      await d.wait(async()=>{
        const result = await d.evaluate(()=>({phase:document.querySelector('.legacy-review')?.dataset.phase,error:document.querySelector('.legacy-migration [role=alert]')?.textContent}))
        if (result.error || result.phase==='blocked') throw Error(JSON.stringify(result))
        return result.phase===name
      },name,30000)
    }
    report.stage='home: missing sibling'
    const siblingFiles=['data.json','generation-storage/generation-runtime.sqlite'].map(name=>path.join(scoped.profile,name))
    const originalHashes=siblingFiles.map(fileHash)
    const isolatedFile=path.join(run,'book-free.hoodcreative')
    await d.main((folder,target)=>{
      const dialog=globalThis.__mediaInAppAudit.electron.dialog
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]})
      dialog.showSaveDialog=async()=>({canceled:false,filePath:target})
    },scoped.profile,isolatedFile)
    await d.click('.creative-sidebar-heading .action-menu-trigger')
    await d.click('[role=menuitem]',['迁移旧版作品…','Migrate older work…'])
    await click('browse')
    await d.wait(()=>d.evaluate(()=>document.querySelectorAll('[data-migration=project]').length===2),'two sibling projects')
    const good=await d.evaluate(suffix=>[...document.querySelectorAll('[data-migration=project]')].findIndex(b=>b.textContent.endsWith(suffix)),scoped.suffix)
    assert.ok(good>=0)
    await d.click('[data-migration=project]',null,1-good)
    await d.wait(()=>d.evaluate(()=>document.querySelector('.legacy-review')?.dataset.phase==='blocked'),'missing workflow blocked')
    assert.equal(await d.find('[data-migration=destination]'),null)
    const rescue=path.join(run,'missing-text.zip')
    await d.main(file=>{globalThis.__mediaInAppAudit.electron.dialog.showSaveDialog=async()=>({canceled:false,filePath:file})},rescue)
    await click('extract')
    await d.wait(()=>d.evaluate(()=>!!document.querySelector('.legacy-review [role=status]')),'text-only receipt')
    report.missingText=JSON.parse(execFileSync('python',['-I','-c',`
import json,sys,zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
 assert z.namelist()==['manifest.json']
 m=json.loads(z.read('manifest.json'))
 assert m['partial'] and m['scope']=='text-only' and m['issues']==['missing'] and not m['files']
 assert 'private-a-message' in str(m) and 'private-a-draft' in str(m) and 'private-b' not in str(m)
 print(json.dumps(dict(scope=m['scope'],issues=m['issues'],count=len(m['documents']))))
`,rescue],{encoding:'utf8',windowsHide:true}))
    await d.main(file=>{globalThis.__mediaInAppAudit.electron.dialog.showSaveDialog=async()=>({canceled:false,filePath:file})},isolatedFile)
    await d.click('[data-migration=project]',null,good)
    await phase('ready')
    await click('destination')
    await d.wait(()=>d.find('[data-migration=copy]'),'book-free target')
    await click('copy')
    await phase('published')
    assert.deepEqual(siblingFiles.map(fileHash),originalHashes)
    report.missingSibling={missing:'blocked',unrelated:'published',sha256:fileHash(isolatedFile),unchanged:true}
    await d.click('.legacy-migration footer button',['关闭','Close'])
    await d.main((folder,target,zip)=>{
      const dialog=globalThis.__mediaInAppAudit.electron.dialog
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]})
      dialog.showSaveDialog=async opts=>({canceled:false,filePath:opts.defaultPath==='originals.zip'?zip:target})
    },profile,file,zip)
    report.stage='home: menu'
    const selectSource=async()=>{
    await d.click('.creative-sidebar-heading .action-menu-trigger')
    await d.click('[role=menuitem]',['迁移旧版作品…','Migrate older work…'])
    await click('browse')
    await d.wait(()=>d.evaluate(()=>document.querySelectorAll('.legacy-choices button').length===4),'catalog')
    if (!report.independent) {
      report.stage='home: unassigned conversation'
      await d.click('.legacy-disputed > summary')
      const disputedZip=path.join(run,'unassigned.zip')
      assert.equal(await d.evaluate(()=>document.querySelector('[data-migration=extract-disputed]').disabled),true)
      assert.doesNotMatch(await d.evaluate(()=>document.querySelector('.legacy-disputed').textContent),/only-orphan-draft/)
      await d.click('.legacy-disputed input')
      await d.main(file=>{globalThis.__mediaInAppAudit.electron.dialog.showSaveDialog=async()=>({canceled:false,filePath:file})},disputedZip)
      await click('extract-disputed')
      await wait(()=>d.evaluate(()=>!!document.querySelector('.legacy-disputed [role=status]')),'unassigned transcript')
      assert.equal(await d.evaluate(()=>document.querySelector('.legacy-disputed input').checked),false)
      report.unassigned=JSON.parse(execFileSync('python',['-I','-c',`
import json,sys,zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
 assert z.namelist()==['manifest.json']
 m=json.loads(z.read('manifest.json'))
 assert m['partial'] and m['scope']=='text-only' and m['issues']==['missing-project']
 assert m['draft']=='only-orphan-draft' and m['messages']==[]
 assert not any(s in str(m) for s in ['private-','recover-b-draft','old-video','missing-source'])
 print(json.dumps(dict(partial=m['partial'],scope=m['scope'],issues=m['issues'])))
`,disputedZip],{encoding:'utf8',windowsHide:true}))
      await d.click('.legacy-disputed > summary')
      await d.click('.legacy-source-tools > summary')
      report.toolInventory=await d.evaluate(()=>document.querySelector('.legacy-source-tools').innerText)
      assert.match(report.toolInventory,/分镜本/)
      report.toolSummaries=[]
      for (const [i,kind] of ['storyboard','director','animation','editing'].entries()) {
      report.stage='home: export '+kind
      await d.click('.legacy-source-tools details > summary',null,i)
      const summaryZip = path.join(run,kind+'.zip')
      await d.main(file=>{globalThis.__mediaInAppAudit.electron.dialog.showSaveDialog=async()=>({canceled:false,filePath:file})},summaryZip)
      await d.click('.legacy-source-tools details[open] [data-migration="extract-tool"]',null,0)
      await wait(async()=>{
        const state=await d.evaluate(()=>({error:document.querySelector('.legacy-migration [role=alert]')?.textContent,
          done:!!document.querySelector('.legacy-source-tools details[open] .legacy-tool-row [role=status]')}))
        if (state.error) throw Error(state.error)
        return state.done
      }, 'tool summary exported')
      report.toolSummaries.push(JSON.parse(execFileSync('python',['-I','-c',`
import hashlib,json,sys,zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
 assert z.namelist()==['read-only.json','manifest.json']
 data=z.read('read-only.json')
 manifest=json.loads(z.read('manifest.json'))
 assert manifest['partial'] and manifest['files']==[{'path':'read-only.json','sizeBytes':len(data),'sha256':hashlib.sha256(data).hexdigest()}]
 m=json.loads(data)
 assert m['kind']==sys.argv[3] and m['partial'] and not m['editable']
 assert 'selected-'+m['kind'] in str(m) and str(m).count('selected-')==1
 assert not any(s in str(m) for s in ['private-','excluded-program','filePath','location',sys.argv[2]])
 if m['kind']=='storyboard': assert 'rows' in m['content'] and 'cells' in m['content']
 if m['kind']=='editing': assert m['content']['tracks'][1]['clips'][0]['gain']==0.5
 print(json.dumps([m['kind'], m['partial'],m['revision']]))
`,summaryZip,profile,kind],{encoding:'utf8',windowsHide:true})))
      await d.click('.legacy-source-tools details > summary',null,i)
      }
      await d.click('.legacy-source-tools > summary')
      report.stage='home: partial export'
      const partialZip=path.join(run,'partial.zip')
      const blockedIndex=await d.evaluate(suffix=>[...document.querySelectorAll('[data-migration=project]')].findIndex(b=>!b.textContent.endsWith(suffix)),suffix)
      assert.notEqual(blockedIndex,-1)
      await d.click('[data-migration=project]',null,blockedIndex)
      await d.wait(()=>d.evaluate(()=>document.querySelector('.legacy-review')?.dataset.phase==='blocked'),'blocked source')
      assert.equal(await d.find('[data-migration=copy]'),null)
      assert.equal(await d.find('[data-migration=destination]'),null)
      await d.main(file=>{globalThis.__mediaInAppAudit.electron.dialog.showSaveDialog=async()=>({canceled:false,filePath:file})},partialZip)
      await click('extract')
      await wait(()=>d.evaluate(()=>!!document.querySelector('.legacy-review [role=status]')),'partial export receipt')
      report.partial=JSON.parse(execFileSync('python',['-I','-c',`
import json,sys,zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
 m=json.loads(z.read('manifest.json'))
 assert m['partial'] and 'unresolved-project-document' in m['issues'] and m['files']==[]
 assert 'recover-b-draft' in str(m) and 'private-a' not in str(m) and 'excluded-plugin-source' not in str(m)
 print(json.dumps(dict(partial=m['partial'],documents=len(m['documents']),issues=m['issues'])))
`,partialZip],{encoding:'utf8',windowsHide:true}))
      report.independent=[]
      for(const kind of ['history','board']) {
        await click(kind)
        await phase('ready')
        const summary=await d.evaluate(()=>document.querySelector('.legacy-review').innerText)
        assert.doesNotMatch(summary,/private-a|private-b/)
        if (kind==='history') assert.match(summary,/待核对 1/)
        if (kind==='board') assert.match(summary,/画板 1/)
        const target=path.join(run,kind+'.hoodcreative')
        await d.main(file=>{globalThis.__mediaInAppAudit.electron.dialog.showSaveDialog=async()=>({canceled:false,filePath:file})},target)
        await click('destination')
        await d.wait(()=>d.find('[data-migration=copy]'),'independent destination')
        await click('copy')
        await phase('published')
        report.independent.push({kind,hash:fileHash(target),summary})
      }
      await d.main((file,zip)=>{globalThis.__mediaInAppAudit.electron.dialog.showSaveDialog=async options=>({canceled:false,filePath:options.defaultPath==='originals.zip'?zip:file})},file,zip)
    }
    const index=await d.evaluate(suffix=>[...document.querySelectorAll('[data-migration=project]')].findIndex(b=>b.textContent.endsWith(suffix)),suffix)
    assert.notEqual(index,-1)
    await d.click('[data-migration=project]',null,index)
    }
    await selectSource()
    await phase('ready')
    await click('extract')
    await wait(()=>d.evaluate(()=>document.querySelector('.legacy-review [role=status]')?.innerText.includes('2')), 'originals extracted')
    report.originals=JSON.parse(execFileSync('python',['-I','-c',`
import hashlib,json,sys,zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
 m=json.loads(z.read('manifest.json'))
 assert len(m['files'])==2 and len(z.namelist())==3 and m['format']=='hoodmagic-legacy-originals'
 for item in m['files']:
  data=z.read(item['path'])
  assert item['path'].startswith('originals/') and len(data)==item['sizeBytes'] and hashlib.sha256(data).hexdigest()==item['sha256']
 assert not m['partial'] and len(m['documents'])==2 and 'private-a-message' in str(m) and 'private-a-draft' in str(m)
 assert sys.argv[2] not in str(m) and 'private-b' not in str(m)
 print(json.dumps(m['files']))
`,zip,profile],{encoding:'utf8',windowsHide:true}))
    await click('destination')
    await d.wait(()=>d.find('[data-migration=copy]'),'destination')
    await d.capture('review')
    await click('copy')
    await phase('published')
    await d.capture('published')
    assert.ok(await d.find('[data-migration=open]'))
    const original=fileHash(file)
    const port=await inspectorPort()
    await d.main(port=>{
      const audit=globalThis.__mediaInAppAudit,cp=process.getBuiltinModule('child_process'),spawn=cp.spawn
      cp.spawn=function(exe,args,options){
        if(exe!==process.execPath||!args.some(a=>a.startsWith('--hoodmagic-project=')))return spawn(exe,args,options)
        if(audit.child) throw Error('duplicate launch')
        audit.profile=args.find(a=>a.startsWith('--user-data-dir=')).slice('--user-data-dir='.length)
        return audit.child=spawn(exe,[...args,'--inspect=127.0.0.1:'+port,'--use-angle=d3d11-warp'],options)
      }
      process.getBuiltinModule('module').syncBuiltinESMExports()
    },port)
    report.stage='open migrated project'
    await click('open')
    let ui
    try {
      const childProfile=await wait(()=>d.main(()=>globalThis.__mediaInAppAudit.profile),'child profile')
      assert.ok(childProfile.startsWith(path.join(run,'home/profile/project-domains')+path.sep))
      const trace=report.opened={actions:[],inputs:[],captures:[]}
      ui=await connect({applicationRoot,profile:childProfile,port,output,retainInspectorPromises:true,bootstrapSettleMs:1200},{exitCode:null},trace)
      await wait(()=>ui.find('.creative-composer textarea'),'active composer')
      await ui.click('.creative-composer textarea');await ui.type('After migration')
      await wait(()=>ui.evaluate(async()=> (await window.videoTool.creative({type:'snapshot'})).snapshot.sessions.some(s=>s.value.draft?.includes('After migration'))),'edit migrated document')
      await ui.key('S',['control'])
      await wait(()=>fileHash(file)!==original&&!fs.existsSync(file+'.lock'),'saved migrated file',30000)
      await ui.capture('after-edit')
    } finally {
      if(ui) {
        await ui.main(()=>{setTimeout(()=>globalThis.__mediaInAppAudit.electron.app.quit(),200)}).catch(()=>{})
        await ui.finish().catch(()=>{})
        report.closed=await wait(()=>d.main(()=>globalThis.__mediaInAppAudit.child.exitCode===0),'child exit',15000).catch(()=>false)
      }
      await d.main(()=>{const c=globalThis.__mediaInAppAudit.child;if(c&&c.exitCode===null)c.kill()})
    }
    assert.equal(report.closed,true)
    const hash=fileHash(file)
    assert.notEqual(original,hash)
    report.published=original
    await selectSource()
    await phase('published')
    assert.equal(await d.evaluate(()=>document.querySelector('[data-migration=open]').disabled),false)
    await click('rollback')
    await phase('original')
    assert.equal(fileHash(file),hash)
    assert.deepEqual(source.map(fileHash),before)
    report.copyHash=hash
  })
  await launch({run,output,report},'reopen',{file},async d=>{
    report.stage='reopen: history'
    await d.wait(()=>d.evaluate(()=>!!document.querySelector('.creative-intent-tools')),'file window')
    const snapshot=await d.evaluate(async()=>(await window.videoTool.creative({type:'snapshot'})).snapshot)
    assert.equal(snapshot.projects.length,1)
    assert.deepEqual(snapshot.tasks.map(t=>t.value.taskKind),['canvas','canvas'])
    assert.match(JSON.stringify(snapshot.documents),/private-a-message/)
    assert.doesNotMatch(JSON.stringify(snapshot),/private-b/)
    assert.ok(snapshot.sessions.some(s=>s.value.draft?.includes('After migration')))
    report.history=snapshot.documents.length
  })
  assert.deepEqual(source.map(fileHash),before)
  for (const {kind,hash} of report.independent) {
    const target=path.join(run,kind+'.hoodcreative')
    await launch({run,output,report},'reload-'+kind,{file:target},async d=>{
      report.stage='reload '+kind
      await d.wait(()=>d.evaluate(()=>!!document.querySelector('.creative-intent-tools')),'independent file')
      const snapshot=await d.evaluate(async()=>(await window.videoTool.creative({type:'snapshot'})).snapshot)
      assert.deepEqual(snapshot.tasks.map(t=>t.value.taskKind),['canvas'])
      assert.doesNotMatch(JSON.stringify(snapshot),/private-a|private-b/)
      if(kind==='history') assert.match(JSON.stringify(snapshot.documents),/old-video.*unknown-no-retry/)
      if(kind==='board') assert.equal(snapshot.projects[0].value.title,'独立画板测试')
      assert.equal(fileHash(target),hash)
    })
  }
  assert.deepEqual(source.map(fileHash),before)
  report.status='Passed'; report.stage='complete'
}
main().catch(error=>{report.failure=String(error); console.error(error); process.exitCode=1}).finally(()=>fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(report,null,2)))
