import type { EditProjectService } from '../editProjects/EditProjectService'
import { createCreativeSessionTools } from './CreativeSessionTools'
import { resolveCreativeCanvasResult } from './CreativeCanvasResultScope'
import { creativeObjectLinks } from './CreativeObjectIdentity'
import { LocalNativeMcpService } from '../mcp/LocalNativeMcpService'
import { app, dialog, ipcMain } from 'electron'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { OPENCODE_VERSION, OPENCODE_WINDOWS_EXE_SHA256 } from './runtime/contracts'
import { classifyAssistantError } from './CreativeAssistantErrors'
import { join } from 'node:path'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import type { WorkflowRuntimeSenderTrustPolicy } from '../workflows/WorkflowRuntimeSenderTrust'
import type { registerMainCanvasGenerationIpc } from '../media/registerMainCanvasGenerationIpcComposition'
import { AnimationService } from '../animation/AnimationService'
import { createAnimationManagedAssets } from '../animation/AnimationManagedAssets'
import { registerAnimationIpc } from '../animation/registerAnimationIpc'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { CHAT_TEXT_IPC, type ChatTextRecordsApi } from '../../shared/workbench/chatText'
import { CREATIVE_CHANNEL, type CreativeAgentModelProbeStatus, type CreativeRequest, type CreativeSettings, type CreativeModelChoice } from '../../shared/creative/contracts'
import { CreativeProjectService } from './CreativeProjectService'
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
import { OpenCodeInstallation } from './runtime/OpenCodeInstallation'
import { CreativeRuntimeEnvironment } from './runtime/CreativeRuntimeEnvironment'
import type { AgentModelBinding, AgentModelTransport } from './runtime/contracts'
import { creativeFingerprint } from './CreativeStore'
import { CreativeDirectoryGrants } from './CreativeDirectoryGrants'
import { agentModelProbeStatus, isAgentModelProbeValid, probeAgentModel, type AgentModelProbeEvidence } from './runtime/AgentModelProbe'
import { agentModelConfigurationFingerprint, resolveAgentModelPolicy } from './runtime/AgentModelPolicy'
import { CreativeProjectArchive } from './CreativeProjectArchive'
import { importAnimationLibraryAsset } from '../animation/AnimationLibraryImport'
import { AnimationAdoptionService } from '../animation/AnimationAdoptionService'
import { installSkillFromGitHub } from './SkillRepositoryInstallation'
import type { createChatResultCanvasTransferRuntime } from '../workbench/canvasTransfer/ChatResultCanvasTransferRuntime'

import type { CanvasLocalMediaGateway } from '../workflows/CanvasLocalMediaGateway'

