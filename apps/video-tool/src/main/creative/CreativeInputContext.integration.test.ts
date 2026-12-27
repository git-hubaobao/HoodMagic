import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { createCanvasPrimaryWorkflow, createPrimaryWorkflow, type CanvasGenerationArtifact, type WorkflowNode } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import type { AnimationApi, AnimationDocument } from '../../shared/animation/contracts'
import { createAnimationContent } from '../../shared/animation/model'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { createWorkbenchContentHandler } from '../workbench/library/WorkbenchContentProtocol'
import { bundledVideoTranscoder } from '../videos/videoPreviewProxy'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { CreativeProjectService } from './CreativeProjectService'
import { createCreativeInputContext } from './CreativeInputContext'
import { createCreativeInputFileImporter } from './CreativeInputImport'
import { CreativeHarnessService } from './CreativeHarnessService'
import type { AgentModelBinding, CreativeHarnessRuntimeOptions } from './runtime/contracts'
import type { CreativeBusinessPorts } from './tools/CreativeBusinessTools'
import type { CanvasTemplateVersionSummary, WorkbenchTemplateSummary } from '../../shared/workbench/templates'
import { CreativeExtensions } from './CreativeExtensions'
import type { CreativeInputReference, CreativeInputReferencePreview } from '../../shared/creative/contracts'

const cleanup:(()=>Promise<void>)[]=[]
afterEach(async()=>{for(const close of cleanup.splice(0).reverse())await close()})
async function fixture(selectedCanvasImage?: Parameters<typeof createCreativeInputContext>[0]['selectedCanvasImage'], templates?: Parameters<typeof createCreativeInputContext>[0]['templates']){
  const parent=resolve('../../tmp/creative-assistant-ux-2026-11-09/input-context');await mkdir(parent,{recursive:true});const profile=await mkdtemp(join(parent,'case-'))
  const store=new SqliteGenerationRepository(join(profile,'generation.sqlite'));cleanup.push(()=>store.close())
  const data=new VideoToolDataStore(join(profile,'data.json'));await data.read()
  const projects=new CreativeProjectService(store,data),created=await projects.createProject({operationId:'project',title:'Inputs',creationMode:'mixed'}) as {projectId:string;sessionId:string}
  let selected:string[]=[], pickerCalls=0
  const network=vi.fn(async()=>{throw new Error('No network or dialogs are permitted by this fixture.')})
  const library=new WorkbenchLibraryService({dataDirectory:profile,store,readData:()=>data.read(),transactData:update=>data.transact(update),listCloudConnections:async()=>[],listControlledArtifacts:async()=>[],getTextItem:async()=>undefined,cloud:{uploadFile:network,headObject:network},dialog:{showOpenDialog:async()=>{pickerCalls++;return {canceled:false,filePaths:selected}},showSaveDialog:network,showMessageBox:network},fetchImpl:network});cleanup.push(()=>library.dispose())
  const workflows=new WorkflowRepository({dataDirectory:profile}),chatText=new ChatTextService({store,chatExists:async id=>(await data.read()).workspaceItems.some(item=>item.id===id&&item.kind==='chat')})
  const context=createCreativeInputContext({projects,library,workflows,chatText,animation:{} as AnimationApi,storyboard:network,director:network,...(selectedCanvasImage?{selectedCanvasImage}:{}),...(templates?{templates}:{})})
  const importFile=async(name:string,bytes:string|Buffer)=>{const file=join(profile,name);await writeFile(file,bytes);selected=[file];const batch=await library.importNative({operationId:`import-${name}`,target:{scope:{kind:'local'},folderId:null},source:{kind:'native_picker'}});if(!batch)throw new Error('No batch');await vi.waitFor(async()=>expect((await library.batches.get(batch.id)).state).toBe('completed'),{timeout:10000,interval:10});return (await library.batches.get(batch.id)).items[0]!.entryId!}
  return {profile,store,projects,projectId:created.projectId,sessionId:created.sessionId,library,workflows,chatText,context,network,importFile,select:(files:string[])=>{selected=files},pickerCalls:()=>pickerCalls}
}
function previewService(f:Awaited<ReturnType<typeof fixture>>){
  const service=new CreativeHarnessService({projects:f.projects,directory:join(f.profile,'creative-preview'),ports:{},animation:{} as AnimationApi,extensions:new CreativeExtensions({projects:f.projects,root:join(f.profile,'preview-extensions'),credentials:{get:f.network,set:f.network,delete:f.network},fetchImpl:f.network}),inputReferences:f.context.list,previewInputReference:f.context.preview,runtimeCheck:f.network,runtimeExecutable:f.network,resolveModel:f.network})
  cleanup.push(()=>service.close())
  const preview=async(reference:CreativeInputReference,sessionId=f.sessionId,projectId=f.projectId)=>(await service.request({type:'inputReferencePreview',projectId,sessionId,reference})).result as CreativeInputReferencePreview
  return {service,preview}
}

