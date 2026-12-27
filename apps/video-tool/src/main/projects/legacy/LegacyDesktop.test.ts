import { createWorkspaceItem } from '@hoodmagic/storage'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { getWorkflowFilePath } from '../../workflows/workflowRepositorySupport'
import { DatabaseSync } from 'node:sqlite'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Dialog } from 'electron'
import { expect, it, vi } from 'vitest'
import { createLegacyProjectFixture } from '../fixtures/legacyProjectFixture'
import { LegacyDesktop } from './LegacyDesktop'
import { stageProjectContainer, readStagedProjectJson } from '../../workbench/projects/ProjectContainerReader'
import type { LegacyMigrationRequest } from '../../../shared/creative/legacyMigration'

function movedOut(db:DatabaseSync,id:string,kind:'chat'|'canvas') {
  db.prepare("INSERT INTO creative_task VALUES(?,NULL,2,?,'2026','2026')").run('moved-'+id,
    JSON.stringify({taskKind:kind,workspaceItemId:id,phase:'committed',sortOrder:3,operationId:'move-'+id}))
}

function orphanText(db:DatabaseSync,id:string) {
  movedOut(db,id,'chat')
  db.prepare("UPDATE creative_task SET project_id='missing-source' WHERE id=?").run('moved-'+id)
  db.prepare("INSERT INTO chat_text_drafts VALUES(?,1,'only-orphan-draft',NULL,'2026',NULL)").run(id)
}

async function setup() {
  const f = await createLegacyProjectFixture()
  const root = await mkdtemp(join(dirname(f.profile), 'desktop-'))
  const host = join(root, 'host'), target = join(root, 'copy.hoodcreative')
  await mkdir(host)
  await mkdir(join(f.profile,'generation-storage'))
  const db = join(f.profile,'generation-storage','generation-runtime.sqlite')
  await copyFile(f.databasePath,db)
  const index = join(f.profile, 'data.json')
  await writeFile(index,JSON.stringify(f.data))
  const launch = vi.fn(async (_file:string)=>({launched:true}))
  const dialog = { showOpenDialog:async ()=>({ canceled:false,filePaths:[f.profile] }),
    showSaveDialog:async (options:{defaultPath?:string})=>({canceled:false,filePath:options.defaultPath ? join(root,'originals.zip') : target}) } as unknown as Dialog
  const open = () => {
    const main = new LegacyDesktop(host, join(host,'creative-home'),dialog,launch)
    return (action:LegacyMigrationRequest['action'], token?:string) => main.execute({type:'legacyMigration',action,...(token?{token}:{})})
  }
  const first = open()
  const catalog = await first('browse')
  expect(catalog.choices).toHaveLength(3)
  const token = catalog.choices!.find(c=>c.label.endsWith(f.a.projectId.slice(-8)))!.token
  expect(JSON.stringify(catalog)).not.toContain(f.profile)
  return { f, index, db, root, open, first, token, target, launch }
}

