import { creationDimensions } from '../creationPreferences'
import { imageCreationDimensions } from '../../shared/imageCreationPreferences'
import { exportDestination } from '../exportDestination'
import type { EditProjectMedia } from '../editProjects/EditProjectMedia'
import { boardDeliveries, projectPublisher } from '../editProjects/EditDeliveries'
import {storyboardPlan} from '../plugins/StoryboardPlanBridge'
import { LegacyDesktop } from '../projects/legacy/LegacyDesktop'
import type {EditProjectAssets} from '../editProjects/EditProjectAssets'
import {ShotCandidates} from '../plugins/ShotCandidates'
import {resolveCanvasIntentScope} from '../workflows/CanvasIntentScope'
import { CanvasPlanService } from '../workflows/CanvasPlanService'
import { withPlanHistory, planHistory } from '../projects/files/ProjectPlanHistory'
import { ProjectTemplateLibrary } from '../projects/ProjectTemplateLibrary'
import { resolveStoryboardBoard } from '../plugins/StoryboardBoard'
import { undoPluginAdoption } from '../plugins/UndoPluginAdoption'
import { createCanvasPluginAgent } from '../canvasPlugins/CanvasPluginAgent'
import { createProductionMediaAdapter } from './ProductionMedia'
import { createEditingAgent } from './tools/NativeEditingAgent'
import { NativeToolbox } from '../plugins/NativeToolbox'
import { openCanvasAgent } from '../workflows/openCanvasAgent'
import { openToolAgent, visibleSnapshot } from './HomeToolAgent'
import type { EditProjectService } from '../editProjects/EditProjectService'
import { createCreativeSessionTools } from './CreativeSessionTools'
import { resolveCreativeCanvasResult } from './CreativeCanvasResultScope'
import { creativeObjectLinks } from './CreativeObjectIdentity'
import { LocalNativeMcpService } from '../mcp/LocalNativeMcpService'
import { app, dialog, ipcMain, shell } from 'electron'
import { ProjectFolders } from '../projects/ProjectFolders'
import { folderRecords } from '../projects/ProjectFolderRecords'
import { randomUUID } from 'node:crypto'
import { NATIVE_AGENT_VERSION } from './runtime/contracts'
import { classifyAssistantError } from './CreativeAssistantErrors'
import { join } from 'node:path'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import type { WorkflowRuntimeSenderTrustPolicy } from '../workflows/WorkflowRuntimeSenderTrust'
import type { registerMainCanvasGenerationIpc } from '../media/registerMainCanvasGenerationIpcComposition'
import { AnimationService } from '../animation/AnimationService'
import { createAnimationManagedAssets } from '../animation/AnimationManagedAssets'
import { PhotoEditorService } from '../photo-editor/PhotoEditorService'
import { PhotoEditorEngine } from '../photo-editor/PhotoEditorEngine'
import { registerPhotoEditor, photoPublisher } from '../photo-editor/registerPhotoEditor'
import { registerAnimationIpc } from '../animation/registerAnimationIpc'
import { configureMotionPaths } from '../animation/MotionRunner'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { CREATIVE_CHANNEL, type CreativeAgentModelProbeStatus, type CreativeRequest, type CreativeSettings, type CreativeModelChoice } from '../../shared/creative/contracts'
import { recentProjects, reopenProject, currentProjectDomain, launchProject, launchSelectedProject, publishDomain, chooseCopyDestination } from '../projects/ProjectDomain'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { CanvasIntentService } from '../workflows/CanvasIntentService'
import { bindProjectOutputs } from '../projects/ProjectLibraryOutputs'
import { initializeMainBoard } from '../projects/ProjectScope'
import { startLocalAssistant } from './LocalAssistant'
import { creativeName, CreativeProjectService } from './CreativeProjectService'
import { createCreativeNativeTaskActivity } from './CreativeNativeTaskActivity'
import { CreativeSessionDeletionService, handleCreativeSessionDeletion } from './CreativeSessionDeletionService'
import { CreativeProjectDeletionService } from './CreativeProjectDeletionService'
import { createCreativeProjectAdmissionBarrier } from './CreativeProjectAdmissionBarrier'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { listCreativeModelChoices } from './CreativeModelChoices'
import { createCreativeInputContext } from './CreativeInputContext'
import { CanvasGenerationBindingResolver } from '../features/generation/canvas/CanvasGenerationBindingResolver'
import { normalizeUploadedAssetArtifact } from '../features/generation/canvas/CanvasUploadedAssetArtifactMetadata'
import { createControlledGenerationArtifactPathResolver } from '../features/generation/sqlite/ControlledGenerationArtifactPathResolver'
import { createCreativeInputFileImporter } from './CreativeInputImport'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'
import { createCreativeArtifactPresentation } from './tools/CreativeArtifactPresentation'
import { createCreativeNativeObjectLocation, resolveCreativeEditProject } from './CreativeNativeObjectLocation'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
import type { AgentModelBinding, AgentModelTransport } from './runtime/contracts'
import { creativeFingerprint } from './CreativeStore'
import { CreativeDirectoryGrants } from './CreativeDirectoryGrants'
import { agentModelProbeStatus, isAgentModelProbeValid, probeAgentModel, type AgentModelProbeEvidence } from './runtime/AgentModelProbe'
import { agentModelConfigurationFingerprint, resolveAgentModelPolicy } from './runtime/AgentModelPolicy'
import { CreativeProjectArchive } from './CreativeProjectArchive'
import { importAnimationLibraryAsset } from '../animation/AnimationLibraryImport'
import { AnimationAdoptionService } from '../animation/AnimationAdoptionService'
import { installSkillFromGitHub } from './SkillRepositoryInstallation'

