import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEditingAgent } from '../creative/tools/NativeEditingAgent'
import { CreativeProjectService } from '../creative/CreativeProjectService'
import { createProductionCreativeDeliveryVerifier } from '../creative/tools/createProductionCreativeDeliveryVerifier'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { inspectEdits } from '../projects/files/ProjectFileEditsValidation'
import { VideoToolDataStore } from '../videoToolDataStore'
import { bundledVideoTranscoder } from '../videos/videoPreviewProxy'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { EditProjectAssets } from './EditProjectAssets'
import { EditProjectMedia } from './EditProjectMedia'
import { EditProjectService } from './EditProjectService'
import { readDeliveries } from './EditDeliveries'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })

async function fixture() {
  const tmp = resolve('../../tmp')
  await mkdir(tmp, {recursive:true})
  const directory = await mkdtemp(join(tmp,'edit-agent-'))
  const store = new SqliteGenerationRepository(join(directory,'generation.sqlite'))
  cleanup.push(() => store.close())
  const data = new VideoToolDataStore(join(directory,'data.json'))
  await data.transact(x => x)
  const forbidden = vi.fn(async ():Promise<never> => { throw new Error('No canvas, external services or dialogs') })
  const library = new WorkbenchLibraryService({ dataDirectory: directory, store, readData: () => data.readStrict(),
    transactData: update => data.transact(update), getTextItem: async () => undefined, listCloudConnections: async () => [],
    listControlledArtifacts: async () => [], cloud: { uploadFile: forbidden, headObject: forbidden }, fetchImpl: forbidden,
    dialog: { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden } })
  cleanup.push(() => library.dispose())
  await library.initialize()
  const assets = new EditProjectAssets({ directory, library:async () => library, chooseFiles:forbidden })
  const graph = { adoptEditProject: forbidden, getWorkflow: forbidden }
  const open = () => new EditProjectService(directory, graph, undefined, undefined, assets)
  const projects = open()
  const media = new EditProjectMedia(projects,join(directory,'edit-projects','render'), async (_,source) => assets.resolveOriginal(source),forbidden)
  const d = { directory, store, library, assets, media, projects }
  const creative = new CreativeProjectService(store,data)
  const actor = await creative.createProject({title:'Local motion',operationId:'make-creative',creationMode:'mixed'}) as {projectId:string; sessionId:string}
  const agent = createEditingAgent(d)
  const run = (tool:string,args:Record<string,unknown>,operationId = tool, manualApproved = false, sessionId = actor.sessionId) =>
    agent.execute(tool,args,{projectId:actor.projectId,sessionId,operationId},new AbortController().signal,{manualApproved})
  async function generate(name:string, source:string, ...opts:string[]) {
    const path = join(directory,name)
    execFileSync(bundledVideoTranscoder(), ['-nostdin','-v','error','-f','lavfi','-i',source,...opts,path], { windowsHide:true })
    const {content} = await library.managed.importFile(path)
    await store.workbench({ type:'syncSources',input:{ sources:[{ creativeOutput:true,
      source:{kind:'managed_file',fileId:content.id},contentKind:content.contentKind,title:name,createdAt:content.createdAt,
      metadata:{availability:'available',mimeType:content.mimeType,sizeBytes:content.sizeBytes},placements:[{scope:{kind:'local'},folderId:null}],
    }] } })
    return content.id
  }
  const video = await generate('red.mp4','color=red:s=128x72:r=24:d=1','-c:v','libx264')
  const created = await run('editing_create',{name:'Five shots'})
  const editProjectId = created.artifacts[0]!.id
  const target = { editProjectId, expectedRevision:0 }
  return { d, run, target, editProjectId, video, generate, open, forbidden, actor, creative }
}