it('checks a native directory, publishes once and returns to read-only source without touching edits',async ()=>{
  const {f,index,db,open,first,token,target,launch} = await setup()
  const before = await Promise.all([readFile(index),readFile(db)])
  expect(await first('copy',token)).toEqual({error:'invalid'})
  const view = await first('inspect',token)
  expect(view.check).toMatchObject({ phase:'ready', boards:2, originals:2, issues:[] })
  expect(view.check?.bytes).toBeGreaterThan(0)
  expect(JSON.stringify(view)).not.toContain('private-b')
  expect((await first('destination',token)).check?.destination).toBe(target)
  expect((await first('copy',token)).check?.phase).toBe('published')
  expect((await first('open',token)).check?.phase).toBe('published')
  expect(launch).toHaveBeenCalledWith(target)
  const again = open()
  expect(await again('open',token)).toEqual({error:'invalid'})
  const selected = (await again('browse')).choices!.find(c=>c.label.endsWith(f.a.projectId.slice(-8)))!.token
  expect((await again('inspect',selected)).check?.phase).toBe('published')
  await writeFile(target,'edited-after-open')
  expect((await again('open',selected)).error).toBe('copy-unavailable')
  expect(launch).toHaveBeenCalledTimes(1)
  expect((await again('inspect',selected)).check).toMatchObject({phase:'published',unavailableCopy:true,issues:['copy-unavailable']})
  expect((await again('rollback',selected)).check?.phase).toBe('original')
  expect((await again('copy',selected)).error).toBe('invalid')
  expect(await readFile(target,'utf8')).toBe('edited-after-open')
  expect(await Promise.all([readFile(index),readFile(db)])).toEqual(before)
  if(process.env.HOODMAGIC_MIGRATION_SAMPLE==='1') {
    await seedTools(f,db)
    const partial=new DatabaseSync(db)
    try {
      partial.prepare("INSERT INTO chat_text_drafts VALUES(?,1,'recover-b-draft',NULL,'2026',NULL)").run(f.b.chat)
      partial.prepare("INSERT INTO creative_document VALUES('legacy-partial',?,1,?,'2026','2026')").run(f.b.projectId,
        JSON.stringify({documentKind:'custom_plugin',source:'excluded-plugin-source'}))
    } finally {partial.close()}
    const { data, item } = createWorkspaceItem(f.data, {kind:'canvas',title:'独立画板测试'})
    if (item.kind !== 'canvas') throw Error('Missing test board')
    const moved=new DatabaseSync(db)
    const orphan=createWorkspaceItem(data,{kind:'chat',title:'待确认旧资料'})
    try {
      movedOut(moved,f.independentChat,'chat')
      movedOut(moved,item.id,'canvas')
      orphanText(moved,orphan.item.id)
    } finally { moved.close() }
    await new WorkflowRepository({dataDirectory:f.profile}).getPrimaryWorkflow(item.workflowOwnerId, createCanvasPrimaryWorkflow)
    await writeFile(index,JSON.stringify(orphan.data))
    console.log('DESKTOP_SAMPLE='+JSON.stringify({ profile:f.profile,suffix:f.a.projectId.slice(-8) }))
  }
},30000)

it('recovers a moved-out conversation and refuses a stale choice after reassignment',async()=>{
  const {first,f,db,target}=await setup()
  const moved=new DatabaseSync(db)
  try {
    movedOut(moved,f.independentChat,'chat')
    moved.prepare("INSERT INTO chat_text_drafts VALUES(?,1,'moved-draft',NULL,'2026',NULL)").run(f.independentChat)
  } finally { moved.close() }
  const list=await first('browse')
  expect(list.retained).toEqual([])
  const key=list.choices!.find(c=>c.kind==='history')!.token
  expect((await first('inspect',key)).check).toMatchObject({phase:'ready',preview:['moved-draft'],pending:1})
  expect((await first('destination',key)).check?.destination).toBe(target)
  const modified=new DatabaseSync(db)
  try { modified.prepare('UPDATE creative_task SET project_id=? WHERE id=?').run(f.b.projectId,'moved-'+f.independentChat) }
  finally { modified.close() }
  expect((await first('copy',key)).error).toBeTruthy()
  expect((await first('inspect',key)).check).toMatchObject({phase:'blocked',preview:[],issues:['owner']})
  await expect(readFile(target)).rejects.toMatchObject({code:'ENOENT'})
})

it.each([{sessionId:'foreign-session'},{phase:'prepared'},{taskKind:'canvas'},{phase:'deleted'}])(
  'never treats a broken or deleted task as moved-out work %o',async patch=>{
    const {first,f,db}=await setup()
    const moved=new DatabaseSync(db)
    try {
      movedOut(moved,f.independentChat,'chat')
      moved.prepare('UPDATE creative_task SET value_json=json_patch(value_json,?) WHERE id=?').run(JSON.stringify(patch),'moved-'+f.independentChat)
    } finally { moved.close() }
    expect((await first('browse')).choices?.some(c=>c.kind==='history')).toBe(false)
  })