export async function createCreativeMainComposition(d:{core:MainCoreRuntime;workflows:MainWorkflowRuntime;canvas:ReturnType<typeof registerMainCanvasGenerationIpc>;trust:WorkflowRuntimeSenderTrustPolicy;chatText:ChatTextService;canvasLocalMedia?:CanvasLocalMediaGateway;editProjects?:EditProjectService;getChatResultCanvasTransfer:()=>ReturnType<typeof createChatResultCanvasTransferRuntime>}){
  const {core,workflows}=d,storage=core.getGenerationStorageRuntime(),store=storage.workbenchStore
  if(!storage.writable||!store)throw new Error('Creative workspaces require writable local storage.')
  const bundleArchivePath=app.isPackaged?join(process.resourcesPath,'creative-runtime','opencode-windows-x64.zip'):undefined
  const directory=join(core.getVideoToolDataDir(),'creative'),installation=new OpenCodeInstallation(join(directory,'environment'),(url,signal)=>core.getExternalNetworkTransport().fetch(url,{signal},{purpose:'remote-image-download'}),bundleArchivePath?{bundleArchivePath}:{})
  const environment:CreativeRuntimeEnvironment=new CreativeRuntimeEnvironment(installation,()=>harness.hasManagedRuntimeContexts())
  const hasActiveTask=createCreativeNativeTaskActivity({readData:()=>core.readVideoToolData(),listActiveRunReferences:()=>storage.store.listActiveRunReferences(),getRun:id=>workflows.getGenerationRuntimeHost().queries.getRun(id),getWorkflow:id=>workflows.getWorkflowRepository().getWorkflow(id)})
  const projects=new CreativeProjectService(store,core.getVideoToolDataStore(),hasActiveTask)
  const taskProjects=async(workspaceItemId:string)=>[...new Set((await projects.list('task')).filter(task=>task.value.workspaceItemId===workspaceItemId&&task.value.phase==='committed'&&task.projectId).map(task=>task.projectId!))]
  const canvasTask=async(workflowOwnerId:string)=>{const taskId=await projects.canvasWorkspaceItemId(workflowOwnerId);if(!taskId)throw new Error('The native Canvas task is unavailable.');return taskId}
  const admission=createCreativeProjectAdmissionBarrier({resolveGenerationProjects:async target=>{
    const source=target.kind==='retry'?target.source:target.command,owner=source.owner
    if(owner?.kind==='chat'||owner?.kind==='canvas')return taskProjects(owner.workspaceItemId)
    if(owner?.kind==='storyboard')return [...new Set((await projects.list('link')).filter(link=>link.value.objectId===owner.bookId&&link.projectId).map(link=>link.projectId!))]
    const workflow=await workflows.getWorkflowRepository().getWorkflow(source.workflowId)
    return taskProjects(await canvasTask(workflow.projectId))
  }})
  const releaseGenerationAdmission=workflows.getGenerationRuntimeHost().registerAdmissionGuard(admission.generationGuard)
  const releaseImageAdmission=core.getImageTaskCoordinator().registerCreationAdmissionGuard(({request})=>admission.acquireResolved(()=>request.origin.kind==='chat'?taskProjects(request.origin.workspaceItemId):Promise.resolve([])))
  const releaseVideoAdmission=core.getVideoTaskCoordinator().registerCreationAdmissionGuard(({origin})=>admission.acquireResolved(()=>origin.kind==='quick_generate'&&origin.conversationId?taskProjects(origin.conversationId):Promise.resolve([])))
  const chatText=d.chatText
  const grants=new CreativeDirectoryGrants(projects)
  const animation=new AnimationService({persistence:{execute:request=>store.workbench({type:'animationCall',input:request})},assets:createAnimationManagedAssets({library:core.getWorkbenchLibraryService(),store,dialog,dataDirectory:core.getVideoToolDataDir()}),directory:join(directory,'animation')})
  const extensions=new CreativeExtensions({projects,root:join(directory,'extensions'),credentials:core.getImageCredentialStore(),fetchImpl:(input,init)=>core.getExternalNetworkTransport().fetch(input,init,{purpose:'mcp'})})
  const archive=new CreativeProjectArchive({projects,core,workflows,animation,chatText,dialog})
  const animationAdoption=new AnimationAdoptionService({projects,core,workflows})
  const deliveryVerifier=createProductionCreativeDeliveryVerifier({core,workflows,projects,chatText,animation})
  const projectDeletion=new CreativeProjectDeletionService({store,hasActiveTask,inspectNativeAdmissions:projectId=>deliveryVerifier.inspectForDeletion(projectId)})
  const artifactPresentation=createCreativeArtifactPresentation({core,workflows,projects,chatText,animation})
  const locations={core,workflows,projects,chatText,...(d.editProjects?{editProjects:d.editProjects}:{})}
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
  const ports=createProductionBusinessPorts({core,workflows,projects,chatText,deliveryVerifier,canvas:d.canvas,...(d.canvasLocalMedia?{canvasLocalMedia:d.canvasLocalMedia}:{}),...(d.editProjects?{editProjects:d.editProjects}:{}),getChatResultCanvasTransfer:d.getChatResultCanvasTransfer,importGrantedFiles:async request=>{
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
  let fixtureRuntimeCheck:Promise<{installed:boolean;state:'ready'|'corrupt';version:string}>|undefined
  const runtimeStatus=async(install:boolean,action?:'check_update'|'repair')=>{
    if(process.env.HOODMAGIC_CREATIVE_FIXTURE_URL&&process.env.HOODMAGIC_OPENCODE_EXE){
      fixtureRuntimeCheck??=readFile(process.env.HOODMAGIC_OPENCODE_EXE).then(bytes=>{const valid=createHash('sha256').update(bytes).digest('hex')===OPENCODE_WINDOWS_EXE_SHA256;return {installed:valid,state:valid?'ready' as const:'corrupt' as const,version:OPENCODE_VERSION}})
      return fixtureRuntimeCheck
    }
    const state=await environment.request(install,action)
    if(state.installed&&(action==='repair'||install&&action!=='check_update'))await harness.resumeReadyQueues()
    return state
  }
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
  const inputContext=createCreativeInputContext({projects,library:core.getWorkbenchLibraryService(),workflows:workflows.getWorkflowRepository(),chatText,animation,templates:core.getWorkbenchTemplateService(),
    selectedCanvasImage: (workflow, nodeId, workspaceItemId) => selectionBindings.resolveSelectedImageArtifact(workflow, nodeId,
      async (artifact, run) => artifact.locator.kind === 'controlled_local' &&
        (!run.owner || run.owner.kind === 'canvas' && run.owner.workspaceItemId === workspaceItemId && run.owner.workflowId === workflow.id && run.owner.nodeId === nodeId) &&
        Boolean(await resolveControlledOriginal(artifact))),
    storyboard:id=>core.getStoryboardRuntime().api.getStoryboardBook(id),director:id=>core.getDirectorRuntime().api.getDirectorScene(id)})
  const inputReferences=inputContext.list,previewInputReference=inputContext.preview
  const harness=new CreativeHarnessService({admission,projects,directory,ports,deliveryVerifier,animation,verifyGoalTemplateOriginals:(id,version)=>core.getWorkbenchTemplateService().verifyCanvasTemplateOriginals(id,version),importAnimationAsset:input=>importAnimationLibraryAsset({animation,library:core.getWorkbenchLibraryService()},input),adoptAnimation:input=>animationAdoption.adopt(input),extensions,resolveModel,listModels,inputReferences,previewInputReference,resolveCanvasTemplateReference:inputContext.canvasTemplateReference,resolveCanvasSelection:inputContext.canvasSelection,resolveSelectedCanvasImagePin:inputContext.selectedCanvasImagePin,prepareInputContext:inputContext.prepare,prepareInputMedia:inputContext.media,importInputFiles:createCreativeInputFileImporter(core.getWorkbenchLibraryService(),inputReferences),onConversationChanged:sessionId=>{for(const window of conversationWindows)if(!window.isDestroyed())window.send('hoodmagic:creative:conversation',{sessionId});else conversationWindows.delete(window)},cancelRuntimeInstall:()=>environment.cancel(),grants,
    exportProject:(projectId,operationId)=>archive.exportProject({projectId,operationId}),importProject:operationId=>archive.importProject({operationId}),
    runtimeExecutable:async settings=>{if(process.env.HOODMAGIC_CREATIVE_FIXTURE_URL&&process.env.HOODMAGIC_OPENCODE_EXE)return process.env.HOODMAGIC_OPENCODE_EXE;if(settings.runtimeExecutable)throw new Error('Use the managed fixed-version runtime installation.');return environment.requireExecutable()},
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
  const stopAnimation=registerAnimationIpc(ipcMain,animation,event=>assertSender(event as never))
  const textMethods:Record<keyof ChatTextRecordsApi,((...args:never[])=>Promise<unknown>)>={getChatTextDraft:chatText.draft,saveChatTextDraft:chatText.saveDraft,listChatTextMessages:chatText.messages,getChatTextMessage:chatText.get,writeChatText:chatText.write,listChatTextVersions:chatText.versions,restoreChatTextVersion:chatText.restore,listChatTextGenerations:chatText.generations,getChatTextGeneration:chatText.generationView,cancelChatText:chatText.cancel,recoverChatText:chatText.recover}
  for(const [method,channel] of Object.entries(CHAT_TEXT_IPC))ipcMain.handle(channel,(event,...args)=>{assertSender(event as never);if(args.length!==1)throw new Error('Invalid Chat text arguments.');const input=args[0];if(input&&typeof input==='object'&&'provenance' in input)throw new Error('Chat provenance is assigned by Main.');return textMethods[method as keyof ChatTextRecordsApi](input as never)})
  ipcMain.handle(CREATIVE_CHANNEL,async(event,request:CreativeRequest)=>{
    assertSender(event as never);conversationWindows.add(event.sender)
    try {
    if(request?.type==='localMcpStatus'||request?.type==='localMcpConfigure'||request?.type==='localMcpCreateClient'||request?.type==='localMcpRevokeClient'||request?.type==='localMcpInspect')return {result:await localMcp.request(request)}
    if(request?.type==='artifactPresentation')return {result:await artifactPresentation(request.projectId,request.refs)}
    const sessionDeletionResponse = handleCreativeSessionDeletion(sessionDeletion, request)
    if (sessionDeletionResponse) return await sessionDeletionResponse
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
      const executablePath=process.env.HOODMAGIC_CREATIVE_FIXTURE_URL&&process.env.HOODMAGIC_OPENCODE_EXE?process.env.HOODMAGIC_OPENCODE_EXE:installation.executablePath
      if(!(await runtimeStatus(false)).installed)throw new Error('Install the fixed OpenCode runtime before testing the model.')
      return {result:await environment.withRuntimeUse(()=>probeAgentModel({executablePath,profileDirectory:directory,...model,saveEvidence:async evidence=>{const id=`agent-tool-test-${settings.modelId}`,prior=await projects.get('settings',id);await projects.commit(`probe-${evidence.id}`,evidence,[{kind:'settings',id,expectedRevision:prior?.revision??0,value:{evidence}}],{status:evidence.status})}}))}
    }
    if(request?.type==='grantDirectory'){const selected=await dialog.showOpenDialog({title:'授权项目素材目录 / Grant project directory',properties:['openDirectory']});if(selected.canceled||!selected.filePaths[0])return {result:{cancelled:true}};return {result:await grants.grant({...request,directory:selected.filePaths[0]})}}
    if(request?.type==='directoryGrants')return {result:await grants.list(request.projectId)}
    if(request?.type==='directoryEntries')return {result:await grants.entries(request)}
    if(request?.type==='importDirectoryFiles'){if(!Array.isArray(request.relativePaths)||request.relativePaths.length<1||request.relativePaths.length>500)throw new Error('Select 1–500 granted files.');const files=[];for(const rel of request.relativePaths)files.push({kind:'path' as const,path:await grants.resolve(request.projectId,request.grantId,rel)});return {result:await core.getWorkbenchLibraryService().importGranted({operationId:request.operationId,target:{scope:{kind:'local'},folderId:null}},files)}}
    if(request?.type==='revokeDirectory')return {result:await grants.revoke(request)}
    if(request?.type==='cloudUploadPermission'){await projects.requireProject(request.projectId);const id=`cloud-upload-${request.projectId}`,prior=await projects.get('settings',id);return {result:await projects.commit(request.operationId,request,[{kind:'settings',id,projectId:request.projectId,expectedRevision:prior?.revision??0,value:{enabled:request.enabled}}],{enabled:request.enabled})}}
    if(request?.type==='saveDocument'){await projects.requireProject(request.projectId);const doc=await projects.get('document',request.documentId);if(doc?.value.kind==='decision'||doc&&doc.projectId!==request.projectId||!doc&&request.expectedRevision!==0||request.title.length>200||request.text.length>200000)throw new Error('Invalid project document.');return {result:await projects.commit(request.operationId,request,[{kind:'document',id:request.documentId,projectId:request.projectId,expectedRevision:request.expectedRevision,value:{...doc?.value,title:request.title,text:request.text,lastActor:'human'}}],{documentId:request.documentId,revision:request.expectedRevision+1})}}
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
  // Production bootstrap prepares only the verified bundled archive. Window
  // creation is not blocked; readiness observes progress without causing it.
  if(bundleArchivePath&&!(process.env.HOODMAGIC_CREATIVE_FIXTURE_URL&&process.env.HOODMAGIC_OPENCODE_EXE))void environment.prepareStartup().then(()=>harness.resumeReadyQueues()).catch(()=>undefined)
  return {harness,projects,animation,chatText,extensions,async dispose(){clearInterval(continuationTimer);await localMcp.close();ipcMain.removeHandler(CREATIVE_CHANNEL);for(const channel of Object.values(CHAT_TEXT_IPC))ipcMain.removeHandler(channel);stopAnimation();await environment.close();await harness.close();await animation.dispose();releaseGenerationAdmission();releaseImageAdmission();releaseVideoAdmission()}}
}
