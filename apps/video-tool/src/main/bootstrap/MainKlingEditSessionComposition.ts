import {ipcMain} from 'electron'
import {randomUUID} from 'node:crypto'
import {basename,join} from 'node:path'
import type {VideoPrimarySourceIdentity} from '@hoodmagic/video-core'
import type {OfficialVideoMedia} from '@hoodmagic/provider-adapters'
import type {MainCoreRuntime} from './MainCoreRuntime'
import type {MainWorkflowRuntime} from './MainWorkflowRuntime'
import type {WorkflowRuntimeSenderTrustPolicy} from '../workflows/WorkflowRuntimeSenderTrust'
import {createOfficialVideoHttpClient,configureOfficialKlingEditSessions} from './OfficialVideoTaskService'
import {KlingEditSessionService,type KlingEditCapture} from '../features/generation/video/KlingEditSessionService'
import {resolveVideoV5GatewayBinding} from '../features/generation/video/VideoV5RuntimeBinding'
import {parseVideoInputReference} from '../features/generation/video/VideoGenerationInputReferences'
import {inspectVideoInputFile} from '../assets/VideoInputMediaFacts'
import {sha256LocalFile} from '../assets/LocalAssetUploadByteVerification'
import {uploadManagedMedia} from '../videos/videoOperationSourceTransport'
import {VideoResultStore,mimeTypeForVideoResultPath} from '../videos/videoResultStore'
import {readBoundedRegularFile} from '../images/readBoundedRegularFile'
import {KLING_EDIT_SESSION_CHANNEL,parseKlingEditSessionRequest,type KlingEditSessionSource} from '../../shared/ipc/klingEditSession'