it('allows only a separate offline transcript for a missing project, tied to this window and a fixed revision',async()=>{
  const {first,open,f,db,root,token}=await setup()
  const orphan=new DatabaseSync(db)
  try {orphanText(orphan,f.independentChat)} finally {orphan.close()}
  const before=await readFile(db)
  const list=await first('browse')
  expect(list.disputed).toMatchObject([{issue:'missing-project',hasDraft:true,messages:0}])
  expect(JSON.stringify(list)).not.toContain('only-orphan-draft')
  const key=list.disputed![0]!.token
  expect((await first('inspect',key)).error).toBe('invalid')
  expect((await first('extractDisputedText',token)).error).toBe('invalid')
  expect((await first('extractTool',key)).error).toBe('invalid')
  expect((await open()('extractDisputedText',key)).error).toBe('invalid')
  expect(await first('extractDisputedText',key)).toEqual({extractedDisputedText:key})
  const staged=await stageProjectContainer(join(root,'originals.zip'),join(root,'read'))
  try {
    const manifest=await readStagedProjectJson(staged,'manifest.json')
    expect(manifest).toMatchObject({partial:true,draft:'only-orphan-draft',scope:'text-only',issues:['missing-project']})
    expect(JSON.stringify(manifest)).not.toMatch(/private-a|private-b|old-video|missing-source|offline-model/)
  } finally {await staged.dispose()}
  expect(await readFile(db)).toEqual(before)
  expect((await first('extractDisputedText',key)).error).toBeTruthy()
  const edit=new DatabaseSync(db)
  try {edit.prepare("UPDATE chat_text_drafts SET text='updated' WHERE workspace_item_id=?").run(f.independentChat)}
  finally {edit.close()}
  expect((await first('extractDisputedText',key)).error).toBe('changed')
  const clear=new DatabaseSync(db)
  try {clear.prepare("UPDATE chat_text_drafts SET deleted_at='2026' WHERE workspace_item_id=?").run(f.independentChat)}
  finally {clear.close()}
  expect((await first('browse')).disputed).toEqual([])
  expect((await first('extractDisputedText',key)).error).toBe('invalid')
})

it('blocks both project copies on a duplicate claim and offers a single unassigned transcript',async()=>{
  const {first,f,db}=await setup()
  const orphan=new DatabaseSync(db)
  try {
    orphan.exec('DROP INDEX creative_task_owner_unique')
    movedOut(orphan,f.a.chat,'chat')
    orphan.prepare('UPDATE creative_task SET project_id=? WHERE id=?').run(f.b.projectId,'moved-'+f.a.chat)
  } finally {orphan.close()}
  const list=await first('browse')
  expect(list.disputed).toMatchObject([{issue:'conflicting-chat-owner',hasDraft:true,messages:1}])
  expect(JSON.stringify(list)).not.toContain('private-a')
  for (const p of list.choices!.filter(c=>c.kind==='project')) {
    const view=await first('inspect',p.token)
    expect(view.check).toMatchObject({phase:'blocked',issues:['owner']})
    expect(JSON.stringify(view)).not.toContain('private-a')
    expect((await first('destination',p.token)).error).toBe('invalid')
  }
  const key=list.disputed![0]!.token
  expect(await first('extractDisputedText',key)).toEqual({extractedDisputedText:key})
})

it('can publish a book-free project when a sibling workflow is unavailable',async()=>{
  const {f,first,index,target}=await setup()
  const list=(await first('browse')).choices!
  const other=list.find(c=>c.label.endsWith(f.b.projectId.slice(-8)))!
  const broken=list.find(c=>c.label.endsWith(f.a.projectId.slice(-8)))!
  const path=getWorkflowFilePath(join(f.profile,'workflows'),f.a.main.graph.id)
  await writeFile(path,'corrupt sibling')
  expect((await first('inspect',other.token)).check).toMatchObject({phase:'ready',boards:1,issues:[]})
  expect((await first('destination',other.token)).check?.destination).toBe(target)
  expect((await first('copy',other.token)).check?.phase).toBe('published')
  expect(await readFile(path,'utf8')).toBe('corrupt sibling')
  expect((await first('inspect',broken.token)).check?.phase).toBe('blocked')
  if(process.env.HOODMAGIC_MIGRATION_SAMPLE==='1'){
    const items=f.data.workspaceItems.map(item=>item.id===f.a.main.id?{...item,workflowOwnerId:'unavailable-fixture-workflow'}:item)
    await writeFile(index,JSON.stringify({...f.data,workspaceItems:items}))
    console.log('SCOPED_SAMPLE='+JSON.stringify({profile:f.profile,suffix:f.b.projectId.slice(-8)}))
  }
})