import type { CanvasLocalMediaGateway } from '../workflows/CanvasLocalMediaGateway'

export async function createCreativeMainComposition(d:{core:MainCoreRuntime;workflows:MainWorkflowRuntime;canvas:ReturnType<typeof registerMainCanvasGenerationIpc>;trust:WorkflowRuntimeSenderTrustPolicy;chatText:ChatTextService;canvasLocalMedia?:CanvasLocalMediaGateway;editProjects?:EditProjectService;editAssets?:EditProjectAssets;editMedia?:EditProjectMedia}){
  const {core,workflows}=d,storage=core.getGenerationStorageRuntime(),store=storage.workbenchStore
  if(!storage.writable||!store)throw new Error('Creative workspaces require writable local storage.')
  const directory=join(core.getVideoToolDataDir(),'creative')
  const hasActiveTask=createCreativeNativeTaskActivity({readData:()=>core.readVideoToolData(),listActiveRunReferences:()=>storage.store.listActiveRunReferences(),getRun:id=>workflows.getGenerationRuntimeHost().queries.getRun(id),getWorkflow:id=>workflows.getWorkflowRepository().getWorkflow(id)})
  const {host,domain}=await currentProjectDomain(app)
  const projects=new CreativeProjectService(store,core.getVideoToolDataStore(),hasActiveTask,!!domain)
  const taskProjects=async(workspaceItemId:string)=>[...new Set((await projects.list('task')).filter(task=>task.value.workspaceItemId===workspaceItemId&&task.value.phase==='committed'&&task.projectId).map(task=>task.projectId!))]
  const canvasTask=async(workflowOwnerId:string)=>{const taskId=await projects.canvasWorkspaceItemId(workflowOwnerId);if(!taskId)throw new Error('The native Canvas task is unavailable.');return taskId}
  const admission=createCreativeProjectAdmissionBarrier({resolveGenerationProjects:async target=>{
    const source=target.kind==='retry'?target.source:target.command,owner=source.owner
    if(owner?.kind==='chat')throw new Error('Legacy Chat runs are read-only.')
    if(owner?.kind==='canvas')return taskProjects(owner.workspaceItemId)
    if(owner?.kind==='storyboard')return [...new Set((await projects.list('link')).filter(link=>link.value.objectId===owner.bookId&&link.projectId).map(link=>link.projectId!))]
    const workflow=await workflows.getWorkflowRepository().getWorkflow(source.workflowId)
    return taskProjects(await canvasTask(workflow.projectId))
  }})
  const releaseGenerationAdmission=workflows.getGenerationRuntimeHost().registerAdmissionGuard(admission.generationGuard)
  const releaseImageAdmission=core.getImageTaskCoordinator().registerCreationAdmissionGuard(({request})=>{
    if(request.origin.kind==='chat')throw new Error('Legacy Chat images are read-only.')
    return admission.acquireResolved(()=>Promise.resolve([]))
  })
  const releaseVideoAdmission=core.getVideoTaskCoordinator().registerCreationAdmissionGuard(({origin,request})=>{
    if(origin.kind!=='workflow'||!['reference','edit'].includes(request.mode)||
      request.content.some(item=>item.type!=='text'&&(item.role==='first_frame'||item.role==='last_frame'))){
      throw new Error('Legacy video requests are read-only.')
    }
    return admission.acquireResolved(()=>Promise.resolve([]))
  })
  const chatText=d.chatText
  const grants=new CreativeDirectoryGrants(projects,[host])
  configureMotionPaths(app.getPath('userData'),process.resourcesPath)
  let folderEvents: ReturnType<ReturnType<typeof folderRecords>['observe']> | undefined
  const animation=new AnimationService({
    changed:id=>folderEvents?.change(id),
    defaultSize: async () => creationDimensions((await core.readVideoToolData()).settings.desktopPreferences),
    library:core.getWorkbenchLibraryService(),persistence:{execute:request=>store.workbench({type:'animationCall',input:request})},
    assets:createAnimationManagedAssets({library:core.getWorkbenchLibraryService(),store,dialog,dataDirectory:core.getVideoToolDataDir(),
      saveDialog: exportDestination(core.getVideoToolDataDir(), async () =>
        (await core.readVideoToolData()).settings.desktopPreferences?.exportLocation === 'last', options => dialog.showSaveDialog(options))}),
    directory:join(directory,'animation')
  })
  const extensions=new CreativeExtensions({projects,root:join(directory,'extensions'),credentials:core.getImageCredentialStore(),fetchImpl:(input,init)=>core.getExternalNetworkTransport().fetch(input,init,{purpose:'mcp'})})
  const archive=new CreativeProjectArchive({projects,core,workflows,animation,chatText,dialog})
  let boundProjectId=domain?.instance.projectId
  if(domain){
    const {operationId,createTitle,file}=domain.instance
    if(!boundProjectId&&createTitle){
      const root=await initializeMainBoard(projects,workflows.getWorkflowRepository(),{operationId,title:createTitle})
      await archive.saveFile({operationId:`${operationId}:initial`,projectId:root.projectId,destination:file})
      boundProjectId=root.projectId
    }else if(!boundProjectId){
      boundProjectId=(await archive.openFile({operationId,source:file})).projectId
      await core.getWorkbenchLibraryService().sources.finishProjectRestore()
    }
    const roots=await projects.list('project')
    if(roots.length!==1||roots[0]?.id!==boundProjectId)throw new Error('Invalid local project domain.')
    if(!domain.instance.projectId)await publishDomain(domain,boundProjectId)
  }
  const unbindOutputs = boundProjectId ? bindProjectOutputs(projects, boundProjectId, core.getWorkbenchLibraryService()) : undefined
  const unbindPublisher=domain?d.editMedia?.bindProjectPublisher(projectPublisher(core.getVideoToolDataDir(),core.getWorkbenchLibraryService(),store)):undefined
  const createFileBoard=domain?async(title:string)=>{
    if(!boundProjectId)throw new Error('Project file unavailable.')
    const sessions=(await projects.list('session',boundProjectId)).filter(s=>s.value.role==='primary'&&!s.value.agentWork&&s.value.lifecycle!=='archived')
    const main=(await projects.list('task',boundProjectId)).filter(t=>t.value.phase==='committed').sort((a,b)=>Number(a.value.sortOrder)-Number(b.value.sortOrder))[0]
    const sessionId=(sessions.find(s=>s.id===main?.value.sessionId)??sessions[0])?.id
    if(!sessionId)throw new Error('Create a conversation before adding a board.')
    const task=await projects.createTask({operationId:randomUUID(),projectId:boundProjectId,sessionId,kind:'canvas',title}) as {workspaceItemId:string}
    await workflows.getWorkflowRepository().getPrimaryWorkflow(await projects.canvasWorkflowOwnerId(task.workspaceItemId),createCanvasPrimaryWorkflow)
    return core.readVideoToolData()
  }:undefined
  const projectTemplates = new ProjectTemplateLibrary({host, directory:core.getVideoToolDataDir(), dialog, archive,
    ...(boundProjectId?{projectId:boundProjectId}:{}), launch:async path=>{await launchSelectedProject(app,host,path)}})
  const readImagePreferences = async () => (await core.readVideoToolData()).settings.desktopPreferences
  const photoEditor = new PhotoEditorService({projects,dialog,library:core.getWorkbenchLibraryService(),engine:new PhotoEditorEngine(),data:core.getVideoToolDataDir(),
    defaultSize: async () => imageCreationDimensions(await readImagePreferences()),
    publish:photoPublisher(core.getWorkbenchLibraryService(),store),...(boundProjectId ? {projectId:boundProjectId} : {})})
  const photoTools = {photoEditor}
  const records=folderRecords({core,projects,workflows:workflows.getWorkflowRepository(),photoEditor,animation,editProjects:d.editProjects})
  const folders=domain?undefined:new ProjectFolders({host,projects,workflows:workflows.getWorkflowRepository(),
    sync:records.sync,reveal:path=>shell.openPath(path),pick:async create=>{
      const selection=await dialog.showOpenDialog({title:create?'选择项目保存位置 / Choose parent folder':'打开项目文件夹 / Open project folder',properties:['openDirectory','createDirectory']})
      return selection.canceled?undefined:selection.filePaths[0]
    }})
  if(folders){
    await folders.initialize()
    folderEvents=records.observe(folders)
    folders.onPhotoChange=id=>folderEvents?.change(id)
  }
  const toolbox = new NativeToolbox({ core, photoEditor, projects, workflows: workflows.getWorkflowRepository(), animation,
    ...(boundProjectId ? { projectId: boundProjectId } : {}), ...(d.editProjects ? { edits: d.editProjects } : {}), filePlugins: ['storyboard','editing','animation','director','photocraft'] })
  core.getStoryboardRuntime().registerCanvasIntents({ workflows: workflows.getWorkflowRepository(), application: d.canvas.application,
    resolveBoard: ({bookId}) => resolveStoryboardBoard(bookId, boundProjectId, projects, core, workflows.getWorkflowRepository()) })
  const canvasPlans=new CanvasPlanService({core,projects,workflows,canvas:d.canvas})
  const canvasIntents=new CanvasIntentService({core,projects,workflows,canvas:d.canvas,readImagePreferences})
  const animationAdoption=new AnimationAdoptionService({projects,core,workflows})
  const deliveryVerifier=createProductionCreativeDeliveryVerifier({core,workflows,projects,chatText,animation,photoEditor,...(d.editProjects ? {editProjects:d.editProjects} : {})})
  const projectDeletion=new CreativeProjectDeletionService({store,hasActiveTask,inspectNativeAdmissions:projectId=>deliveryVerifier.inspectForDeletion(projectId)})
  const locations={...photoTools,core,workflows,projects,chatText,...(d.editProjects?{editProjects:d.editProjects}:{})}
  const artifactPresentation=createCreativeArtifactPresentation({...locations,animation})
  const locateObject=createCreativeNativeObjectLocation(locations)
  const sessionTools=createCreativeSessionTools({projects,events:async(projectId,sessionId)=>{
    const events=[]
    let afterSequence=0
    for(;;){
      const page=await store.workbench({type:'creativeEvents',input:{projectId,sessionId,eventType:'tool_completed',afterSequence,limit:1000}})
      events.push(...page)
      if(page.length<1000)return events
      afterSequence=page.at(-1)!.sequence
    }
  },resolve:async(projectId,kind,id)=>{
    if(kind==='canvas'){
      const resolved=await resolveCreativeCanvasResult({projects,repository:workflows.getWorkflowRepository()},{projectId,kind:'workflow',id}).catch(()=>undefined)
      if(!resolved)return undefined
      const workspace=(await core.readVideoToolData()).workspaceItems.find(item=>item.kind==='canvas'&&item.id===resolved.workspaceItemId)
      return workspace?{title:workspace.title,target:{kind:'workflow',id}}:undefined
    }
    if(kind==='video-editing'){
      const project=await resolveCreativeEditProject(locations,projectId,id).catch(()=>undefined)
      return project?{title:project.name,target:{kind:'edit_project',id}}:undefined
    }
    const objectKind=kind==='director'?'director_scene':kind
    if(!creativeObjectLinks(await projects.list('link',projectId),{kind:objectKind,id}).length)return undefined
    if(kind==='photocraft'){
      photoEditor.assertProject(projectId)
      const doc=await photoEditor.get(id).catch(()=>undefined)
      return doc?{title:doc.title,target:{kind:'photocraft',id}}:undefined
    }
    if(kind==='storyboard'){
      const document=await core.getStoryboardRuntime().api.getStoryboardBook(id).catch(()=>undefined)
      return document&&!document.book.deletedAt?{title:document.book.title,target:{kind:'storyboard',id}}:undefined
    }
    if(kind==='director'){
      const scene=await core.getDirectorRuntime().api.getDirectorScene(id).catch(()=>undefined)
      return scene&&!scene.deletedAt?{title:scene.content.title,target:{kind:'director_scene',id}}:undefined
    }
    if(kind==='animation'){
      const document=await animation.get(id).catch(()=>undefined)
      return document&&!document.deletedAt?{title:document.content.title,target:{kind:'animation',id}}:undefined
    }
    return undefined
  }})
  const ports=createProductionBusinessPorts({core,workflows,projects,chatText,deliveryVerifier,canvas:d.canvas,...(d.canvasLocalMedia?{canvasLocalMedia:d.canvasLocalMedia}:{}),...(d.editProjects?{editProjects:d.editProjects}:{}),importGrantedFiles:async request=>{
    const files=[]
    for(const rel of request.relativePaths)files.push({kind:'path' as const,path:await grants.resolve(request.scope.projectId,request.grantId,rel)})
    return core.getWorkbenchLibraryService().importGranted({operationId:request.operationId,target:{scope:{kind:'local'},folderId:null}},files)
  }})
  const resolveModel=async(settings:CreativeSettings):Promise<{binding:AgentModelBinding;transport:AgentModelTransport;configurationFingerprint:string}>=>{
    const fixture=process.env.HOODMAGIC_CREATIVE_FIXTURE_URL
    if(fixture){const url=new URL(fixture);if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw new Error('The acceptance model must be loopback.');return {configurationFingerprint:creativeFingerprint({fixture}),binding:{providerId:'local-acceptance-fixture',modelId:'fixture-agent',protocol:'chat_completions',toolCallingVerified:true,maxOutputTokens:4096,contextTokens:32000},transport:({body,signal})=>fetch(new URL('/v1/chat/completions',url),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal})}}
    if(!settings.modelId)throw new Error('Select an Agent model in Settings → Creative Assistant.')
    const resolved=await core.getMediaConfigurationV5Service().resolveRuntimeBinding(settings.modelId,'text')
    if(!resolved?.transport)throw new Error('The selected text model is unavailable.')
    const catalog=await core.getMediaConfigurationV5Service().listRuntimeCatalog({persistUpgrades:false}),candidate=catalog.mediaModelConfigs.find(model=>model.id===resolved.modelConfigId)
    if(!candidate?.textInputPolicy||candidate.adapterId!==resolved.adapterId||candidate.upstreamModel!==resolved.upstreamModel||candidate.providerConnectionId!==resolved.providerConnectionId||creativeFingerprint(candidate.capabilityValues)!==creativeFingerprint(resolved.capabilityValues))throw new Error('The selected model configuration changed or is unavailable. Select the model again.')
    const effective=resolveAgentModelPolicy(resolved,candidate.textInputPolicy),protocol=effective.binding.protocol
    const probe=await projects.get('settings',`agent-tool-test-${settings.modelId}`),configurationFingerprint=agentModelConfigurationFingerprint(resolved,effective)
    const binding:AgentModelBinding={...effective.binding,toolCallingVerified:isAgentModelProbeValid(probe?.value.evidence as AgentModelProbeEvidence|undefined,configurationFingerprint)}
    return {configurationFingerprint,binding,transport:({body,signal})=>{const endpoint=effective.baseUrl.replace(/\/$/,'');const suffix=protocol==='responses'?'/responses':'/chat/completions';const url=endpoint.endsWith(suffix)?endpoint:endpoint+suffix;return core.getExternalNetworkTransport().fetch(url,{method:'POST',headers:{...resolved.transport!.headers,'content-type':'application/json'},body:JSON.stringify(body),signal},{purpose:'media-stream'})}}
  }
  const conversationWindows=new Set<Electron.WebContents>()
  const runtimeStatus=async()=>({installed:true,state:'ready' as const,version:NATIVE_AGENT_VERSION,installedVersion:NATIVE_AGENT_VERSION,source:'bundled' as const})
  const listModels=async():Promise<readonly CreativeModelChoice[]>=>{
    if(process.env.HOODMAGIC_CREATIVE_FIXTURE_URL)return [{modelConfigId:'fixture-agent',label:'Local acceptance model',providerLabel:'Local fixture',state:'ready'}]
    return listCreativeModelChoices(()=>core.getMediaConfigurationV5Service().inspectRuntimeBindings('text'),async id=>(await projects.get('settings',`agent-tool-test-${id}`))?.value.evidence as AgentModelProbeEvidence|undefined)
  }
  const selectionBindings = new CanvasGenerationBindingResolver({
    queries: workflows.getGenerationRuntimeHost().queries,
    getAsset: async id => {
      const asset = (await core.readVideoToolData()).assetCache.items.find(item => item.id === id)
      if (!asset || asset.librarySelection?.origin === 'cloud') throw new Error('Local Canvas asset unavailable')
      return asset
    },
    // The generation preflight normalizer may persist repairs; this reader may not.
    normalizeUploadedArtifact: async (artifact, asset) => normalizeUploadedAssetArtifact(artifact, asset),
  })
  const resolveControlledOriginal = createControlledGenerationArtifactPathResolver(core.getVideoToolDataDir())
  const inputContext=createCreativeInputContext({...photoTools,...(d.editProjects?{editProjects:d.editProjects}:{}),projects,library:core.getWorkbenchLibraryService(),workflows:workflows.getWorkflowRepository(),chatText,animation,templates:core.getWorkbenchTemplateService(),
    selectedCanvasImage: (workflow, nodeId, workspaceItemId) => selectionBindings.resolveSelectedImageArtifact(workflow, nodeId,
      async (artifact, run) => artifact.locator.kind === 'controlled_local' &&
        (!run.owner || run.owner.kind === 'canvas' && run.owner.workspaceItemId === workspaceItemId && run.owner.workflowId === workflow.id && run.owner.nodeId === nodeId) &&
        Boolean(await resolveControlledOriginal(artifact))),
    storyboard:id=>core.getStoryboardRuntime().api.getStoryboardBook(id),director:id=>core.getDirectorRuntime().api.getDirectorScene(id)})
  const inputReferences=inputContext.list,previewInputReference=inputContext.preview
  const editingAgent=d.editProjects && d.editAssets && d.editMedia ? createEditingAgent({directory:core.getVideoToolDataDir(),projects:d.editProjects,assets:d.editAssets,media:d.editMedia,library:core.getWorkbenchLibraryService(),store}) : undefined
  const harness=new CreativeHarnessService({...photoTools,toolbox,independentTools:!boundProjectId,publishPhoto:photoEditor.publishForAgent.bind(photoEditor),
    pluginAgent:createCanvasPluginAgent({profile:app.getPath('userData'),projects,workflows:workflows.getWorkflowRepository()}),
    prepareProductionMedia:createProductionMediaAdapter({library:core.getWorkbenchLibraryService(),projects,host:workflows.getGenerationRuntimeHost(),animation}),
    ...(editingAgent?{editingAgent}:{}),admission,projects,directory,ports,deliveryVerifier,
    ...(boundProjectId ? {shotPorts:{projectId:boundProjectId,projects,core,workflows:workflows.getWorkflowRepository(),host:workflows.getGenerationRuntimeHost()}} : {}),
    workerDeliveryReader:{queries:workflows.getGenerationRuntimeHost().queries,directory:core.getVideoToolDataDir()},
    animation,verifyGoalTemplateOriginals:(id,version)=>core.getWorkbenchTemplateService().verifyCanvasTemplateOriginals(id,version),importAnimationAsset:input=>importAnimationLibraryAsset({animation,library:core.getWorkbenchLibraryService()},input),adoptAnimation:input=>animationAdoption.adopt(input),extensions,resolveModel,listModels,inputReferences,previewInputReference,resolveCanvasTemplateReference:inputContext.canvasTemplateReference,resolveCanvasSelection:inputContext.canvasSelection,resolveSelectedCanvasImagePin:inputContext.selectedCanvasImagePin,prepareInputContext:inputContext.prepare,prepareInputMedia:inputContext.media,importInputFiles:createCreativeInputFileImporter(core.getWorkbenchLibraryService(),inputReferences),onConversationChanged:sessionId=>{for(const window of conversationWindows)if(!window.isDestroyed())window.send('hoodmagic:creative:conversation',{sessionId});else conversationWindows.delete(window)},grants,
    exportProject:(projectId,operationId)=>archive.exportProject({projectId,operationId}),importProject:operationId=>archive.importProject({operationId}),
    runtimeCheck:runtimeStatus,
  })
  const sessionDeletion = new CreativeSessionDeletionService({ store, admission, directory, hasActiveTask,
    inspectNativeAdmissions: async (projectId, sessionId) => (await deliveryVerifier.inspectForDeletion(projectId, sessionId)).map(blocker => ({ code: blocker.code, message: blocker.detail })),
    hasSessionActivity: (projectId, sessionId) => harness.hasSessionDeletionActivity(projectId, sessionId),
    releaseSessionRuntime: (projectId, sessionId, turnIds) => harness.releaseDeletedSessionRuntime(projectId, sessionId, turnIds),
  })
  const localMcp=new LocalNativeMcpService({projects,credentials:core.getImageCredentialStore(),port:{catalog:()=>harness.nativeCatalog(),execute:(binding,input)=>harness.executeExternalTool(binding,input),inspect:(binding,id)=>harness.inspectExternalOperation(binding,id),context:binding=>harness.externalContext(binding)}})
  const continuationTimer=setInterval(()=>{void harness.tickContinuations().catch(()=>undefined)},1000);continuationTimer.unref()
  const assertSender=(event:Parameters<typeof d.trust>[0])=>{if(!d.trust(event))throw new Error('Creative IPC sender is not trusted.')}
  const stopPhoto=registerPhotoEditor(ipcMain,photoEditor,event=>assertSender(event as never))
  const stopAnimation=registerAnimationIpc(ipcMain,animation,event=>assertSender(event as never))
  const migrations = new WeakMap<Electron.WebContents, LegacyDesktop>()
  ipcMain.handle(CREATIVE_CHANNEL,async(event,request:CreativeRequest)=>{
    assertSender(event as never);conversationWindows.add(event.sender)
    try {
    if(request?.type==='legacyMigration') {
      if(domain)throw new Error('Choose legacy data from the home window.')
      let desktop = migrations.get(event.sender)
      if(!desktop) {
        desktop = new LegacyDesktop(host,core.getVideoToolDataDir(),dialog,path=>launchSelectedProject(app,host,path))
        migrations.set(event.sender,desktop)
        event.sender.once('destroyed',()=>desktop?.dispose())
      }
      return {result:await desktop.execute(request)}
    }
    if(request?.type==='projectMaterial'||request?.type==='moveTask')throw new Error('Projects cannot exchange materials or move boards.')
    if(request?.type==='projectTemplate')return {result:await projectTemplates.execute(request)}
    if(request?.type==='canvasWorker')return {result:await harness.canvasWorker(request)}
    if(request?.type==='undoPluginAdoption')return {result:await undoPluginAdoption(request,projects,workflows.getWorkflowRepository())}
    if(request?.type==='canvasPlugin'){
      const result=await toolbox.execute(request)
      if(request.action==='create' && request.localSessionId && 'pluginId' in result && result.boardId===request.boardId && result.nodeId){
        const session=await projects.session(request.localSessionId)
        const projectId=session.projectId!
        const kind=({storyboard:'storyboard',editing:'edit_project',photocraft:'photocraft',animation:'animation',director:'director_scene'} as const)[result.pluginId]
        const id=result.id
        const linkId='link-'+creativeFingerprint({projectId,kind,id})
        if(!await projects.get('link',linkId) && !creativeObjectLinks(await projects.list('link'),{kind,id}).length){
          await projects.commit('toolbox-owner-'+creativeFingerprint({projectId,kind,id}),{projectId,kind,id},[
            {kind:'link',id:linkId,projectId,expectedRevision:0,value:{objectId:id,objectKind:kind,relation:'owned',access:'write',createdBySessionId:session.id,origin:'toolbox'}}
          ],{linkId})
        }
      }
      return {result}
    }
    if(request?.type==='openCanvasAgent')return {result:await openCanvasAgent(projects,boundProjectId,request.boardId)}
    if(request?.type==='openToolAgent'){
      return {result:await openToolAgent(projects,toolbox,request.target,request.projectId,boundProjectId)}
    }
    if(request?.type==='snapshot'){
      const response=await harness.request(request)
      return response.snapshot?{snapshot:visibleSnapshot(response.snapshot,request.projectId,request.agentSessionId)}:response
    }
    if(request?.type==='storyboardPlan') {
      if(!boundProjectId)throw new Error('Storyboard plans require a project.')
      if(request.action==='delegate')return {result:await harness.delegateStoryboard(request)}
      return {result:await storyboardPlan(request,{projectId:boundProjectId,projects,core,
        workflows:workflows.getWorkflowRepository(),host:workflows.getGenerationRuntimeHost()})}
    }
    if(request?.type==='shotAssembly') {
      const {action,boardId,projectId,selectionRevision}=request
      const allowed=['type','action','projectId','boardId','sessionId','selectionRevision',...(action==='list'?[]:['command'])]
      if(!boundProjectId||projectId!==boundProjectId||!d.editProjects||!d.editAssets||!Number.isSafeInteger(selectionRevision)||
         !['list','assemble','undo'].includes(action)||Object.keys(request).some(k=>!allowed.includes(k)))throw new Error('Invalid assembly scope.')
      const repository=workflows.getWorkflowRepository()
      await resolveCanvasIntentScope(projects,repository,request)
      const shots=new ShotCandidates({projectId,projects,workflows:repository,host:workflows.getGenerationRuntimeHost(),core,
        edits:d.editProjects,assets:d.editAssets})
      if(action==='list') {
        const titles=await store.workbench({type:'creativeBoardTitles',input:{boardId}})
        return {result:await shots.list(boardId,titles)}
      }
      const {operationId,editProjectId,resultingRevision,current,duplicate}=await shots[action](boardId,request.command)
      return {result:{operationId,editProjectId,resultingRevision,current,duplicate}}
    }
    if(request?.type==='canvasPlan') {
      let result=await canvasPlans.execute(request)
      if (request.action==='list' && d.editProjects && boundProjectId && boundProjectId===result.projectId) {
        const graph=await resolveCanvasIntentScope(projects,workflows.getWorkflowRepository(),request)
        const deliveries=await boardDeliveries(core.getVideoToolDataDir(),result,graph,d.editProjects,core.getWorkbenchLibraryService())
        if(deliveries.length)result={...result,deliveries}
      }
      const history=(await projects.list('document',result.projectId)).filter(d=>d.value.documentKind===planHistory)
      if(!history.length)return {result}
      return {result:withPlanHistory(result,history,await storage.readModel.readAtomicProjection(result.workflowId))}
    }
    if(request?.type==='canvasIntent')return {result:await canvasIntents.execute(request)}
    if(request?.type==='createProjectFolder'||request?.type==='openProjectFolder'||request?.type==='reopenProjectFolder'||
       request?.type==='recentProjectFolders'||request?.type==='bindProjectFolder'||request?.type==='revealProjectFolder'){
      if(!folders)throw Error('Open folders from the home workspace.')
      return {result:await folders.request(request)}
    }
    if (request?.type === 'startLocalAssistant') {
      return { result: await startLocalAssistant(projects, workflows.getWorkflowRepository(), request, !!domain) }
    }
    if (!domain && request?.type === 'recentProjectFiles') return { result: await recentProjects(host) }
    if (!domain && request?.type === 'reopenProjectFile') return { result: await reopenProject(app, host, request.key) }
    if(request?.type==='createProjectFile'||request?.type==='openProjectFile'){
      return {result:await launchProject(app,dialog,host,request.type==='createProjectFile'?creativeName(request.title):undefined)}
    }
    if(request?.type==='saveProjectFile'||request?.type==='copyProjectFile'){
      if(!domain||!boundProjectId||request.projectId!==boundProjectId)throw new Error('Project file unavailable.')
      const input={operationId:request.operationId,projectId:boundProjectId}
      if(request.type==='saveProjectFile')return {result:await archive.saveFile({...input,destination:domain.instance.file})}
      const destination=await chooseCopyDestination(dialog,host)
      return {result:destination?await archive.saveCopy({...input,destination}):{cancelled:true}}
    }
    if(domain&&request?.type==='updateProject'&&request.lifecycle!==undefined&&request.lifecycle!=='active')throw new Error('Close the local project window instead.')
    if(request?.type==='createProject'||request?.type==='importProject'||(request?.type==='createTask'&&request.kind!=='canvas')||
      (domain&&(request?.type==='exportProject'||request?.type==='deleteProject')))throw new Error('Use a separate project file for this operation.')
    if(request?.type==='localMcpStatus'||request?.type==='localMcpConfigure'||request?.type==='localMcpCreateClient'||request?.type==='localMcpRevokeClient'||request?.type==='localMcpInspect')return {result:await localMcp.request(request)}
    if(request?.type==='artifactPresentation')return {result:await artifactPresentation(request.projectId,request.refs)}
    const sessionDeletionResponse = handleCreativeSessionDeletion(sessionDeletion, request)
    if (sessionDeletionResponse) {
      const result=await sessionDeletionResponse
      if(request.type==='deleteSession')folders?.changed(request.projectId)
      return result
    }
    if(request?.type==='projectDeletionImpact')return {result:await projectDeletion.impact(request.projectId)}
    if(request?.type==='deleteProject'){const {type:_type,...input}=request;return {result:await admission.runDeletion(request.projectId,()=>projectDeletion.delete(input))}}
    if(request?.type==='locateObject')return {result:await locateObject(request)}
    if(request?.type==='sessionTools')return {result:await sessionTools(request.projectId,request.sessionId)}
    if(request?.type==='sessionToolTarget'){
      const [current]=await sessionTools(request.projectId,request.sessionId,request)
      return {result:current?.target??null}
    }
    if(request?.type==='adoptAnimation')return {result:await animationAdoption.adopt(request.request)}
    if(request?.type==='listImportedChatHistory')return {result:await archive.listImportedChatHistory(request.workspaceItemId)}
    if(request?.type==='settings'){
      const response=await harness.request(request),value=response.result as {revision:number;settings:CreativeSettings}
      let agentModelProbe:CreativeAgentModelProbeStatus={state:'untested'}
      if(value.settings.modelId){
        const saved=await projects.get('settings',`agent-tool-test-${value.settings.modelId}`)
        try{const model=await resolveModel(value.settings);agentModelProbe=agentModelProbeStatus(saved?.value.evidence as AgentModelProbeEvidence|undefined,model.configurationFingerprint)}
        catch{agentModelProbe={state:'unavailable'}}
      }
      // Read-only status never starts a runtime, probes a model or changes the
      // selected model. Historical records stay intact and require user retest.
      return {result:{...value,agentModelProbe}}
    }
    if(request?.type==='testAgentModel'){
      const defaults=await harness.settings(),settings={...defaults.settings,...(request.modelId!==undefined?{modelId:request.modelId}:{})},model=await resolveModel(settings)
      return {result:await probeAgentModel({profileDirectory:directory,...model,saveEvidence:async evidence=>{const id=`agent-tool-test-${settings.modelId}`,prior=await projects.get('settings',id);await projects.commit(`probe-${evidence.id}`,evidence,[{kind:'settings',id,expectedRevision:prior?.revision??0,value:{evidence}}],{status:evidence.status})}})}
    }
    if(request?.type==='grantDirectory'){const selected=await dialog.showOpenDialog({title:'授权项目素材目录 / Grant project directory',properties:['openDirectory']});if(selected.canceled||!selected.filePaths[0])return {result:{cancelled:true}};return {result:await grants.grant({...request,directory:selected.filePaths[0]})}}
    if(request?.type==='directoryGrants')return {result:await grants.list(request.projectId)}
    if(request?.type==='directoryEntries')return {result:await grants.entries(request)}
    if(request?.type==='importDirectoryFiles'){if(!Array.isArray(request.relativePaths)||request.relativePaths.length<1||request.relativePaths.length>500)throw new Error('Select 1–500 granted files.');const files=[];for(const rel of request.relativePaths)files.push({kind:'path' as const,path:await grants.resolve(request.projectId,request.grantId,rel)});return {result:await core.getWorkbenchLibraryService().importGranted({operationId:request.operationId,target:{scope:{kind:'local'},folderId:null}},files)}}
    if(request?.type==='revokeDirectory')return {result:await grants.revoke(request)}
    if(request?.type==='cloudUploadPermission'){await projects.requireProject(request.projectId);const id=`cloud-upload-${request.projectId}`,prior=await projects.get('settings',id);return {result:await projects.commit(request.operationId,request,[{kind:'settings',id,projectId:request.projectId,expectedRevision:prior?.revision??0,value:{enabled:request.enabled}}],{enabled:request.enabled})}}
    if(request?.type==='saveDocument'){await projects.requireProject(request.projectId);const doc=await projects.get('document',request.documentId);if(doc?.value.kind==='decision'||doc&&doc.projectId!==request.projectId||!doc&&request.expectedRevision!==0||request.title.length>200||request.text.length>200000)throw new Error('Invalid project document.');return {result:await projects.commit(request.operationId,request,[{kind:'document',id:request.documentId,projectId:request.projectId,expectedRevision:request.expectedRevision,value:{kind:'text',...doc?.value,title:request.title,text:request.text,lastActor:'human'}}],{documentId:request.documentId,revision:request.expectedRevision+1})}}
    if(request?.type==='linkObject'){
      await projects.requireProject(request.projectId)
      if(request.objectKind==='animation')await animation.get(request.objectId)
      else if(request.objectKind==='storyboard_book')await core.getStoryboardRuntime().api.getStoryboardBook(request.objectId)
      else if(request.objectKind==='director_scene')await core.getDirectorRuntime().api.getDirectorScene(request.objectId)
      else throw new Error('Choose a supported editable object.')
      const id=`link-${creativeFingerprint({projectId:request.projectId,kind:request.objectKind,id:request.objectId})}`,prior=await projects.get('link',id),other=(await projects.list('link')).some(l=>l.value.objectId===request.objectId&&l.projectId!==request.projectId)
      return {result:await projects.commit(request.operationId,request,[{kind:'link',id,projectId:request.projectId,expectedRevision:prior?.revision??0,value:{objectId:request.objectId,objectKind:request.objectKind,relation:other?'reference':'owned',access:other?'read':'write'}}],{linkId:id})}
    }
    if(request?.type==='installSkill'){
      if(request.repository){if(!request.ref)throw new Error('A fixed repository ref is required.');return {result:await installSkillFromGitHub({operationId:request.operationId,repository:request.repository,ref:request.ref,...(request.skillSubdirectory?{skillSubdirectory:request.skillSubdirectory}:{}),stagingRoot:join(directory,'extension-downloads'),extensions,fetchImpl:(input,init)=>core.getExternalNetworkTransport().fetch(input,init,{purpose:'remote-image-download'})})}}
      let skillDirectory=request.directory;if(!skillDirectory){const selected=await dialog.showOpenDialog({title:'导入 Skill / Import Skill',properties:['openDirectory']});if(selected.canceled)return {result:{cancelled:true}};skillDirectory=selected.filePaths[0]}
      if(!skillDirectory)throw new Error('Choose a Skill directory.');return {result:await extensions.installSkill(request.operationId,skillDirectory)}
    }
    return await harness.request(request)
    } catch(error) {
      const detail=classifyAssistantError(error,request?.type==='runtimeCheck'?'runtime':'input')
      void Promise.resolve().then(()=>core.getObservabilityComposition().logger.write({level:'warn',component:'creative-assistant',event:'request_failed',errorCode:detail.code,retryable:detail.retryable,fields:{requestType:request?.type??'unknown',error}})).catch(()=>undefined)
      return {error:detail}
    }
  })
  await sessionDeletion.resumePendingCleanup()
  await animation.recover();await harness.initialize();await localMcp.initialize()
  if(folders)await records.indexExisting(folders.projectIds())
  void harness.resumeReadyQueues().catch(()=>undefined)
  return {harness,projects,animation,chatText,extensions,createFileBoard,async dispose(){clearInterval(continuationTimer);unbindOutputs?.();unbindPublisher?.();await localMcp.close();ipcMain.removeHandler(CREATIVE_CHANNEL);stopPhoto();stopAnimation();await harness.close();folderEvents?.stop();await folders?.close();await animation.dispose();releaseGenerationAdmission();releaseImageAdmission();releaseVideoAdmission()}}
}