export const createMainKlingEditSessionComposition=(core:MainCoreRuntime,workflows:MainWorkflowRuntime)=>{
 const binding=async(modelConfigId:string,surface:'chat'|'canvas')=>{
  const runtime=await core.getMediaConfigurationV5Service().resolveRuntimeBinding(modelConfigId,'video')
  core.getProviderGenerationAdapterRegistry().assertRuntimeBinding(runtime,surface)
  if(runtime.providerDefinitionId!=='kling'||runtime.adapterId!=='kling.video'||runtime.upstreamModel!=='kling-multi-elements')throw Error('Select the official multimodal edit service.')
  return resolveVideoV5GatewayBinding(runtime)
 }
 const capture=async(source:KlingEditSessionSource):Promise<KlingEditCapture>=>{
  const data=await core.readVideoToolData()
  let modelConfigId:string,owner:string,identity:VideoPrimarySourceIdentity,expectedIdentity:string|undefined
  if(source.kind==='canvas'){
   const command=await workflows.getGenerationRuntimeHost().captureMainAuthoredVideoCommand({...source,commandId:'kling-edit:'+randomUUID()})
   if(command.configurationSnapshot.modelId!=='kling-multi-elements'||command.configurationSnapshot.generationMode!=='edit'||typeof command.configurationSnapshot.modelConfigId!=='string')throw Error('Saved edit service changed.')
   const references=Array.isArray(command.inputSnapshot.references)?command.inputSnapshot.references.map(parseVideoInputReference):[]
   const videos=references.filter(r=>r?.mediaKind==='video')
   if(videos.length!==1||!videos[0]||videos[0].kind==='workbench_content'||videos[0].kind==='storyboard_cell_content')throw Error('Choose one owned original video.')
   const video=videos[0]
   identity=video.kind==='asset'?{kind:'asset',assetId:video.assetId}:{kind:'generation_artifact',runId:video.runId,artifactId:video.artifactId}
   expectedIdentity=video.contentIdentity;modelConfigId=command.configurationSnapshot.modelConfigId;owner='canvas:'+source.workflowId+':'+source.nodeId
  }else{
   if(!data.workspaceItems.some(item=>item.kind==='chat'&&item.id===source.conversationId))throw Error('Original conversation unavailable.')
   modelConfigId=source.modelConfigId;owner='chat:'+source.conversationId;identity=source.video
  }
  const resolved=await binding(modelConfigId,source.kind)
  let path:string|undefined
  if(identity.kind==='asset'){
   const asset=data.assetCache.items.find(a=>a.id===identity.assetId)
   if(!asset||asset.assetType!=='Video'||asset.status!=='Active'||!asset.localFilePath||!asset.contentHash)throw Error('Original local video unavailable.')
   expectedIdentity??='sha256:'+asset.contentHash;path=asset.localFilePath
  }else if(identity.kind==='video_task'){
   const task=data.tasks.find(t=>t.id===identity.taskId)
   if(source.kind!=='chat'||!task||task.hidden||task.status!=='succeeded'||task.conversationId!==source.conversationId||!task.localFilePath)throw Error('Original Chat result unavailable.')
   path=task.localFilePath
  }else{
   const host=workflows.getGenerationRuntimeHost(),run=await host.queries.getRun(identity.runId)
   if(!run||run.status!=='succeeded'||!run.artifactIds.includes(identity.artifactId)||
      (source.kind==='chat'&&(run.owner?.kind!=='chat'||run.owner.workspaceItemId!==source.conversationId))||
      (source.kind==='canvas'&&run.workflowId!==source.workflowId))throw Error('Original result does not belong to this workspace.')
   const artifact=(await host.queries.getArtifacts(run.id)).find(a=>a.id===identity.artifactId&&a.mediaKind==='video'&&a.availability==='available')
   if(!artifact)throw Error('Original artifact unavailable.')
   expectedIdentity??=artifact.contentIdentity
   path=(await core.resolveVideoGenerationArtifact(artifact.id,artifact.contentIdentity))?.filePath
  }
  if(!path)throw Error('Original video unavailable.')
  const facts=await inspectVideoInputFile(path,'Video'),contentHash=await sha256LocalFile(path,facts.sizeBytes),sourceIdentity='sha256:'+contentHash
  if(expectedIdentity&&expectedIdentity!==sourceIdentity)throw Error('Original video bytes changed.')
  const width=facts.displayWidth??facts.width,height=facts.displayHeight??facts.height
  const video:OfficialVideoMedia={kind:'video',url:'',contentIdentity:sourceIdentity,...facts,...(width!==undefined?{width}:{}),...(height!==undefined?{height}:{})}
  const capturedPath=path
  return{binding:resolved,owner,sourceIdentity,video,prepare:async()=>{
   const uploaded=await uploadManagedMedia(core.objectStorageService,capturedPath,'Video',await core.readVideoToolData(),true)
   if(uploaded.contentHash!==contentHash)throw Error('Original video changed during preparation.')
   return{...video,url:uploaded.url}
  }}
 }
 const directory=join(core.getVideoToolDataDir(),'kling-edit-previews')
 const previews=new VideoResultStore({directory,networkTransport:core.getExternalNetworkTransport(),maxBytes:64*1024*1024,maxRedirects:0})
 return new KlingEditSessionService({dataDirectory:core.getVideoToolDataDir(),httpClient:createOfficialVideoHttpClient(core.getProviderHttpFetch()),capture,resolveBinding:binding,
  materialize:async(url,key)=>{const saved=await previews.persist(key,url),mimeType=mimeTypeForVideoResultPath(saved.filePath);if(!mimeType)throw Error('Invalid preview format.');return{key:basename(saved.filePath),mimeType}},
  readCache:async cache=>{if(!/^[A-Za-z0-9_-]{1,128}\.(?:mp4|mov|webm|m4v|mkv)$/u.test(cache.key))throw Error('Invalid preview.');const bytes=await readBoundedRegularFile(join(directory,cache.key),64*1024*1024);return'data:'+cache.mimeType+';base64,'+bytes.toString('base64')}
 })
}
export const registerMainKlingEditSessions=(core:MainCoreRuntime,trusted:WorkflowRuntimeSenderTrustPolicy,workflows:MainWorkflowRuntime)=>{
 const service=createMainKlingEditSessionComposition(core,workflows)
 configureOfficialKlingEditSessions((request,config,submit)=>service.withSubmission(request,config,submit))
 ipcMain.handle(KLING_EDIT_SESSION_CHANNEL,async(event,value:unknown)=>{
  if(!trusted(event as never))throw Error('Untrusted renderer.')
  try{return await service.operate(parseKlingEditSessionRequest(value))}
  catch{throw Error('选区操作未完成，请检查原素材、原账号及24小时有效期。结果不明时请勿重复提交。 / Selection action incomplete. Check the original media, account and 24-hour expiry. Never repeat an unknown submission.')}
 })
 return{dispose:()=>{ipcMain.removeHandler(KLING_EDIT_SESSION_CHANNEL);configureOfficialKlingEditSessions(undefined)}}
}