it('rescues only verified text when the selected graph is unreadable and invalidates stale reviews',async()=>{
  const {first,f,db,root,token}=await setup()
  await writeFile(getWorkflowFilePath(join(f.profile,'workflows'),f.a.main.graph.id),'broken graph')
  expect((await first('inspect',token)).check).toMatchObject({phase:'blocked',canExtract:true,textOnly:true,partialDocuments:1})
  expect((await first('destination',token)).error).toBe('invalid')
  expect((await first('copy',token)).error).toBe('invalid')
  const edit=new DatabaseSync(db)
  try {edit.prepare("UPDATE chat_text_drafts SET text='reviewed-draft' WHERE workspace_item_id=?").run(f.a.chat)}
  finally {edit.close()}
  expect((await first('extract',token)).error).toBe('changed')
  await expect(readFile(join(root,'originals.zip'))).rejects.toMatchObject({code:'ENOENT'})
  await first('inspect',token)
  expect((await first('extract',token)).check).toMatchObject({archiveDocuments:1,extracted:0,phase:'blocked'})
  const staged=await stageProjectContainer(join(root,'originals.zip'),join(root,'read'))
  try {
    const manifest=await readStagedProjectJson(staged,'manifest.json')
    expect(manifest).toMatchObject({partial:true,scope:'text-only',files:[],documents:[{text:expect.stringContaining('reviewed-draft')}]})
    expect(JSON.stringify(manifest)).not.toMatch(/private-b|broken graph|offline-model/)
  } finally {await staged.dispose()}
})

it('does not infer exclusive book access when another board cannot be read',async()=>{
  const {f,first,token}=await setup()
  await writeFile(getWorkflowFilePath(join(f.profile,'workflows'),f.b.main.graph.id),'corrupt sibling')
  expect((await first('inspect',token)).check?.phase).toBe('blocked')
  expect((await first('destination',token)).error).toBe('invalid')
})

it('rejects a changed index and a new file in the chosen location',async ()=>{
  const {first,token,index,f,target} = await setup()
  expect((await first('inspect',token)).check?.phase).toBe('ready')
  await first('destination',token)
  f.data.imageTasks[0]!.request.prompt = 'changed'
  await writeFile(index,JSON.stringify(f.data))
  expect((await first('copy',token)).error).toBeTruthy()
  await writeFile(target,'protected',{flag:'wx'})
  expect((await first('destination',token)).error).toBe('changed')
  expect(await readFile(target,'utf8')).toBe('protected')
})

it('exports only verified originals and readable text for nonportable work and refuses overwrites',async()=>{
  const {first,f,token,db,root,target} = await setup()
  const store = new DatabaseSync(db)
  try {
    store.prepare("INSERT INTO creative_document VALUES('cannot-copy',?,1,?,'2026','2026')").run(f.a.projectId,JSON.stringify({documentKind:'custom_plugin',source:'private_source'}))
  } finally {store.close()}
  const review = await first('inspect',token)
  expect(review.check).toMatchObject({phase:'blocked',annotations:['document × 1'],originals:2,canExtract:true})
  expect(JSON.stringify(review)).not.toContain('private_source')
  expect((await first('copy',token)).error).toBeTruthy()
  await expect(readFile(target)).rejects.toMatchObject({code:'ENOENT'})
  expect((await first('extract',token)).check).toMatchObject({phase:'blocked',extracted:2,archiveDocuments:1})
  const bytes = await readFile(join(root,'originals.zip'))
  const staged=await stageProjectContainer(join(root,'originals.zip'),join(root,'read'))
  try {
    const manifest=await readStagedProjectJson(staged,'manifest.json')
    expect(manifest).toMatchObject({partial:true,issues:['unresolved-project-document'],documents:[
      {text:expect.stringMatching(/private-a-message[\s\S]+private-a-draft/)}]})
    expect(JSON.stringify(manifest)).not.toMatch(/private-b|private_source|offline-model/)
  } finally {await staged.dispose()}
  for(const file of f.data.imageArtifacts)expect(bytes.includes(await readFile(file.filePath))).toBe(true)
  expect((await first('extract',token)).error).toBeTruthy()
  expect(await readFile(join(root,'originals.zip'))).toEqual(bytes)
})