describe.skipIf(process.platform !== 'win32')('editing agent with local managed originals and no Canvas', () => {
  it('assembles a title + five shots + two audio tracks + subtitles, verifies decoded previews, gates and recovers final publication',async () => {
    const {d,run,target,editProjectId,video,generate,open,forbidden,actor,creative} = await fixture()
    const image = await generate('title.png','color=white:s=128x72','-frames:v','1')
    const music = await generate('music.wav','sine=frequency=440:duration=3')
    const sound = await generate('effect.wav','sine=frequency=880:duration=0.5')
    const clips = [{ contentId:image, startMs:0, outMs:500 },
      ...Array.from({length:5},(_,index) => ({contentId:video, startMs:(index+1)*500, outMs:500})),
      { contentId:music, startMs:0, gain:0.6, fadeOutMs:250 }, {contentId:sound, startMs:1000, track:1}]
    const args = { ...target, width:128,height:72,fps:24,clips,subtitles:[{text:'HoodMagic',startMs:100,endMs:800}] }
    const assembled = await run('editing_assemble',args)
    const revision = assembled.artifacts[0]!.revision!
    const project = await open().get(editProjectId)
    expect(project.revision).toBe(revision)
    expect(project.sequence.tracks.map(t => t.clips.length)).toEqual([6,1,1,0])
    expect(project.assets).toHaveLength(4)
    expect(project.sequence.tracks[1]!.clips[0]).toMatchObject({gain:0.6,fadeOutMs:250})
    expect((await run('editing_assemble',args)).result).toMatchObject({duplicate:true})
    await expect(run('editing_assemble',{...args,fps:30})).rejects.toThrow('identity_conflict')
    const folder = join(d.directory,'edit-projects')
    const read = async (name:string) => JSON.parse(await readFile(join(folder,name),'utf8'))
    const archive = inspectEdits((await read('projects.json')).projects,[await read('legacy-backups/'+editProjectId+'-r0.json')],new Map())
    expect(archive.originals).toHaveLength(4)
    const render = vi.spyOn(d.media,'renderManaged')
    const current = {editProjectId,expectedRevision:revision}
    const preview = await run('editing_preview',current)
    expect(preview.artifacts[1]?.kind).toBe('library_entry')
    expect(preview.result).toMatchObject({phase:'preview',state:'published',
      report:{decoded:true,frameCount:72,width:64,height:36,hasAudio:true,contentReview:'human_required'}})
    const {previewId} = preview.result as {previewId:string}
    const final = {...current,previewId}
    await expect(run('editing_render',final)).rejects.toThrow('manual_approval_required')
    await expect(run('editing_render',{...final,manualApproved:true})).rejects.toThrow()
    await expect(run('editing_render',final,'other',true,'other-session')).rejects.toThrow('preview_stale')
    expect(render).toHaveBeenCalledTimes(1)
    expect(await readDeliveries(d.directory)).toEqual([])
    const relay = d.store.workbench.bind(d.store)
    const fault = vi.spyOn(d.store,'workbench').mockImplementation((async request => {
      if (request.type === 'syncSources') throw new Error('simulated publication failure')
      return relay(request)
    }) as typeof d.store.workbench)
    await expect(run('editing_render',final,'review',true)).rejects.toThrow('simulated publication failure')
    fault.mockRestore()
    expect(render).toHaveBeenCalledTimes(2)
    const status = await run('editing_status',{editProjectId,previewId})
    expect(status.result).toMatchObject({phase:'final',state:'retained'})
    const reopened = createEditingAgent({...d,projects:open()})
    const scope = {...actor,operationId:'resume'}
    const completed = await reopened.execute('editing_render',final,scope,
      new AbortController().signal,{manualApproved:true})
    expect(completed.result).toMatchObject({state:'published',phase:'final',report:{decoded:true,contentReview:'human_approved_preview',width:128,height:72}})
    expect(await readDeliveries(d.directory)).toEqual([{editProjectId,revision,contentId:(completed.result as {contentId:string}).contentId}])
    const tool = 'editing_render', receipt = {...scope,tool,...completed,phase:'completed'}
    await creative.commit('record-render',scope,[...completed.artifacts.map(ref=>({kind:'link' as const,id:'link-'+ref.id,
      projectId:actor.projectId,expectedRevision:0,value:{objectKind:ref.kind,objectId:ref.id,parentId:ref.parentId,relation:'owned',access:'write'}})),
      {kind:'operation',id:scope.operationId,projectId:actor.projectId,expectedRevision:0,value:{scope,receipt,tool,phase:'completed'}}],null)
    const verifier = createProductionCreativeDeliveryVerifier({projects:creative,editProjects:open(),core:{getWorkbenchLibraryService:()=>d.library,
      getVideoToolDataDir:()=>d.directory} as never,workflows:{} as never,chatText:{} as never,animation:{} as never})
    const verify = () => verifier.aggregate(actor,[{...receipt,state:'completed',targetRefs:receipt.artifacts}])
    expect(await verify()).toMatchObject({verified:true,delivery:'ready'})
    expect(render).toHaveBeenCalledTimes(2)
    await d.projects.apply({...current,operationId:'manual',type:'timeline',edit:{kind:'cue',trackId:project.sequence.tracks[3]!.id,
      cueId:'added-caption',cue:{startMs:900,endMs:1500,text:'Changed'}}})
    await expect(run('editing_render',{...final,expectedRevision:revision+1},'retry',true)).rejects.toThrow('preview_stale')
    expect(await verify()).toMatchObject({verified:false,delivery:'blocked'})
    expect(render).toHaveBeenCalledTimes(2)
    expect(forbidden).not.toHaveBeenCalled()
  },60000)

  it('rejects missing or overlapping sources atomically, respects locks and stale revisions, supports splits and one-step batch undo',async () => {
    const { d,run,target,editProjectId,video,open } = await fixture()
    const clip = {contentId:video,startMs:0}
    await expect(run('editing_assemble',{...target,clips:[{...clip,contentId:'a'.repeat(64)+'.mp4'}]})).rejects.toThrow('current managed')
    await expect(run('editing_assemble',{...target,clips:[clip,clip]})).rejects.toThrow()
    expect((await open().get(editProjectId)).revision).toBe(0)
    await run('editing_assemble',{...target,clips:[clip]})
    const project = await open().get(editProjectId),track = project.sequence.tracks[0]!
    const saved = {editProjectId,expectedRevision:project.revision}
    const undo = await d.projects.apply({...saved,type:'undo',operationId:'undo'})
    expect(undo.project.sequence.tracks[0]!.clips).toHaveLength(0)
    const redo = await d.projects.apply({editProjectId,expectedRevision:undo.project.revision,type:'redo',operationId:'redo'})
    const adjust = {...saved,clipId:track.clips[0]!.id,splitAtMs:500}
    await expect(run('editing_adjust',adjust)).rejects.toThrow('revision_conflict')
    await run('editing_adjust',{...adjust,expectedRevision:redo.project.revision},'split')
    const updated = await d.projects.get(editProjectId)
    expect(updated.sequence.tracks[0]!.clips).toHaveLength(2)
    const lock = await d.projects.apply({editProjectId,expectedRevision:updated.revision,operationId:'lock',type:'timeline',
      edit:{kind:'track',trackId:track.id,locked:true}})
    await expect(run('editing_assemble',{editProjectId,expectedRevision:lock.project.revision,clips:[{...clip,startMs:1000}]},'locked')).rejects.toThrow('track_not_writable')
    expect((await open().get(editProjectId)).revision).toBe(lock.project.revision)
  },30000)
})
