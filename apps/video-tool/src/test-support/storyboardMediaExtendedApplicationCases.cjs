'use strict'
// Real built App audit extension. Synthetic inputs only; no bridge replacement or live supplier transport.
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path')
const {createHash, randomUUID} = require('node:crypto')
const {DatabaseSync} = require('node:sqlite')
const {dialog} = require('electron')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const extraPostCount = 4
async function buildFixture({req,audio,png,temporary,videoPath}) {
  const images=await Promise.all(['#b92355','#406aaf','#f0b521'].map(background=>req('sharp')({create:{width:1920,height:1920,channels:3,background}}).png().toBuffer()))
  const imagePath=path.join(temporary,'media-input.png');fs.writeFileSync(imagePath,png,{flag:'wx'})
  const route=(host,method,url,json,rest={})=>({host,method,path:url,json,...rest})
  return {syntheticPaths:{image:imagePath,video:videoPath},imageHashes:images.map(sha),routes:[
    route('api.openai.com','POST','/v1/images/generations',{data:images.map(bytes=>({b64_json:bytes.toString('base64')}))},{requestIndex:2,delayMs:10000}),
    route('api.minimax.cn','POST','/v1/music_generation',{base_resp:{status_code:0},data:{status:2,audio:audio.toString('hex')},extra_info:{audio_length:2000}}),
    ...['text','video'].flatMap(kind=>[
      route('api-beijing.klingai.com','POST','/v1/audio/'+kind+'-to-audio',{code:0,data:{task_id:'storyboard-'+kind+'-sound',task_status:'submitted'}}),
      route('api-beijing.klingai.com','GET','/v1/audio/'+kind+'-to-audio/storyboard-'+kind+'-sound',{code:0,data:{task_id:'storyboard-'+kind+'-sound',task_status:'succeed',task_result:{audios:[{url_mp3:'https://storyboard-media.invalid/'+kind+'.mp3',duration_mp3:'2'}],...(kind==='video'?{videos:[{id:'associated-must-not-adopt',url:'https://storyboard-media.invalid/associated.mp4',duration:'5'}]}:{})}}})
    ]),
    {host:'storyboard-media.invalid',method:'GET',path:'/text.mp3',requestIndex:1,status:503,json:{error:'synthetic download failure'}},
    {host:'storyboard-media.invalid',method:'GET',path:'/text.mp3',requestIndex:2,base64:audio.toString('base64'),contentType:'audio/mpeg'},
    {host:'storyboard-media.invalid',method:'GET',path:'/video.mp3',base64:audio.toString('base64'),contentType:'audio/mpeg'},
    {host:'storyboard-media.invalid',method:'GET',path:'/associated.mp4',requestIndex:1,base64:fs.readFileSync(videoPath).toString('base64'),contentType:'video/mp4'},
  ]}
}
async function runMediaCases(ctx) {
  const {ev,check,click,wait,capture,window,result,config,requests,models,delay}=ctx
  assert(config.extendedMedia&&config.mediaFixture)
  const original=await ctx.get(),originalTitle=original.book.title,fixture=config.mediaFixture
  const key=async(keyCode,modifiers=[])=>{for(const type of ['keyDown','keyUp'])window.webContents.sendInputEvent({type,keyCode,modifiers});result.uiActions.push({type:'native-key',key:keyCode,modifiers});await delay(45)}
  const fill=async(selector,value)=>{await click(selector);await key('a',['control']);await window.webContents.insertText(value);result.uiActions.push({type:'native-text',selector,value});await delay(80)}
  const choose=async(selector,value)=>{
    const index=await ev((s,v)=>{const e=document.querySelector(s);if(!e)return -1;e.scrollIntoView({block:'nearest'});e.focus();return [...e.options].findIndex(o=>o.value===v)},selector,value)
    assert(index>=0,'Native option: '+value);result.uiActions.push({type:'programmatic-focus-setup',selector})
    await key('Home');for(let n=0;n<index;n++)await key('Down');await key('Tab')
    assert.equal(await ev(s=>document.querySelector(s).value,selector),value)
  }
  const close=async()=>{if(await ev(()=>!!document.querySelector('.storyboard-cell-composer')))await click('.storyboard-cell-composer header button')}
  const book=await ev(r=>window.videoTool.createStoryboardBook(r),{commandId:randomUUID(),title:'Extended media acceptance'})
  const bookId=book.book.bookId,get=()=>ev(id=>window.videoTool.getStoryboardBook(id),bookId)
  const apply=async operation=>{const d=await get(),c='cellId'in operation?d.cells.find(c=>c.cellId===operation.cellId):undefined;return ev(r=>window.videoTool.applyStoryboardCommand(r),{commandId:randomUUID(),clientId:'media-app-acceptance',bookId,guard:c?{cells:[{cellId:c.cellId,expectedValueRevision:c.valueRevision,expectedDraftRevision:c.draftRevision}]}:{structureRevision:d.book.structureRevision},operation})}
  const target=c=>({bookId:c.bookId,rowId:c.rowId,columnId:c.columnId,cellId:c.cellId})
  const current=async kind=>{const d=await get(),column=d.columns.find(c=>c.kind===kind&&!c.deletedAt);return d.cells.find(c=>c.columnId===column.columnId&&c.rowId===d.rows[0].rowId)}
  const openBook=async title=>{
    await close();await click('.nav-list button','分镜|Storyboard')
    if(await ev(()=>!!document.querySelector('.storyboard-sheet')))await click('.storyboard-header button[aria-label="返回分镜列表"],.storyboard-header button[aria-label="Back to storyboards"]')
    await click('.storyboard-book-open',title)
    await wait(()=>ev(t=>document.querySelector('.storyboard-title')?.value===t,title),'selected storyboard')
  }
  const openCell=async cell=>{await close();await click('[data-grid-address="'+cell.cellId+'"] button');await wait(()=>ev(()=>!!document.querySelector('.storyboard-cell-composer')),'native cell composer')}
  const saveDraft=async(cell,draft)=>apply({kind:'saveCellDraft',cellId:cell.cellId,draft:{prompt:'',parameters:{},contextSelections:[],mediaSelections:[],...draft}})
  const versions=cell=>ev(t=>window.videoTool.listStoryboardCellVersions(t),target(cell))
  const generations=cell=>ev(t=>window.videoTool.listStoryboardCellGenerations(t),target(cell))
  const nativeReady=(state,ids)=>ev((expected,versionIds)=>{
    const status=document.querySelector('.storyboard-generation-status')
    const refresh=[...status?.querySelectorAll('button')??[]].find(b=>/查询任务状态|Refresh task state/.test(b.textContent))
    return status?.querySelector('strong')?.textContent===expected&&refresh&&!refresh.disabled&&versionIds.every(id=>{
      const button=document.querySelector('.storyboard-version[data-version-id="'+id+'"] button')
      return button&&!button.disabled
    })
  },state,ids)
  const complete=async(cell,expected,{state='succeeded',hashes=[],native=true}={})=>wait(async()=>{
    const g=(await generations(cell)).find(item=>item.commandId===expected.commandId)
    if(!g)return null
    assert.equal(g.runId,expected.runId,'completion must retain its accepted run');assert.deepEqual(g.target,target(cell))
    if(g.state==='submission_unknown'||g.state==='cancelled'||g.state==='failed'&&state!=='failed')throw Error('Unexpected media generation '+JSON.stringify(g))
    if(g.state!==state||g.versionIds.length!==hashes.length)return null
    if(state==='materialization_pending'&&g.errorCode!=='storyboard_result_save_pending')return null
    if(native&&!await nativeReady(state,g.versionIds))return null
    assert.equal(new Set(g.versionIds).size,hashes.length)
    const candidates=(await versions(cell)).filter(v=>g.versionIds.includes(v.versionId))
    assert.equal(candidates.length,hashes.length)
    const artifacts=db.prepare('SELECT id,node_id,content_identity,availability FROM artifacts WHERE run_id=?').all(g.runId)
    for(const candidate of candidates){
      assert.equal(candidate.cellId,cell.cellId);assert.equal(candidate.sourceRunId,g.runId);assert.equal(candidate.frozenInputId,g.commandId)
      const artifact=artifacts.find(a=>a.id===candidate.sourceArtifactId);assert(artifact)
      assert.equal(artifact.node_id,cell.cellId);assert.equal(artifact.availability,'available')
      assert.equal(artifact.content_identity,'sha256:'+content(candidate.mediaSource.contentId))
    }
    assert.equal(new Set(candidates.map(v=>v.sourceArtifactId)).size,hashes.length)
    assert.deepEqual(candidates.map(v=>content(v.mediaSource.contentId)).sort(),hashes.slice().sort())
    if(state==='succeeded'){
      assert.equal(g.errorCode,undefined)
      assert.deepEqual(candidates.map(v=>v.sourceArtifactId).sort(),artifacts.map(a=>a.id).sort())
    }
    assert.equal(readRun(g.runId).commandId,g.commandId)
    return g
  },'exact local media '+state)
  const nativeGenerate=async cell=>{await openCell(cell);const previous=(await generations(cell)).map(g=>g.commandId);await click('.storyboard-cell-composer button.primary-button','^生成$|^Generate$');return wait(async()=>(await generations(cell)).find(g=>g.runId&&!previous.includes(g.commandId)),'new native generation command')}
  const nativeAdopt=async(cell,versionId)=>{await wait(()=>ev(id=>{const b=document.querySelector('.storyboard-version[data-version-id="'+id+'"] button');return b&&!b.disabled},versionId),'native candidate ready');await click('.storyboard-version[data-version-id="'+versionId+'"] button','采用此版本|Adopt version|已采用|^Adopted$');await wait(async()=>{const c=(await get()).cells.find(c=>c.cellId===cell.cellId);return c.value.slots?.some(s=>s.selectedVersionId===versionId)&&await ev(id=>{const b=document.querySelector('.storyboard-version[data-version-id="'+id+'"] button');return b&&!b.disabled},versionId)},'exact candidate adoption')}
  const posts=()=>requests().filter(r=>r.method==='POST').length,initialPosts=posts()
  // MainCoreRuntimeSupport keeps application data beneath Electron userData/video-tool.
  const dataDirectory=path.join(config.profile,'video-tool')
  const dbPath=path.join(dataDirectory,'generation-storage','generation-runtime.sqlite')
  assert(fs.existsSync(dbPath),'Expected isolated real generation SQLite')
  const db=new DatabaseSync(dbPath,{readOnly:true})
  const readRun=id=>{const row=db.prepare('SELECT command_id,owner_json,input_snapshot_json,configuration_snapshot_json,retry_source_run_id FROM generation_runs WHERE id=?').get(id);assert(row);return{commandId:row.command_id,owner:JSON.parse(row.owner_json),input:JSON.parse(row.input_snapshot_json),configuration:JSON.parse(row.configuration_snapshot_json),retrySourceRunId:row.retry_source_run_id}}
  const content=id=>{const row=db.prepare('SELECT content_hash,relative_path FROM workbench_managed_content WHERE id=?').get(id);assert(row);const file=path.join(dataDirectory,'workbench',row.relative_path);assert.equal(sha(fs.readFileSync(file)),row.content_hash);return row.content_hash}
  const originalOpen=dialog.showOpenDialog
  let collision
  try {
    await openBook(book.book.title)
    const imageCell=await current('image')
    await check('native-delayed-image-partial-save-switch-and-exact-slot',async()=>{
      await openCell(imageCell);dialog.showOpenDialog=async()=>({canceled:false,filePaths:[fixture.syntheticPaths.image]})
      await click('.storyboard-cell-composer button','^导入本地素材$|^Import local media$')
      await wait(async()=>((await current('image')).value.slots?.length??0)===1,'seed image import')
      dialog.showOpenDialog=originalOpen
      const before=await current('image'),initialSlot=before.value.slots[0]
      await close();const prompt='Delayed three image candidates.'
      await saveDraft(before,{modelConfigId:models.image.id,prompt,parameters:{aspectRatio:'1:1',resolution:'2k',quality:'high',outputFormat:'png',count:3}})
      collision=path.join(dataDirectory,'workbench','blobs',fixture.imageHashes[2]+'.png')
      assert(!fs.existsSync(collision));fs.mkdirSync(collision)
      const accepted=await nativeGenerate(before);await wait(()=>posts()===initialPosts+1,'one delayed image POST')
      const running=(await generations(before)).find(g=>g.commandId===accepted.commandId);assert(['preparing','queued','running'].includes(running.state))
      await fill('.storyboard-cell-composer textarea[aria-label="单元格生成提示词"],.storyboard-cell-composer textarea[aria-label="Cell generation prompt"]','New draft after submission.')
      await close();await openCell(await current('audio'));await close();await openBook(originalTitle)
      const observed=await ev(id=>window.videoTool.getStoryboardBook(id),ctx.bookId)
      const partial=await complete(before,accepted,{state:'materialization_pending',hashes:fixture.imageHashes.slice(0,2),native:false});assert.equal(partial.versionIds.length,2)
      assert.deepEqual(await ev(id=>window.videoTool.getStoryboardBook(id),ctx.bookId),observed,'late receipt cannot change the other book')
      const after=await current('image');assert.deepEqual(after.value,before.value);assert.equal(after.draft.prompt,'New draft after submission.')
      const run=readRun(partial.runId);assert.deepEqual(run.owner,{kind:'storyboard',...target(before)});assert.equal(run.input.prompt,prompt);assert.equal(run.configuration.count,3);assert.equal(posts(),initialPosts+1)
      await openBook(book.book.title);await openCell(after)
      await wait(()=>ev(()=>!![...document.querySelectorAll('.storyboard-generation-status button')].find(e=>/恢复结果保存|Recover result saving/.test(e.textContent))),'native result recovery action')
      await capture('image-partial-save')
      assert(fs.lstatSync(collision).isDirectory()&&fs.readdirSync(collision).length===0);fs.rmdirSync(collision);collision=undefined
      await click('.storyboard-generation-status button','恢复结果保存|Recover result saving')
      const recovered=await complete(after,partial,{hashes:fixture.imageHashes});assert.equal(recovered.runId,partial.runId);assert.equal(recovered.commandId,partial.commandId);assert.equal(recovered.versionIds.length,3);assert.deepEqual(recovered.versionIds.slice(0,2),partial.versionIds)
      const candidates=(await versions(after)).filter(v=>recovered.versionIds.includes(v.versionId))
      assert.deepEqual(candidates.map(v=>content(v.mediaSource.contentId)).sort(),fixture.imageHashes.slice().sort())
      await choose('select[aria-label="采用到素材槽"],select[aria-label="Adopt into slot"]',initialSlot.slotId)
      await nativeAdopt(after,recovered.versionIds[0]);await nativeAdopt(after,recovered.versionIds[1])
      const replaced=await current('image');assert.equal(replaced.value.slots.length,1);assert.equal(replaced.value.slots[0].slotId,initialSlot.slotId);assert.equal(replaced.value.slots[0].selectedVersionId,recovered.versionIds[1]);assert.equal(posts(),initialPosts+1)
      await capture('image-exact-slot-adoption');await close()
      return{evidence:'Native generate, later draft edit, cell/book navigation, empty synthetic target-directory collision, native recovery and exact-slot replacement; real Main/SQLite.',commandId:partial.commandId,runId:partial.runId,candidateHashes:fixture.imageHashes,slotId:initialSlot.slotId}
    })
    const audioModels=await ev(async()=>{
      const api=window.videoTool,{registryFingerprint}=await api.listProviderInstallationDefinitions()
      const mini=await api.upsertProviderInstallation({registryFingerprint,providerDefinitionId:'minimax',connectionKind:'official',connectionScope:'minimax.music',url:'https://api.minimax.cn',apiKey:'test-provider-chain-synthetic-storyboard',displayName:'Synthetic storyboard music'})
      const music=await api.addManagedProviderModel({registryFingerprint,providerInstallationId:mini.id,upstreamModel:'music-3.0'})
      const kling=await api.upsertProviderInstallation({registryFingerprint,providerDefinitionId:'kling',connectionKind:'official',url:'https://api-beijing.klingai.com',apiKey:'test-provider-chain-synthetic-storyboard',displayName:'Synthetic storyboard sound'})
      const text=await api.addManagedProviderModel({registryFingerprint,providerInstallationId:kling.id,upstreamModel:'kling-text-to-audio'})
      const video=await api.addManagedProviderModel({registryFingerprint,providerInstallationId:kling.id,upstreamModel:'kling-video-to-audio'})
      return{music,text,video}
    })
    // Semantic model setup bypasses the Settings session that normally refreshes App's catalog on close.
    await click('.app-settings-button')
    await wait(()=>ev(()=>!!document.querySelector('.settings-modal')),'native Settings session')
    await click('.settings-modal-header .modal-close-button')
    await wait(()=>ev(()=>!document.querySelector('.settings-modal')),'native Settings close refresh')
    const audioCatalog=await ev(()=>window.videoTool.listProviderRuntimeCatalog())
    for(const model of Object.values(audioModels))assert(audioCatalog.models.some(m=>m.modelConfigId===model.id&&m.mediaKind==='audio'),'Main projects the exact reviewed audio model')
    // Standard books intentionally have no fixed-video column. Add a typed test-only column via trusted IPC.
    await apply({kind:'insertColumn',column:{title:'Fixed video original',kind:'video',binding:{kind:'reference',role:'reference_video',semanticOrder:300},options:[]}})
    const videoCell=await current('video');await openCell(videoCell)
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[fixture.syntheticPaths.video]})
    await click('.storyboard-cell-composer button','^导入本地素材$|^Import local media$')
    await wait(async()=>((await current('video')).value.slots?.length??0)===1,'fixed synthetic video import')
    dialog.showOpenDialog=originalOpen;await close()
    const fixedVideo=await current('video'),fixedVersion=(await versions(fixedVideo)).find(v=>v.versionId===fixedVideo.value.slots[0].selectedVersionId)
    assert.equal(content(fixedVersion.mediaSource.contentId),config.syntheticMedia.videoSha256)
    for(const kind of ['music','text','video'])await check('native-audio-'+kind+'-exact-contract'+(kind==='text'?'-download-recovery':''),async()=>{
      let cell=await current('audio');const beforeVideo=await current('video'),beforePosts=posts()
      const mode=kind==='music'?'music':kind==='text'?'text_to_sound':'video_to_sound',prompt='Synthetic '+kind+' sound for a paper bird.'
      await saveDraft(cell,{modelConfigId:audioModels[kind].id,mode,prompt,parameters:kind==='music'?{format:'mp3',instrumental:true,musicInputMode:'description'}:kind==='text'?{format:'mp3',duration:5}:{format:'mp3',asmrMode:false},mediaSelections:kind==='video'?[fixedVideo.value.slots[0].slotId]:[]})
      await openCell(cell)
      const projected=audioCatalog.models.find(m=>m.modelConfigId===audioModels[kind].id)
      await wait(()=>ev(expected=>{
        const button=document.querySelector('.storyboard-cell-composer .media-composer__model .select-menu-button')
        const parameters=document.querySelector('.storyboard-generation-parameters')
        return button?.dataset.value===expected.modelConfigId&&button.title===expected.display.modelLabel&&parameters&&
          (expected.capabilities.parameterSchema?.controls??[]).every(control=>parameters.querySelector('[id$="-'+control.key+'"]'))
      },projected),'exact Renderer audio model and parameter schema')
      const savedDraft=(await current('audio')).draft
      assert.equal(savedDraft.modelConfigId,audioModels[kind].id);assert.equal(savedDraft.mode,mode)
      if(kind==='video'){
        assert(projected.capabilities.parameterSchema.controls.some(c=>c.key==='asmrMode'&&c.kind==='toggle'))
        await click('.storyboard-generation-parameters input[type="checkbox"][id$="-asmrMode"]')
        await wait(async()=>(await current('audio')).draft.parameters.asmrMode===true,'native ASMR toggle persisted')
      }
      const accepted=await nativeGenerate(cell);let generated
      if(kind==='text'){
        const failed=await complete(cell,accepted,{state:'failed'});assert.equal(failed.recoveryAvailable,true)
        await close();await openCell(cell)
        await wait(()=>ev(()=>!![...document.querySelectorAll('.storyboard-generation-status button')].find(b=>/恢复结果保存|Recover result saving/.test(b.textContent))),'reopened native download recovery')
        await capture('audio-download-recoverable');await click('.storyboard-generation-status button','恢复结果保存|Recover result saving')
        const child=await wait(async()=>(await generations(cell)).find(next=>next.runId&&next.commandId!==failed.commandId&&readRun(next.runId).retrySourceRunId===failed.runId),'original-command recovery child')
        generated=await complete(cell,child,{hashes:[config.syntheticMedia.audioSha256]});assert.equal(readRun(generated.runId).retrySourceRunId,failed.runId);assert.deepEqual(readRun(generated.runId).input,readRun(failed.runId).input)
        const repeated=await ev(r=>window.videoTool.recoverStoryboardMaterialization(r),{commandId:failed.commandId,target:target(cell)});assert.equal(repeated.runId,generated.runId)
        assert.equal(requests().filter(r=>r.host==='storyboard-media.invalid'&&r.path==='/text.mp3').length,2)
      }else generated=await complete(cell,accepted,{hashes:[config.syntheticMedia.audioSha256]})
      const run=readRun(generated.runId);assert.deepEqual(run.owner,{kind:'storyboard',...target(cell)})
      const native=requests().filter(r=>r.method==='POST').at(-1).nativeBody
      if(kind==='music')assert.deepEqual(native,{model:'music-3.0',prompt,is_instrumental:true,stream:false,output_format:'hex',audio_setting:{format:'mp3'}})
      else if(kind==='text')assert.deepEqual(native,{external_task_id:run.retrySourceRunId??generated.runId,prompt,duration:5})
      else{assert.deepEqual(native,{external_task_id:generated.runId,video_url:native.video_url,sound_effect_prompt:prompt,asmr_mode:true});assert.equal(new URL(native.video_url).hostname,'storage.provider-chain.invalid');assert.equal(run.input.references.length,1);assert.equal(run.input.references[0].contentHash,config.syntheticMedia.videoSha256)}
      assert.equal(generated.versionIds.length,1)
      const version=(await versions(cell)).find(v=>v.versionId===generated.versionIds[0]);assert(version);assert.equal(content(version.mediaSource.contentId),config.syntheticMedia.audioSha256)
      const companionRequests=requests().filter(r=>r.host==='storyboard-media.invalid'&&r.path==='/associated.mp4')
      assert.equal(companionRequests.length,kind==='video'?1:0)
      if(kind==='video'){
        assert.deepEqual(companionRequests[0],{host:'storyboard-media.invalid',path:'/associated.mp4',method:'GET',authType:'none',matched:true,requestIndex:1,nativeBody:{}})
        const parent=db.prepare('SELECT id,workflow_id,run_id,node_id,media_kind,associated_artifacts_json FROM artifacts WHERE id=?').get(version.sourceArtifactId)
        assert(parent);assert.equal(parent.media_kind,'audio');assert.equal(parent.run_id,generated.runId);assert.equal(parent.node_id,cell.cellId)
        const companions=JSON.parse(parent.associated_artifacts_json);assert.equal(companions.length,1)
        const companion=companions[0],companionId='audio-video-'+sha(Buffer.from(generated.runId+':associated-must-not-adopt')).slice(0,48)
        assert.equal(companion.id,companionId);assert.equal(companion.parentArtifactId,parent.id);assert.equal(companion.runId,generated.runId)
        assert.equal(companion.workflowId,parent.workflow_id);assert.equal(companion.nodeId,cell.cellId)
        assert.equal(companion.mediaKind,'video');assert.equal(companion.role,'soundtrack_video');assert.equal(companion.availability,'available')
        assert.deepEqual(companion.locator,{kind:'controlled_local',url:'hoodmagic-media://artifact/'+companionId})
        const companionBytes=fs.readFileSync(path.join(dataDirectory,'generated-results','audio','associated-videos',companionId+'.mp4'))
        assert.equal(sha(companionBytes),config.syntheticMedia.videoSha256);assert.equal(companion.contentIdentity,'sha256:'+config.syntheticMedia.videoSha256)
        assert.equal(companion.metadata.sha256,config.syntheticMedia.videoSha256);assert.equal(companion.metadata.sizeBytes,companionBytes.length);assert.equal(companion.metadata.mimeType,'video/mp4')
        assert.equal(db.prepare('SELECT count(*) AS count FROM artifacts WHERE id=?').get(companionId).count,0,'companion is not a primary output')
        assert((await versions(cell)).every(v=>v.sourceArtifactId!==companionId));assert((await versions(beforeVideo)).every(v=>v.sourceArtifactId!==companionId))
        assert.deepEqual(run.input.references[0].source,{kind:'workbench_content',contentId:fixedVersion.mediaSource.contentId})
      }
      await nativeAdopt(cell,version.versionId);cell=await current('audio');assert(cell.value.slots.every(s=>s.role==='postproduction'&&!s.includedInVideoInput))
      assert.deepEqual(await current('video'),beforeVideo,'audio cannot overwrite fixed video cell');assert.equal(posts(),beforePosts+1)
      assert.deepEqual(readRun(generated.runId).input,run.input,'adoption cannot rewrite the original frozen input')
      if(kind==='video')assert.deepEqual(cell.draft.mediaSelections,[fixedVideo.value.slots[0].slotId],'no generated output can enter the same input cycle')
      await capture('audio-'+kind+'-adopted');await close()
      return{evidence:'Native Generate/Adopt; exact reviewed adapter body; real owner/content hash; no automatic video writeback',model:audioModels[kind].upstreamModel,runId:generated.runId,commandId:generated.commandId,sourceVideoSha256:kind==='video'?config.syntheticMedia.videoSha256:undefined}
    })

    await check('native-director-export-fixed-source-and-navigation-isolation',async()=>{
      const beforePosts=posts()
      await close();await click('.nav-list button','导演台|Director');await click('.director-catalog-header button','新建场景|New scene')
      await wait(()=>ev(()=>document.querySelector('.director-editor')?.dataset.phase==='ready'),'real Director scene')
      await fill('input[aria-label="场景名称"],input[aria-label="Scene title"]','Extended Director source')
      const save=async()=>{await click('.director-header-tools button','^保存$|^Save$');await wait(()=>ev(()=>document.querySelector('.director-editor')?.dataset.dirty==='false'),'saved Director scene');return ev(async()=>window.videoTool.getDirectorScene(document.querySelector('.director-editor').dataset.sceneId))}
      let scene=await save()
      const exportImage=async()=>{
        const oldIds=(await ev(id=>window.videoTool.listDirectorExports(id),scene.id)).map(e=>e.id)
        await click('.director-export-menu > button');await click('[role="menuitem"]','当前关键帧|Current keyframe')
        const exported=await wait(async()=>{const jobs=await ev(id=>window.videoTool.listDirectorExports(id),scene.id),job=jobs.find(j=>!oldIds.includes(j.id));if(job&&['failed','cancelled','interrupted'].includes(job.state))throw Error(JSON.stringify(job));return job?.state==='completed'?job:null},'actual Director PNG export')
        await click('.director-jobs-dialog button','^关闭$|^Close$');return exported
      }
      const first=await exportImage(),fixedHash=content(first.contentId),savedScene=await ev(id=>window.videoTool.getDirectorScene(id),scene.id)
      const beforeExports=await ev(id=>window.videoTool.listDirectorExports(id),scene.id)
      await capture('director-first-export')
      await openBook(book.book.title);await openCell(await current('image'))
      await click('.storyboard-cell-composer button','从导演台选择|Choose Director export')
      await click('.storyboard-reference-options button','Extended Director source')
      await wait(()=>ev(()=>!document.querySelector('.storyboard-reference-dialog')),'native first Director attachment')
      const selected=(await versions(await current('image'))).find(v=>v.mediaSource?.director?.exportId===first.id);assert(selected)
      const adopted=await current('image');assert(adopted.value.slots.some(s=>s.selectedVersionId===selected.versionId))
      assert.equal(selected.mediaSource.director.sceneRevision,first.sceneRevision);assert.equal(content(selected.mediaSource.contentId),fixedHash)
      await close();await click('.nav-list button','导演台|Director')
      await wait(()=>ev(id=>document.querySelector('.director-editor')?.dataset.sceneId===id,scene.id),'restored Director selected scene')
      assert.deepEqual(await ev(id=>window.videoTool.getDirectorScene(id),scene.id),savedScene)
      assert.deepEqual(await ev(id=>window.videoTool.listDirectorExports(id),scene.id),beforeExports)
      await click('.director-palette button','球体|Sphere');scene=await save();assert(scene.revision>first.sceneRevision)
      const preserved=(await versions(await current('image'))).find(v=>v.versionId===selected.versionId)
      assert.deepEqual(preserved.mediaSource,selected.mediaSource);assert.equal(content(preserved.mediaSource.contentId),fixedHash)
      const second=await exportImage();assert.notEqual(second.id,first.id);assert(second.sceneRevision>first.sceneRevision)
      await openBook(book.book.title);await openCell(await current('image'))
      await click('.storyboard-cell-composer button','从导演台选择|Choose Director export')
      await click('.storyboard-reference-options button','r'+second.sceneRevision+' ')
      await wait(()=>ev(()=>!document.querySelector('.storyboard-reference-dialog')),'explicit new Director export adoption')
      const next=(await versions(await current('image'))).find(v=>v.mediaSource?.director?.exportId===second.id);assert(next)
      assert((await current('image')).value.slots.some(s=>s.selectedVersionId===next.versionId))
      assert.equal(content(selected.mediaSource.contentId),fixedHash);assert.equal(posts(),beforePosts)
      await capture('director-explicit-new-export');await close()
      return{evidence:'Native Director create/save/export and reference picker, native navigation round trip, scene edit preserves fixed export identity/hash; new export needs explicit selection',sceneId:scene.id,originalExportId:first.id,originalRevision:first.sceneRevision,originalSha256:fixedHash,newExportId:second.id,newRevision:second.sceneRevision}
    })
    assert.equal(posts(),initialPosts+extraPostCount);await openBook(originalTitle)
  }finally{
    dialog.showOpenDialog=originalOpen
    if(collision&&fs.existsSync(collision)){assert(fs.lstatSync(collision).isDirectory()&&fs.readdirSync(collision).length===0);fs.rmdirSync(collision)}
    db.close()
  }
}
module.exports={buildFixture,runMediaCases,extraPostCount}