it('never revives deleted conversation text during a partial rescue',async()=>{
  const {first,f,token,db,root}=await setup()
  const store = new DatabaseSync(db)
  try {
    store.prepare("UPDATE chat_text_drafts SET deleted_at='2026' WHERE workspace_item_id=?").run(f.a.chat)
    store.prepare("INSERT INTO creative_document VALUES('broken',?,1,?,'2026','2026')").run(f.a.projectId,JSON.stringify({documentKind:'custom_plugin'}))
  } finally {store.close()}
  const review=await first('inspect',token)
  expect(review.check).toMatchObject({phase:'blocked',preview:[],canExtract:true})
  expect((await first('extract',token)).check?.extracted).toBe(2)
  expect((await readFile(join(root,'originals.zip'))).toString()).not.toMatch(/private-a-message|private-a-draft/)
})

it('validates imported media roots and preserves the document text without restoring write authority',async()=>{
  const {first,f,token,db} = await setup()
  const file = f.data.imageArtifacts[0]!, hash=file.contentHash, id=hash+'.png'
  await mkdir(join(f.profile,'workbench','blobs'),{recursive:true})
  await copyFile(file.filePath,join(f.profile,'workbench','blobs',id))
  const store = new DatabaseSync(db)
  try {
    store.prepare("INSERT INTO workbench_managed_content VALUES(?,?,'image/png','image',?,?,'pic.png',?)").run(id,hash,'blobs/'+id,file.sizeBytes,file.createdAt)
    store.prepare("INSERT INTO workbench_content_roots VALUES('project',?,'out',?)").run(f.a.projectId,id)
    const insert=store.prepare("INSERT INTO creative_document VALUES(?,?,1,?,'2026','2026')")
    insert.run('history',f.a.projectId,JSON.stringify({documentKind:'imported_chat_history',workspaceItemId:f.a.chat,entries:[{
      id:'hist',workspaceItemId:f.a.chat,state:'succeeded',prompt:'historical-prompt',outputs:[{id:'out',mediaKind:'image',availability:'available',contentId:id}]}]}))
    insert.run('body',f.a.projectId,JSON.stringify({documentKind:'note',text:'old body',title:'prior text'}))
  } finally {store.close()}
  expect((await first('inspect',token)).check).toMatchObject({phase:'ready',histories:3,originals:3})
  const dest = (await first('destination',token)).check!.destination!
  expect((await first('copy',token)).check?.phase).toBe('published')
  const bytes = await readFile(dest)
  expect(bytes.includes('historical-prompt')).toBe(true)
  expect(bytes.includes('old body')).toBe(true)
  const changed = new DatabaseSync(db)
  try {changed.exec("DELETE FROM workbench_content_roots WHERE reference_id='out'")} finally {changed.close()}
  expect((await first('inspect',token)).check).toMatchObject({phase:'blocked',issues:['unresolved-archived-media']})
})

