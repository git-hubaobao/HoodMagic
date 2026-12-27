'use strict'
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const {createRequire}=require('node:module')
const {root,applicationRoot,launch,fileHash}=require('./project-canvas-fixtures/toolbox-electron.cjs')
const {toolbox}=require('./project-canvas-fixtures/toolbox-api.cjs')
const {withDiagnostics}=require('./project-canvas-fixtures/toolbox-ui.cjs')
const base=path.join(root,'tmp/project-canvas')
fs.mkdirSync(base,{recursive:true})
const run=fs.mkdtempSync(path.join(base,'library-tools-'))
const output=path.join(root,'output/project-canvas',path.basename(run))
fs.mkdirSync(output,{recursive:true})
const report={status:'Failed',stage:'fixture',checks:[],realAPI:'Unrun'}
const context={run,output,report}
const picture=path.join(run,'local-image.png')
const file=path.join(run,'original.hoodcreative')
const inspect=(d,ids)=>d.evaluate(async ids=>{
  const api=window.videoTool
  const scene=(await api.getDirectorScene(ids.director)).content
  const planes=scene.objects.filter(o=>o.kind==='image_plane')
  const plane=planes[0]
  const texture=scene.assetReferences.find(a=>a.id===plane?.textureAssetId)
  const book=await api.getStoryboardBook(ids.storyboard)
  const draft=book.cells.find(c=>c.cellId===ids.cell).draft
  const cut=await api.getEditProject(ids.editing)
  const clip=cut.sequence.tracks.flatMap(t=>t.clips)[0]
  return {director:texture?.contentId,sha:texture?.sha256,storyboard:draft.references?.[0]?.source.contentId,
    editing:clip?.source.assetId,track:clip?.id,uniquePlaneCount:new Set(planes.map(p=>p.id)).size,
    planes:planes.map(p=>({id:p.id,content:scene.assetReferences.find(a=>a.id===p.textureAssetId)?.contentId}))}
},ids)
async function main(){
  const sharp=createRequire(path.join(applicationRoot,'package.json'))('sharp')
  await sharp({create:{width:320,height:180,channels:3,background:'#308ac7'}}).png().toFile(picture)
  await launch(context,'source',{file,createTitle:'Library test'},async d=>withDiagnostics(d,report,async()=>{
    const api=toolbox(d,report)
    const project=(await api.list()).project
    const book=await api.create('storyboard','图片分镜')
    const scene=await api.create('director','图片导演台')
    const cut=await api.create('editing','图片剪辑')
    report.stage='import'
    await d.main(file=>{globalThis.__mediaInAppAudit.electron.dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]})},picture)
    await d.evaluate(async()=>window.videoTool.importWorkbenchLibrary({operationId:crypto.randomUUID(),target:{scope:{kind:'local'},folderId:null},source:{kind:'native_picker'}}))
    await d.wait(()=>d.evaluate(async()=> (await window.videoTool.listWorkbenchLibrary({scope:{kind:'local'},category:'image'})).items.length===1),'local PNG')
    report.stage='storyboard library attachment'
    const input=await d.evaluate(async bookId=>{
      const api=window.videoTool
      const [{entry,placement}]=(await api.listWorkbenchLibrary({scope:{kind:'local'},category:'image'})).items
      let doc=await api.getStoryboardBook(bookId)
      if(!doc.rows.length){
        await api.applyStoryboardCommand({commandId:crypto.randomUUID(),clientId:'library-tools',bookId,
          guard:{structureRevision:doc.book.structureRevision},operation:{kind:'insertRows',count:1}})
        doc=await api.getStoryboardBook(bookId)
      }
      const column=doc.columns.find(c=>c.kind==='image')??doc.columns.find(c=>c.kind==='text')
      const cell=doc.cells.find(c=>c.columnId===column.columnId)
      const target={bookId,rowId:cell.rowId,columnId:cell.columnId,cellId:cell.cellId}
      await api.attachStoryboardDraftLibrarySelection({commandId:crypto.randomUUID(),target,expectedDraftRevision:cell.draftRevision,
        entryId:entry.id,placementId:placement.id,expectedEntryRevision:entry.revision,expectedPlacementRevision:placement.revision})
      return {content:entry.source.fileId,cell:cell.cellId}
    },book.id)
    assert.ok(input.content)
    report.ids={storyboard:book.id,cell:input.cell,director:scene.id,editing:cut.id}
    report.checks.push('storyboard draft attachment via production preload')
    const open=async doc=>{
      await d.click('.nav-button',['工具箱','Toolbox'])
      await d.click('.toolbox-list button',['打开原作: '+doc.title,'Open original: '+doc.title])
    }
    report.stage='director image plane'
    await open(scene)
    await d.click('details.director-more-models > summary',['更多模型','More models'])
    for (let count=1;count<=2;count++) {
      await d.click('.director-palette button',['图片背景','Image plane'])
      await d.click('.director-texture-list button')
      await d.wait(()=>d.evaluate(()=>!document.querySelector('.director-texture-list')),'texture picker closed')
      await d.click('.director-header-tools button',['保存','Save'])
      await d.wait(async()=>(await inspect(d,report.ids)).planes.length===count,'saved plane '+count)
    }
    const planes=(await inspect(d,report.ids)).planes
    assert.equal(new Set(planes.map(p=>p.id)).size,2)
    for(const plane of planes)assert.equal(plane.content,input.content)
    await d.capture('director')
    await d.click('.director-back',['返回场景列表','Back to scenes'])
    report.checks.push('director texture via library UI')
    report.stage='edit library reference'
    await open(cut)
    await d.click('.ve-bin-tabs button',['本地素材','Local media'])
    await d.click('.ve-bin li button',['引用','Reference'])
    await d.click('.ve-bin li button[aria-label^="加入时间线"],.ve-bin li button[aria-label^="Add to timeline"]')
    await d.wait(async()=>!!(await inspect(d,report.ids)).editing,'saved clip')
    await d.capture('editing')
    report.checks.push('editing reference and placement via library UI')
    await d.click('.nav-button',['工具箱','Toolbox'])
    report.stage='checkpoint'
    report.saved=await inspect(d,report.ids)
    assert.equal(report.saved.uniquePlaneCount,2)
    for(const key of ['director','editing','storyboard'])assert.equal(report.saved[key],input.content,key)
    assert.equal(report.saved.sha,fileHash(picture))
    const receipt=await d.evaluate(async projectId=>(await window.videoTool.creative({type:'saveProjectFile',projectId,operationId:crypto.randomUUID()})).result,project.id)
    assert.equal(receipt.projectId,project.id)
  }))
  report.stage='cold open'
  const copy=path.join(run,'transfer.hoodcreative')
  fs.copyFileSync(file,copy,fs.constants.COPYFILE_EXCL)
  await launch(context,'cold',{file:copy},async d=>{
    report.restored=await inspect(d,report.ids)
    assert.equal(report.restored.uniquePlaneCount,2)
    assert.deepEqual(report.restored,report.saved)
    report.checks.push('file-only transfer preserves original and three native references')
  })
  report.stage='complete'
  report.status='Passed'
}
main().catch(error=>{report.error=String(error.stack);process.exitCode=1}).finally(()=>{
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(report,null,2))
  console.log(output,report.status,report.stage,report.error??'')
})