describe('assistant controlled native input context',()=>{
  it('binds same-title works on distinct canvases to the chosen project, workflow and permanent node', async () => {
    const f = await fixture()
    const context = createCreativeInputContext({
      ...f, animation:{} as AnimationApi, storyboard:f.network, director:f.network,
      photoEditor:{assertProject:()=>{},get:async(id:string)=>({id,title:'Portrait',revision:1})} as never,
    })
    const createBoard = async (name:string) => {
      const {workspaceItemId} = await f.projects.createTask({operationId:'board-'+name,projectId:f.projectId,kind:'canvas',title:'Board '+name}) as {workspaceItemId:string}
      const graph = await f.workflows.getPrimaryWorkflow(await f.projects.canvasWorkflowOwnerId(workspaceItemId), createCanvasPrimaryWorkflow)
      if(name!=='empty')await f.workflows.applyCanvasCommand({workflowId:graph.id,commandId:(name==='A'?'toolbox-source-':'seed-')+name,expectedGraphRevision:graph.revision,
        operations:[{type:'add_nodes',nodes:[{id:'source',type:'photocraft_source',position:{x:0,y:0},data:{documentId:'photo-'+name,sourceRevision:1,label:'Portrait'}}]}]})
      return {workspaceItemId,workflowId:graph.id,nodeId:(await f.workflows.getWorkflow(graph.id)).nodes[0]?.id}
    }
    const a=await createBoard('A'), b=await createBoard('B'), empty=await createBoard('empty')
    const legacy=await context.list(f.projectId)
    expect(legacy.some(ref=>ref.id==='photo-B')).toBe(false)
    expect(legacy.find(ref=>ref.id==='photo-A')).toMatchObject({label:'Portrait · Board A'})
    await f.projects.commit('file-fixture',{},[{kind:'settings',id:'project-file-root-v2',expectedRevision:0,value:{projectId:f.projectId}}],{})
    const {service,preview}=previewService({...f,context})
    const refs=(await service.request({type:'inputReferences',projectId:f.projectId})).result as CreativeInputReference[]
    expect(refs.find(r=>r.id===empty.workspaceItemId)).toMatchObject({objectKind:'task',contentKind:'canvas'})
    expect(refs.find(r=>r.id==='photo-A')).toMatchObject({label:'Portrait · Board A'})
    const photo=refs.find(r=>r.id==='photo-B')!,board=refs.find(r=>r.id===b.workspaceItemId)!
    expect(photo).toMatchObject({label:'Portrait · Board B',objectKind:'photocraft',revision:1})
    expect(await preview(photo)).toMatchObject({target:{id:'photo-B',kind:'photocraft'}})
    const prompt=await context.prepare(f.projectId,[board,photo])
    for(const id of [b.workspaceItemId,b.workflowId,b.nodeId!,'photo-B'])expect(prompt).toContain(id)
    expect(prompt).not.toContain(a.workflowId)
    const other=await f.projects.createProject({operationId:'other',title:'Other',creationMode:'mixed'}) as {projectId:string}
    await expect(context.prepare(other.projectId,[photo])).rejects.toThrow()
    await expect(context.prepare(f.projectId,[{...photo,id:'photo-A'}])).rejects.toThrow()
    expect(f.network).not.toHaveBeenCalled()
  })
  it('limits applying an installed Canvas template to its exact attached version and active built-in input', async () => {
    const templateId = 'five-second-template', otherId = 'unselected-template'
    const template = (id: string, version: number, deletedAt?: string): WorkbenchTemplateSummary => ({
      id, kind: 'canvas', title: 'Five-second film', version, revision: version + 4, description: '', tags: [], favorite: false,
      folderId: null, createdAt: '', updatedAt: '', legacyCompatibility: false, ...(deletedAt ? { deletedAt } : {}),
    })
    const versionSummary = (id: string, version: number): CanvasTemplateVersionSummary => ({
      templateId: id, version, title: 'Five-second film', createdAt: '', nodeCount: 2, edgeCount: 1, outputCount: 1,
      originalBytes: 0, includesExamples: false, requiredSlots: [], externalDependencies: [], runtimeBindingHints: [],
    })
    let latest = 1, deletedAt: string | undefined
    const queryWorkbenchTemplates = vi.fn(async () => ({ items: [template(templateId, latest), template(otherId, 1), template('trash', 1, 'deleted'), { ...template('prompt', 1), kind: 'prompt' as const }], folders: [], total: 4, revision: 1 }))
    const getWorkbenchTemplate = vi.fn(async (id: string, version = latest) => ({
      template: template(id, latest, deletedAt), canvas: versionSummary(id, version), versions: [],
    }))
    const f = await fixture(undefined, { queryWorkbenchTemplates, getWorkbenchTemplate })
    const prepare = vi.fn<NonNullable<CreativeBusinessPorts['prepareCreativeCanvasTemplate']>>().mockImplementation(async input => ({
      state: 'prepared', operationId: input.operationId, packageId: 'template-package', title: input.title, format: 'folder',
      nodeCount: 2, edgeCount: 1, materialCount: 0, outputCount: 1, originalBytes: 0,
      externalDependencies: [], runtimeBindingHints: [], templateId: input.templateId,
    }))
    const binding: AgentModelBinding = { providerId: 'template-fixture', modelId: 'template-fixture', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 1024, contextTokens: 32000 }
    let run: (options: CreativeHarnessRuntimeOptions, sessionId: string, inputId: string, prompt: string) => Promise<void>, runtimeFailure: unknown
    const service = new CreativeHarnessService({ projects: f.projects, directory: join(f.profile, 'template-creative'), animation: {} as AnimationApi,
      ports: { prepareCreativeCanvasTemplate: prepare }, inputReferences: f.context.list, previewInputReference: f.context.preview,
      resolveCanvasTemplateReference: f.context.canvasTemplateReference, prepareInputContext: f.context.prepare,
      extensions: new CreativeExtensions({ projects: f.projects, root: join(f.profile, 'template-extensions'), credentials: { get: f.network, set: f.network, delete: f.network }, fetchImpl: f.network }),
      resolveModel: async () => ({ binding, transport: f.network }), runtimeExecutable: f.network,
      runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
      runtimeFactory: options => ({
        start: async () => {}, health: async () => ({ healthy: true, version: 'fixture' }), createSession: async () => 'runtime-template',
        listSessions: async () => [], messages: async () => [], stop: async () => {}, close: async () => {},
        send: async (sessionId, prompt, inputId) => {
          try { await run(options, sessionId, inputId!, prompt) } catch (error) { runtimeFailure = error; throw error }
          return [{ id: inputId!, role: 'user', parts: [] }, { id: `reply-${inputId}`, role: 'assistant', parts: [{ type: 'text', text: 'Done.' }], completed: true }]
        },
        async *events(signal) { await new Promise<void>(resolve => { if (signal.aborted) resolve(); else signal.addEventListener('abort', () => resolve(), { once: true }) }) },
        selectNativeModules: (_sessionId, _modules, toolNames) => toolNames ?? [], nativeToolSelection: () => undefined,
      }),
    })
    cleanup.push(() => service.close())
    await service.initialize()
    const settings = await service.settings()
    await service.request({ type: 'saveSettings', operationId: 'template-settings', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: binding.modelId } })
    const references = (await service.request({ type: 'inputReferences', projectId: f.projectId })).result as CreativeInputReference[]
    const selected = references.find(ref => ref.id === templateId)!
    expect(references.filter(ref => ref.objectKind === 'canvas_template').map(ref => ref.id)).toEqual([templateId, otherId])
    expect(selected).toMatchObject({ kind: 'object', objectKind: 'canvas_template', revision: 1, label: 'Five-second film · v1' })
    latest = 2
    expect((await service.request({ type: 'inputReferencePreview', projectId: f.projectId, sessionId: f.sessionId, reference: selected })).result).toMatchObject({ state: 'available', title: 'Five-second film · v1' })
    const denied = { code: 'creative_object_not_granted', outcome: 'not_executed' }
    const send = async (operationId: string, context: readonly CreativeInputReference[] = []) => {
      await service.request({ type: 'send', operationId, sessionId: f.sessionId, text: 'Apply the selected template.', context })
      await vi.waitFor(async () => {
        if (runtimeFailure) throw runtimeFailure
        expect((await f.projects.get('operation', operationId))?.value.phase).toBe('completed')
      }, { timeout: 10000 })
    }
    const args = { templateId, version: 1, title: 'New film' }
    run = async (options, sessionId, inputId, prompt) => {
      expect(prompt).toContain('User-selected Canvas template')
      const call = (callId: string, parameters = args, forInput = inputId) => options.tools.execute({
        sessionId, inputId: forInput, messageId: 'template-tool-message', callId, toolName: 'template_apply', args: parameters,
      }, AbortSignal.timeout(10000))
      await expect(call('unselected', { ...args, templateId: otherId })).rejects.toMatchObject(denied)
      await expect(call('unselected-version', { ...args, version: 2 })).rejects.toMatchObject(denied)
      await expect(call('wrong-active-input', args, 'another-input')).rejects.toMatchObject(denied)
      const client = { clientId: 'template-external-client', projectId: f.projectId, sessionId: f.sessionId, revision: 1 }
      await f.projects.commit('grant-template-client', {}, [{ kind: 'operation', id: client.clientId, projectId: client.projectId, expectedRevision: 0,
        value: { kind: 'native_mcp_client', name: 'Template client', projectId: client.projectId, sessionId: client.sessionId, credentialId: 'local-fixture-only', revoked: false },
      }], null)
      await expect(service.executeExternalTool(client, { operationId: 'external-template-apply', name: 'template_apply', args })).rejects.toMatchObject(denied)
      deletedAt = 'deleted'
      await expect(call('trashed')).rejects.toMatchObject(denied)
      deletedAt = undefined
      await expect(call('exact')).resolves.toMatchObject({ state: 'accepted' })
    }
    await send('selected-template-turn', [selected])
    run = async (options, sessionId, inputId) => {
      await expect(options.tools.execute({ sessionId, inputId, messageId: 'later-tool-message', callId: 'later', toolName: 'template_apply', args }, AbortSignal.timeout(10000))).rejects.toMatchObject(denied)
    }
    await send('later-turn')
    expect(prepare.mock.calls.map(([input]) => ({ id: input.templateId, version: input.version }))).toEqual([{ id: templateId, version: 1 }])
    expect(await f.projects.list('link', f.projectId)).toEqual([])
    expect(f.network).not.toHaveBeenCalled()
  }, 20000)

  it('projects only scoped image pin identity into the prepared native reference text, without changes, paths or media', async () => {
    const hash = 'a'.repeat(64), contentIdentity = `sha256:${hash}`
    const pin: CanvasGenerationArtifact = {
      runId:'fixture-run', artifactId:'fixture-artifact', sourceNodeId:'exact-image', mediaKind:'image', origin:'uploaded_asset',
      role:'uploaded_asset', availability:'available', contentIdentity, contentHash:hash, locatorKind:'controlled_local',
      assetId:'private-original-asset', resolvedUrl:'hoodmagic-image://artifact/private-original',
    }
    const selectedCanvasImage = vi.fn(async (): Promise<CanvasGenerationArtifact | undefined> => pin)
    const f = await fixture(selectedCanvasImage)
    const task = await f.projects.createTask({operationId:'pin-canvas',projectId:f.projectId,kind:'canvas',title:'Pinned image Canvas'}) as {workspaceItemId:string}
    const owner = await f.projects.canvasWorkflowOwnerId(task.workspaceItemId), workflow = await f.workflows.getPrimaryWorkflow(owner)
    const node = {type:'image_generation',id:'exact-image',position:{x:0,y:0},data:{label:'Exact'}} as WorkflowNode
    let graph = { ...workflow, nodes:[node,{...node,id:'sibling'}] }
    vi.spyOn(f.workflows,'getWorkflow').mockImplementation(async()=>graph)
    const draft = {kind:'canvas_selection',id:'',schemaVersion:1,projectId:f.projectId,sessionId:f.sessionId,workItemId:task.workspaceItemId,
      workflowId:graph.id,nodeId:node.id,sourceGraphRevision:graph.revision,target:{type:'port',direction:'source',handle:'image'}} as const
    const {reference} = await f.context.canvasSelection(f.projectId,f.sessionId,draft,true)
    const commit = vi.spyOn(f.projects,'commit')
    const text = await f.context.prepare(f.projectId,[reference])
    expect(text).toContain(JSON.stringify({mode:'pinned',sourceNodeId:node.id,runId:pin.runId,artifactId:pin.artifactId,contentIdentity}))
    expect(text).toContain('not media observation or a transfer grant')
    expect(text).not.toMatch(/private-original|data:image|resolvedUrl|assetId/)
    expect(selectedCanvasImage).toHaveBeenCalledExactlyOnceWith(graph,node.id,task.workspaceItemId)
    selectedCanvasImage.mockResolvedValueOnce(undefined)
    expect(await f.context.prepare(f.projectId,[reference])).not.toContain(pin.runId)
    await expect(f.context.prepare(f.projectId,[{...reference,nodeId:'sibling'}])).rejects.toMatchObject({detail:{code:'input_reference_changed'}})
    const destination = await f.context.canvasSelection(f.projectId,f.sessionId,{...draft,target:{type:'port',direction:'target',handle:'referenceImages'}},true)
    expect(await f.context.prepare(f.projectId,[destination.reference])).not.toContain(pin.runId)
    const calls = selectedCanvasImage.mock.calls.length
    vi.spyOn(f.projects,'assertTask').mockRejectedValueOnce(new Error('Permission revoked'))
    await expect(f.context.prepare(f.projectId,[reference])).rejects.toMatchObject({detail:{code:'input_reference_changed'}})
    expect(selectedCanvasImage).toHaveBeenCalledTimes(calls)
    selectedCanvasImage.mockImplementationOnce(async()=>{graph={...graph,revision:graph.revision+1}; return pin})
    await expect(f.context.prepare(f.projectId,[reference])).rejects.toMatchObject({detail:{code:'input_reference_changed'}})
    expect(commit).not.toHaveBeenCalled()
    expect(f.network).not.toHaveBeenCalled()
  })

  it('previews exact local image and parsed document originals without cloud calls, cache imports or model input claims',async()=>{
    const f=await fixture(),image=await f.importFile('preview-original.png',await sharp({create:{width:8,height:8,channels:3,background:'purple'}}).png().toBuffer()),csv=await f.importFile('preview-original.csv','name,value\noriginal,42')
    const refs=await f.context.list(f.projectId),imageRef=refs.find(ref=>ref.id===image)!,csvRef=refs.find(ref=>ref.id===csv)!,publicPreview=vi.spyOn(f.library,'preview'),cacheImport=vi.spyOn(f.library.sources.dependencies.managed,'importFile')
    const before=await f.library.sources.requireSelection(image,imageRef.placementId!,imageRef.revision!,imageRef.placementRevision!),{preview}=previewService(f)
    const imagePreview=await preview({...imageRef,label:'Client replacement label',inputSupport:'text'}),textPreview=await preview(csvRef)
    expect(imagePreview).toMatchObject({kind:'image',state:'available',reference:{id:image,label:imageRef.label,inputSupport:'tool_reference'},mediaUrl:expect.stringMatching(/^hoodmagic-(image|media|workbench):/)})
    expect(imagePreview.reference.reasonEn).toContain('selected model');expect(textPreview).toMatchObject({kind:'text',state:'available',text:expect.stringContaining('original,42')})
    const served=await createWorkbenchContentHandler(f.library.sources.dependencies.managed)(new Request(imagePreview.mediaUrl!));expect(served.status).toBe(200);expect(served.headers.get('content-type')).toBe('image/png');expect((await served.arrayBuffer()).byteLength).toBeGreaterThan(0)
    expect(JSON.stringify([imagePreview,textPreview])).not.toContain(f.profile);expect(JSON.stringify(imagePreview)).not.toContain('Client replacement')
    expect(await f.library.sources.requireSelection(image,imageRef.placementId!,imageRef.revision!,imageRef.placementRevision!)).toEqual(before)
    await expect(preview({...imageRef,placementId:'unselected-placement'})).rejects.toMatchObject({detail:{code:'input_reference_changed'}})
    expect(publicPreview).not.toHaveBeenCalled();expect(cacheImport).not.toHaveBeenCalled();expect(f.network).not.toHaveBeenCalled()
  })

  it('serves actual local video and audio bytes through the existing controlled protocol with exact input revisions',async()=>{
    const f=await fixture(),video=join(f.profile,'preview-video-source.mp4')
    await new Promise<void>((resolve,reject)=>{const child=spawn(bundledVideoTranscoder(),['-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=red:s=160x90:r=12','-t','0.5','-an','-c:v','libx264','-y',video],{windowsHide:true,stdio:'ignore'});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(new Error(`Preview fixture encoder ${code}`)))})
    const wav=Buffer.alloc(44+4800*2);wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(48000,24);wav.writeUInt32LE(96000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40)
    const videoId=await f.importFile('preview-video.mp4',await readFile(video)),audioId=await f.importFile('preview-audio.wav',wav),references=await f.context.list(f.projectId),{preview}=previewService(f),handler=createWorkbenchContentHandler(f.library.sources.dependencies.managed)
    for(const [id,kind,mime]of [[videoId,'video','video/mp4'],[audioId,'audio','audio/wav']] as const){const reference=references.find(ref=>ref.id===id)!,result=await preview(reference);expect(result).toMatchObject({state:'available',kind,reference:{revision:reference.revision,placementRevision:reference.placementRevision,inputSupport:'tool_reference'}});const served=await handler(new Request(result.mediaUrl!));expect(served.status).toBe(200);expect(served.headers.get('content-type')).toBe(mime);expect((await served.arrayBuffer()).byteLength).toBeGreaterThan(0)}
    expect(f.network).not.toHaveBeenCalled()
  },15000)

  it('returns bilingual unavailable reasons for unsupported or unreadable local originals and never reads a replacement version',async()=>{
    const f=await fixture(),opaque=await f.importFile('preview-active.svg','<svg xmlns="http://www.w3.org/2000/svg"><script>private-body</script></svg>'),text=await f.library.createText({operationId:'preview-long',title:'Long original',content:'x'.repeat(16020),format:'plain',folderId:null})
    const references=await f.context.list(f.projectId),opaqueRef=references.find(ref=>ref.id===opaque)!,textRef=references.find(ref=>ref.id===text.id)!,{preview}=previewService(f)
    expect(await preview(opaqueRef)).toMatchObject({kind:'file',state:'unavailable',reason:{code:'input_preview_unsupported',messageZh:expect.any(String),messageEn:expect.any(String)}})
    const long=await preview(textRef);expect(long.text).toHaveLength(16000);expect(long.truncated).toBe(true)
    const resolve=vi.spyOn(f.library.sources,'resolveLocal').mockRejectedValueOnce(Object.assign(new Error('Private filesystem error with raw path'),{code:'EACCES'}))
    const unavailable=await f.context.preview(f.projectId,textRef)
    expect(unavailable).toMatchObject({state:'unavailable',reason:{code:'input_preview_original_unreadable',messageZh:expect.any(String),messageEn:expect.any(String)}})
    expect(JSON.stringify(unavailable)).not.toContain('Private filesystem');resolve.mockRestore()
    await expect(preview({...textRef,revision:textRef.revision!+1})).rejects.toMatchObject({detail:{code:'input_reference_changed'}})
    expect(f.network).not.toHaveBeenCalled()
  })

  it('rejects cloud placements and lazy cloud-thumbnail locators even when a local original is readable',async()=>{
    const f=await fixture(),id=await f.importFile('local-only-preview.png',await sharp({create:{width:8,height:8,channels:3,background:'orange'}}).png().toBuffer()),reference=(await f.context.list(f.projectId)).find(ref=>ref.id===id)!,selection=await f.library.sources.requireSelection(id,reference.placementId!,reference.revision!,reference.placementRevision!),original=await f.library.sources.resolveLocal(selection.stored.entry)
    const require=vi.spyOn(f.library.sources,'requireSelection').mockResolvedValueOnce({...selection,placement:{...selection.placement,scope:{kind:'cloud',connectionId:'ungranted-cloud'}}}),resolve=vi.spyOn(f.library.sources,'resolveLocal')
    expect(await f.context.preview(f.projectId,reference)).toMatchObject({state:'unavailable',reason:{code:'input_preview_local_required'}});expect(resolve).not.toHaveBeenCalled()
    require.mockResolvedValue({...selection,stored:{...selection.stored,entry:{...selection.stored.entry,source:{kind:'legacy_image_artifact',artifactId:'native-local-original'},previewUrl:'hoodmagic-image://library-thumbnail/entry/placement/cloud/1/1'}}});resolve.mockResolvedValue(original)
    const projected=await f.context.preview(f.projectId,reference)
    expect(projected).toMatchObject({state:'unavailable',reason:{code:'input_preview_unavailable'}});expect(projected.mediaUrl).toBeUndefined();expect(f.network).not.toHaveBeenCalled()
  })

  it('preserves native identity and rejects foreign sessions, placements, project documents and revoked extension grants',async()=>{
    const f=await fixture(),canvas=await f.projects.createTask({operationId:'preview-canvas',projectId:f.projectId,kind:'canvas',title:'Native canvas'}) as {workspaceItemId:string},other=await f.projects.createProject({operationId:'preview-other-project',title:'Other',creationMode:'chat'}) as {projectId:string;sessionId:string}
    await f.workflows.getPrimaryWorkflow(await f.projects.canvasWorkflowOwnerId(canvas.workspaceItemId))
    await f.projects.commit('preview-doc',{},[{kind:'document',id:'preview-document',projectId:f.projectId,expectedRevision:0,value:{title:'Project original',text:'Exact project text'}}],null)
    await f.projects.commit('preview-extension',{},[{kind:'extension',id:'preview-mcp',expectedRevision:0,value:{kind:'mcp',name:'Authorized tools',version:'1',hash:'hash-1',enabled:true,projectIds:[f.projectId],tools:[{name:'safe_tool',inputSchema:{}}],directory:'private-managed-directory',credentialId:'private-token-id',executable:'private-executable',args:['private-argument'],url:'https://private-endpoint.invalid'}}],null)
    const {service,preview}=previewService(f),refs=(await service.request({type:'inputReferences',projectId:f.projectId})).result as CreativeInputReference[],canvasRef=refs.find(ref=>ref.id===canvas.workspaceItemId)!,docRef=refs.find(ref=>ref.id==='preview-document')!,extensionRef=refs.find(ref=>ref.id==='preview-mcp')!
    expect(await preview(canvasRef)).toMatchObject({kind:'object',state:'available',target:{kind:'task',id:canvas.workspaceItemId,revision:canvasRef.revision}})
    expect(await preview(docRef)).toMatchObject({kind:'text',state:'available',text:'Exact project text'})
    const extension=await preview(extensionRef);expect(extension).toMatchObject({kind:'extension',state:'available',text:expect.stringContaining('safe_tool')});expect(JSON.stringify(extension)).not.toContain('private-')
    await expect(preview(docRef,other.sessionId)).rejects.toMatchObject({detail:{code:'input_reference_changed'}})
    await expect(preview(docRef,other.sessionId,other.projectId)).rejects.toMatchObject({detail:{code:'input_reference_changed'}})
    const current=await f.projects.get('extension',extensionRef.id)
    await f.projects.commit('revoke-preview-extension',{},[{kind:'extension',id:extensionRef.id,expectedRevision:current!.revision,value:{...current!.value,enabled:false}}],null)
    await expect(preview(extensionRef)).rejects.toMatchObject({detail:{code:'input_reference_changed'}})
    expect(f.network).not.toHaveBeenCalled()
  })

  it('uses a saved message reference for an unavailable historical version and rechecks concurrent native edits before publishing a preview',async()=>{
    const f=await fixture();await f.projects.commit('historical-preview-doc',{},[{kind:'document',id:'historical-preview',projectId:f.projectId,expectedRevision:0,value:{title:'Frozen title',text:'Old exact text'}}],null)
    const reference=(await f.context.list(f.projectId)).find(ref=>ref.id==='historical-preview')!,{service,preview}=previewService(f)
    await f.projects.appendMessage(f.sessionId,{id:'historical-input',role:'user',text:'Read this exact reference',inputReferences:[reference]},'save-historical-input')
    let entered=false,release!:()=>void;const held=new Promise<void>(resolve=>{release=resolve})
    service.d.previewInputReference=async(projectId,ref)=>{entered=true;await held;return f.context.preview(projectId,ref)}
    const pending=preview(reference);await vi.waitFor(()=>expect(entered).toBe(true))
    await f.projects.commit('human-preview-edit',{},[{kind:'document',id:reference.id,projectId:f.projectId,expectedRevision:reference.revision!,value:{title:'New title',text:'New private replacement body'}}],null);release()
    const duringEdit=await pending,history=await preview({...reference,label:'Forged replacement label'})
    for(const result of [duringEdit,history]){expect(result).toMatchObject({reference:{revision:1,label:'Frozen title'},state:'unavailable',reason:{code:'input_preview_reference_changed',messageZh:expect.any(String),messageEn:expect.any(String)}});expect(JSON.stringify(result)).not.toContain('New private replacement body');expect(result.text).toBeUndefined()}
    expect(f.network).not.toHaveBeenCalled()
  })

  it('keeps archived project references readable without granting draft submission or changing the archive',async()=>{
    const f=await fixture();await f.projects.commit('archived-preview-doc',{},[{kind:'document',id:'archived-preview',projectId:f.projectId,expectedRevision:0,value:{title:'Archived original',text:'Archived exact text'}}],null)
    const reference=(await f.context.list(f.projectId)).find(ref=>ref.id==='archived-preview')!,project=await f.projects.requireProject(f.projectId),{service,preview}=previewService(f)
    await f.projects.commit('archive-preview-project',{},[{kind:'project',id:f.projectId,expectedRevision:project.revision,value:{...project.value,lifecycle:'archived'}}],null)
    const before=await f.projects.snapshot(f.projectId)
    expect(await preview(reference)).toMatchObject({state:'available',kind:'text',text:'Archived exact text'})
    expect(await f.projects.snapshot(f.projectId)).toEqual(before)
    await expect(service.request({type:'send',operationId:'no-archived-write',sessionId:f.sessionId,text:'Must not run'})).rejects.toThrow('unavailable')
    expect(f.network).not.toHaveBeenCalled()
  })
  it('waits for the original durable native import before returning exact attachment identities and replays without another picker',async()=>{
    const f=await fixture(),file=join(f.profile,'new-reference.png')
    await writeFile(file,await sharp({create:{width:8,height:8,channels:3,background:'green'}}).png().toBuffer());f.select([file])
    const importInput=createCreativeInputFileImporter(f.library,f.context.list)
    const first=importInput(f.projectId,'native-input-original'),second=importInput(f.projectId,'native-input-original')
    expect(first).toBe(second)
    const receipt=await first as {batchId:string;state:string;refs:{id:string;placementId:string;revision:number}[]}
    expect(receipt.state).toBe('completed');expect(receipt.refs).toHaveLength(1)
    expect(receipt.refs[0]).toMatchObject({kind:'library_entry',inputSupport:'tool_reference',revision:1})
    const batch=await f.library.batches.get(receipt.batchId)
    expect(receipt.refs[0]!.id).toBe(batch.items[0]!.entryId);expect(receipt.refs[0]!.placementId).toBe(batch.items[0]!.placementId)
    expect(await importInput(f.projectId,'native-input-original')).toEqual(receipt);expect(f.pickerCalls()).toBe(1)
    expect((await f.context.list(f.projectId)).filter(ref=>ref.id===receipt.refs[0]!.id)).toHaveLength(1)
  })

  it('reports a failed native input import while retaining successful originals and the same batch',async()=>{
    const f=await fixture(),valid=join(f.profile,'valid.txt'),invalid=join(f.profile,'invalid.txt')
    await writeFile(valid,'保留这份真实原件');await writeFile(invalid,Buffer.from([0xff,0xfe,0xff]));f.select([valid,invalid])
    const importInput=createCreativeInputFileImporter(f.library,f.context.list)
    const partial=await importInput(f.projectId,'partial-input')
    expect(partial).toMatchObject({batchId:'partial-input',state:'partial',incomplete:true,refs:[{kind:'library_entry',label:'valid.txt'}]})
    const batch=await f.library.batches.get('partial-input')
    expect(batch.state).toBe('partial')
    expect(batch.items.map(item=>item.state).sort()).toEqual(['failed','succeeded'])
    expect((await f.context.list(f.projectId)).filter(ref=>ref.kind==='library_entry')).toHaveLength(1)
    expect(await importInput(f.projectId,'partial-input')).toEqual(partial)
    expect(f.pickerCalls()).toBe(1)
  })
  it('uses the real Library public page bound and freezes parsed managed text/CSV with exact placement revisions',async()=>{
    const f=await fixture(),text=await f.library.createText({operationId:'text',title:'Read me',content:'正文不是文件名',format:'markdown',folderId:null})
    const csv=await f.importFile('actual-original.csv','name,value\nalpha,42')
    const list=await f.context.list(f.projectId),selected=list.filter(reference=>reference.id===text.id||reference.id===csv)
    expect(selected).toHaveLength(2);expect(selected.every(reference=>reference.inputSupport==='text'&&!!reference.placementId&&reference.placementRevision!==undefined)).toBe(true)
    const prepared=await f.context.prepare(f.projectId,selected)
    expect(prepared).toContain('正文不是文件名');expect(prepared).toContain('alpha,42');expect(prepared).not.toContain(f.profile)
    expect(await f.context.prepare(f.projectId,[])).toBe('');expect((await f.context.list(f.projectId)).some(reference=>reference.id===text.id)).toBe(true)
    const reference=selected.find(reference=>reference.id===text.id)!
    await f.library.mutate({type:'trash_placements',operationId:'trash-text-placement',placementIds:[reference.placementId!],expectedRevisions:[reference.placementRevision!]})
    await expect(f.context.prepare(f.projectId,[reference])).rejects.toThrow('Select the current library original again.')
    expect(f.network).not.toHaveBeenCalled()
  })

  it('labels media as native tool references, rejects opaque active files, and never supplies a local path as model content',async()=>{
    const f=await fixture(),image=await f.importFile('reference.png',await sharp({create:{width:8,height:8,channels:3,background:'blue'}}).png().toBuffer()),opaque=await f.importFile('active.svg','<svg xmlns="http://www.w3.org/2000/svg"><script>throw 1</script></svg>')
    const list=await f.context.list(f.projectId),imageReference=list.find(reference=>reference.id===image)!,opaqueReference=list.find(reference=>reference.id===opaque)!
    expect(imageReference).toMatchObject({inputSupport:'tool_reference',contentKind:'image'});expect(imageReference.reasonEn).toContain('selected model')
    const prepared=await f.context.prepare(f.projectId,[imageReference]);expect(prepared).toContain('Only the separate Main observation notes and attached file parts establish');expect(prepared).toContain('otherwise do not claim to have viewed or heard it');expect(prepared).not.toContain(f.profile);expect(prepared).not.toContain('base64,')
    const binding={providerId:'local-fixture',modelId:'fixture-model',protocol:'chat_completions' as const,toolCallingVerified:true,maxOutputTokens:1000,contextTokens:8000}
    const unsupported=await f.context.media(f.projectId,[imageReference],binding)
    expect(unsupported.files).toEqual([]);expect(unsupported.observations).toEqual([]);expect(unsupported.text).toContain('content NOT supplied to the model')
    const observed=await f.context.media(f.projectId,[imageReference],{...binding,supportsImages:true})
    expect(observed.files).toHaveLength(1);expect(observed.files[0]).toMatchObject({mime:'image/jpeg',url:expect.stringMatching(/^data:image\/jpeg;base64,/u)})
    expect(observed.observations).toEqual([expect.objectContaining({reference:imageReference,method:'bounded_image',partCount:1,state:'prepared',modelId:binding.modelId,sourceHash:expect.stringMatching(/^[a-f0-9]{64}$/u)})])
    const pixels=await sharp(Buffer.from(observed.files[0]!.url.split(',')[1]!,'base64')).raw().toBuffer({resolveWithObject:true})
    expect(pixels.info).toMatchObject({width:8,height:8,channels:3});expect(pixels.data[2]).toBeGreaterThan(200);expect(pixels.data[0]).toBeLessThan(40)
    expect(JSON.stringify(observed)).not.toContain(f.profile)
    expect(opaqueReference).toMatchObject({inputSupport:'unsupported'});await expect(f.context.prepare(f.projectId,[opaqueReference])).rejects.toThrow('reference')
    expect(f.network).not.toHaveBeenCalled()
  })

  it('pins actual Canvas revisions and exact Chat message revisions instead of a task-membership revision',async()=>{
    const f=await fixture(),canvas=await f.projects.createTask({operationId:'canvas',projectId:f.projectId,kind:'canvas',title:'Canvas'}) as {workspaceItemId:string},chat=await f.projects.createTask({operationId:'chat',projectId:f.projectId,kind:'chat',title:'Chat'}) as {workspaceItemId:string}
    const owner=await f.projects.canvasWorkflowOwnerId(canvas.workspaceItemId),workflow=await f.workflows.getPrimaryWorkflow(owner)
    expect(workflow.id).toBe(createPrimaryWorkflow(owner).id)
    const message=await f.chatText.write({operationId:'chat-v1',workspaceItemId:chat.workspaceItemId,expectedRevision:0,role:'assistant',text:'Original saved text'})
    const first=await f.context.list(f.projectId),canvasRef=first.find(reference=>reference.id===canvas.workspaceItemId)!,chatRef=first.find(reference=>reference.id===chat.workspaceItemId)!
    expect(canvasRef.revision).toBe(workflow.revision);expect(chatRef.contentHash).toMatch(/^[a-f0-9]{64}$/)
    expect(await f.context.prepare(f.projectId,[chatRef])).toContain('Original saved text')
    await f.chatText.write({operationId:'chat-v2',workspaceItemId:chat.workspaceItemId,messageId:message.id,expectedRevision:message.revision,role:'assistant',text:'Human revised text'})
    const next=(await f.context.list(f.projectId)).find(reference=>reference.id===chat.workspaceItemId)!
    expect(next.contentHash).not.toBe(chatRef.contentHash);await expect(f.context.prepare(f.projectId,[chatRef])).rejects.toThrow('reference')
    expect(await f.context.prepare(f.projectId,[next])).toContain('Human revised text')
  })

  it('refuses a late live animation association atomically after recycling, and permits a fresh association after recycle restore',async()=>{
    const f=await fixture(),doc=await f.store.workbench({type:'animationCall',input:{type:'create',input:{operationId:'animation-create',animationId:'reference-guard',content:createAnimationContent('Guard','title',key=>`guard-${key}`)}}}) as AnimationDocument
    const trashed=await f.store.workbench({type:'animationCall',input:{type:'trash',input:{operationId:'animation-trash',animationId:doc.id,expectedRevision:doc.revision}}}) as AnimationDocument
    const link={kind:'link' as const,id:'late-link',projectId:f.projectId,expectedRevision:0,value:{objectKind:'animation',objectId:doc.id,relation:'reference'}}
    await expect(f.projects.commit('late-association',{},[link],null)).rejects.toThrow('recycled or removed');expect(await f.projects.get('link',link.id)).toBeUndefined()
    await f.store.workbench({type:'animationCall',input:{type:'restoreTrashed',input:{operationId:'animation-restore',animationId:doc.id,expectedRevision:trashed.revision}}})
    await f.projects.commit('restored-association',{},[link],null);expect(await f.projects.get('link',link.id)).toMatchObject({value:{objectId:doc.id}})
  })

  it('grants only the active turn exact selected original for derivative preparation, preserving mutation and upload boundaries',async()=>{
    const f=await fixture(),image=await f.importFile('turn-original.png',await sharp({create:{width:8,height:8,channels:3,background:'red'}}).png().toBuffer()),reference=(await f.context.list(f.projectId)).find(reference=>reference.id===image)!
    const prepare=vi.spyOn(f.library,'prepareAsset'),upload=vi.fn(async()=>{throw new Error('Upload must not be called.')})
    const service=new CreativeHarnessService({projects:f.projects,directory:join(f.profile,'creative'),ports:{prepareWorkbenchLibraryAsset:input=>f.library.prepareAsset(input),mutateWorkbenchLibrary:(input,authorize)=>f.library.mutate(input,authorize),uploadWorkbenchLibrary:upload},animation:{} as AnimationApi,extensions:new CreativeExtensions({projects:f.projects,root:join(f.profile,'extensions'),credentials:{get:async()=>undefined,set:async()=>{},delete:async()=>{}}}),inputReferences:f.context.list,runtimeCheck:f.network,runtimeExecutable:f.network,resolveModel:f.network});cleanup.push(()=>service.close())
    const scope={projectId:f.projectId,sessionId:f.sessionId,operationId:'prepare-original'},input={entryId:reference.id,placementId:reference.placementId!,expectedEntryRevision:reference.revision!,expectedPlacementRevision:reference.placementRevision!}
    await expect(service.business.execute('library_prepare_asset',input,scope)).rejects.toThrow('outside the granted project')
    await f.projects.commit('admit-turn',{},[{kind:'operation',id:'active-turn',projectId:f.projectId,expectedRevision:0,value:{phase:'running',sessionId:f.sessionId,inputId:'fixture-input',context:[reference]}}],null)
    const prepared=await service.business.execute('library_prepare_asset',input,{...scope,operationId:'prepare-admitted-original'})
    expect(prepared.phase).toBe('completed');expect(prepare).toHaveBeenCalledOnce();expect(prepared.artifacts[0]?.kind).toBe('asset')
    expect((await f.projects.list('link',f.projectId)).some(link=>link.value.objectId===reference.id)).toBe(false)
    await expect(service.business.execute('library_mutate',{type:'rename_entry',entryId:reference.id,expectedRevision:reference.revision,title:'Forbidden rename'},{...scope,operationId:'mutate-original'})).rejects.toThrow('outside the granted project')
    await expect(service.business.execute('library_upload',{entryIds:[reference.id],connectionId:'forbidden-cloud',folderId:null},{...scope,operationId:'upload-original'})).rejects.toThrow('separate project grant')
    await expect(service.business.execute('library_prepare_asset',{...input,placementId:'other-placement'},{...scope,operationId:'different-placement'})).rejects.toThrow('outside the granted project')
    const active=await f.projects.get('operation','active-turn');await f.projects.commit('settle-turn',{},[{kind:'operation',id:'active-turn',projectId:f.projectId,expectedRevision:active!.revision,value:{...active!.value,phase:'completed'}}],null)
    await expect(service.business.execute('library_prepare_asset',input,{...scope,operationId:'later-turn-without-reference'})).rejects.toThrow('outside the granted project')
    expect(upload).not.toHaveBeenCalled();expect(f.network).not.toHaveBeenCalled();expect(await f.library.sources.requireEntry(reference.id)).toBeTruthy()
  })
})