async function seedTools(f: {profile:string},db:string) {
  const dir=join(f.profile,'edit-projects')
  await mkdir(dir)
  const data={version:1,projects:[{id:'test-edit',name:'old edit',revision:4,sequence:{tracks:[
    {kind:'subtitle',clips:[],cues:[{text:'selected-editing',startMs:50,endMs:1800}]},
    {kind:'audio',clips:[{startMs:0,inMs:200,outMs:1200,gain:0.5,source:{filePath:f.profile}}]}]},location:f.profile}]}
  await writeFile(join(dir,'projects.json'),JSON.stringify(data))
  const dbw=new DatabaseSync(db)
  try {
    dbw.prepare('UPDATE storyboard_books SET global_context=?').run('selected-storyboard')
    dbw.prepare("INSERT INTO animation_documents VALUES('a',1,?,'2026','2026',NULL)").run(JSON.stringify({
      title:'old animation',frameCount:60,width:120,height:90,fps:30,source:'excluded-program',
      layers:[{kind:'text',text:'selected-animation',name:'title',startFrame:0,endFrame:59},
        {kind:'code',text:'excluded-program',name:'effect',startFrame:0,endFrame:59}],audio:[]}))
    dbw.prepare("INSERT INTO director_scenes VALUES('d',1,'old director','',?,NULL,0,1,1,2,'2026','2026',NULL)").run(JSON.stringify({
      title:'old director',timeline:{fps:30,frameCount:60},objects:[],cameras:[{id:'c',name:'main',keyframes:[{frame:0}]}],
      shots:[{cameraId:'c',firstFrame:0,lastFrame:59,name:'selected-director'}]}))
  } finally {dbw.close()}
}

it.each(['storyboard','editing','director','animation'] as const)('exports only the selected %s summary with a one-window grant',async kind=>{
  const {f,first,db,root,open}=await setup()
  await seedTools(f,db)
  const catalog=await first('browse')
  const key=catalog.sourceTools?.find(g=>g.kind===kind)?.records[0]?.token
  expect(key).toBeTruthy()
  expect(await open()('extractTool',key)).toEqual({error:'invalid'})
  expect(await first('extractTool',key)).toEqual({extractedTool:key})
  const zip=join(root,'originals.zip')
  const contents=await stageProjectContainer(zip,join(root,'verify'))
  try {
    const record=await readStagedProjectJson(contents,'read-only.json')
    expect(record).toMatchObject({kind,partial:true,editable:false})
    const json=JSON.stringify(record)
    expect(json.match(/selected-[a-z]+/g)).toEqual(['selected-'+kind])
    expect(json).not.toMatch(/excluded-program|private-a|private-b|filePath|location/)
    if(kind==='editing')expect(json).toContain('"gain":0.5')
  } finally {await contents.dispose()}
  const before=await readFile(zip)
  expect((await first('extractTool',key)).error).toBeTruthy()
  expect(await readFile(zip)).toEqual(before)
  await first('browse')
  expect((await first('extractTool',key)).error).toBe('invalid')
})

it('refuses changed source versions and cannot use a project token to export a tool',async()=>{
  const {first,db,root}=await setup()
  const catalog=await first('browse')
  const key=catalog.sourceTools?.find(g=>g.kind==='storyboard')?.records[0]?.token
  expect(key).toBeTruthy()
  expect(await first('extractTool',catalog.choices![0]!.token)).toEqual({error:'invalid'})
  const store=new DatabaseSync(db)
  try {store.exec('UPDATE storyboard_books SET revision=revision+1')} finally {store.close()}
  expect(await first('extractTool',key)).toEqual({error:'changed'})
  await expect(readFile(join(root,'originals.zip'))).rejects.toMatchObject({code:'ENOENT'})
})

it('reports source-only projects without exposing their execution parameters or media paths',async()=>{
  const {f,first}=await setup()
  const dir=join(f.profile,'edit-projects')
  await mkdir(dir)
  const file=join(dir,'projects.json')
  const data={version:1,projects:[{name:'独立旧剪辑',revision:4,sequence:{tracks:[{name:'do-not-propagate'}]},location:f.profile}]}
  await writeFile(file,JSON.stringify(data))
  const report=await first('browse')
  expect(report.sourceTools).toContainEqual({ kind:'editing', count:1, records:[{title:'独立旧剪辑',revision:4,units:1}] })
  expect(report.sourceTools?.some(group=>group.kind==='storyboard' && group.count>0 && !group.unreadable)).toBe(true)
  expect(JSON.stringify(report)).not.toContain('do-not-propagate')
  expect(JSON.stringify(report)).not.toContain(f.profile)
  expect(await readFile(file,'utf8')).toBe(JSON.stringify(data))
  await writeFile(file,'{')
  expect((await first('browse')).sourceTools).toContainEqual({kind:'editing',count:0,records:[],unreadable:true})
})