describe('Main current-work focus provenance',()=>{
  it('persists the exact native post-barrier reread and rejects a changed Chat body or another conversation',async()=>{
    const f=await fixture(),created=await f.projects.createTask({operationId:'focus-chat',projectId:f.projectId,sessionId:f.sessionId,kind:'chat',title:'Focus original'}) as {workspaceItemId:string}
    const message=await f.chatText.write({operationId:'focus-message',workspaceItemId:created.workspaceItemId,expectedRevision:0,role:'assistant',text:'Saved original text'})
    const {service}=previewService(f),request={type:'resolveCurrentInput' as const,operationId:'focus-exact-read',projectId:f.projectId,sessionId:f.sessionId,objectKind:'task',objectId:created.workspaceItemId}
    const selected=(await service.request(request)).result as CreativeInputReference
    expect(selected).toMatchObject({kind:'object',objectKind:'task',id:created.workspaceItemId,focusId:expect.any(String),focusRevision:1,contentHash:expect.any(String)})
    const actual=(await f.context.list(f.projectId)).find(reference=>reference.id===selected.id)!
    const fact=await service.nativeFocus.validate(f.projectId,f.sessionId,selected,actual)
    expect(fact).toMatchObject({kind:'operation',projectId:f.projectId,revision:1,value:{kind:'native_input_focus',sessionId:f.sessionId,sourceAction:'app_current_work_after_barrier',reference:actual}})
    expect(JSON.stringify(fact)).not.toMatch(/saveSucceeded|sourceRange|currentFrame|editorId/u)
    expect((await service.request(request)).result).toEqual(selected)
    const other=await f.projects.createSession({operationId:'focus-other-session',projectId:f.projectId,title:'Other'}) as {sessionId:string}
    await expect(service.nativeFocus.validate(f.projectId,other.sessionId,selected,actual)).rejects.toMatchObject({code:'creative_current_work_changed'})
    await f.chatText.write({operationId:'focus-human-change',workspaceItemId:created.workspaceItemId,messageId:message.id,expectedRevision:message.revision,role:'assistant',text:'Human changed the saved body'})
    const changed=(await f.context.list(f.projectId)).find(reference=>reference.id===selected.id)!
    expect(changed.contentHash).not.toBe(actual.contentHash)
    await expect(service.nativeFocus.validate(f.projectId,f.sessionId,selected,changed)).rejects.toMatchObject({code:'creative_current_work_changed'})
    expect(await service.nativeFocus.validate(f.projectId,f.sessionId,changed,changed)).toBeUndefined()
    expect(f.network).not.toHaveBeenCalled()
  })
  it('does not accept saved flags, arbitrary focus identities, unsupported objects or a foreign project session',async()=>{
    const f=await fixture(),{service}=previewService(f),created=await f.projects.createTask({operationId:'focus-negative-chat',projectId:f.projectId,sessionId:f.sessionId,kind:'chat',title:'Exact task'}) as {workspaceItemId:string}
    const request={type:'resolveCurrentInput' as const,operationId:'focus-negative-read',projectId:f.projectId,sessionId:f.sessionId,objectKind:'task',objectId:created.workspaceItemId}
    await expect(service.request({...request,saved:true} as never)).rejects.toMatchObject({code:'creative_current_work_changed'})
    await expect(service.request({...request,objectId:'unknown-native-task'})).rejects.toMatchObject({code:'creative_current_work_changed'})
    const foreign=await f.projects.createProject({operationId:'focus-foreign-project',title:'Foreign',creationMode:'chat'}) as {projectId:string;sessionId:string}
    await expect(service.request({...request,sessionId:foreign.sessionId})).rejects.toMatchObject({code:'creative_current_work_changed'})
    const actual=(await f.context.list(f.projectId)).find(reference=>reference.id===created.workspaceItemId)!
    await expect(service.nativeFocus.validate(f.projectId,f.sessionId,{...actual,focusId:'fabricated-focus',focusRevision:1},actual)).rejects.toMatchObject({code:'creative_current_work_changed'})
    expect((await f.projects.list('operation',f.projectId)).filter(record=>record.value.kind==='native_input_focus')).toEqual([])
    expect(f.network).not.toHaveBeenCalled()
  })
})
