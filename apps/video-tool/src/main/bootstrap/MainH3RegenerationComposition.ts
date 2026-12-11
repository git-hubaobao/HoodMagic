import {ipcMain} from 'electron'
import {realpath,stat} from 'node:fs/promises'
import {isAbsolute,relative,sep} from 'node:path'
import {generationArtifactOrigin} from '@hoodmagic/generation-core'
import {parseVideoOperationParameters,type VideoTask,type VideoContentItem} from '@hoodmagic/video-core'
import type {OfficialVideoGenerationRequest,OfficialVideoMedia} from '@hoodmagic/provider-adapters'
import type {MainCoreRuntime} from './MainCoreRuntime'
import type {MainWorkflowRuntime} from './MainWorkflowRuntime'
import type {WorkflowRuntimeSenderTrustPolicy} from '../workflows/WorkflowRuntimeSenderTrust'
import {createOfficialVideoHttpClient} from './OfficialVideoTaskService'
import {inspectVideoInputFile} from '../assets/VideoInputMediaFacts'
import {sha256LocalFile} from '../assets/LocalAssetUploadByteVerification'
import {uploadManagedMedia} from '../videos/videoOperationSourceTransport'
import {VideoBoundTaskPreparer} from '../features/generation/video/VideoBoundTaskPreparer'
import {resolveVideoV5GatewayBinding} from '../features/generation/video/VideoV5RuntimeBinding'
import {MiniMaxH3RegenerationService} from '../features/generation/video/MiniMaxH3RegenerationService'
import {MiniMaxH3RegenerationSourceResolver,type MiniMaxH3OwnedOutput,type MiniMaxH3ResolvedRegenerationSource} from '../features/generation/video/MiniMaxH3RegenerationSourceResolver'
import type {CanonicalVideoGenerationReference} from '../features/generation/video/VideoGenerationReferences'
import {MINIMAX_REGENERATION_CHANNEL,parseH3RegenerationRequest} from '../../shared/ipc/miniMaxRegeneration'
export const createMainH3RegenerationComposition=(core:MainCoreRuntime,workflows:MainWorkflowRuntime)=>{
 const host=workflows.getGenerationRuntimeHost()
 const runtime=async(id:string)=>{
  const binding=await core.getMediaConfigurationV5Service().resolveRuntimeBinding(id,'video')
  core.getProviderGenerationAdapterRegistry().assertRuntimeBinding(binding,'canvas')
  return binding
 }
 const boundTasks=new VideoBoundTaskPreparer({resolveRuntimeBinding:runtime,routingSnapshots:{getProviderTaskRoutingSnapshot:async id=>{
  const run=await host.queries.requireRun(id)
  return core.getGenerationStorageRuntime().store.transact(run.workflowId,u=>u.getProviderTaskRoutingSnapshot(id))
 }}})
 const ownedFile=async(output:MiniMaxH3OwnedOutput)=>{
  const file=output.kind==='generation_artifact'?await core.resolveVideoGenerationArtifact(output.artifact.id,output.artifact.contentIdentity):undefined
  const path=file?.filePath??(output.kind==='video_task'?output.task.localFilePath:undefined)
  if(!path)throw new Error('The original local video is unavailable.')
  const [root,actual]=await Promise.all([realpath(core.getGeneratedVideoResultsDir()),realpath(path)]),child=relative(root,actual)
  if(!child||child==='..'||child.startsWith('..'+sep)||isAbsolute(child))throw new Error('The original file is not owned.')
  const info=await stat(actual)
  if(!info.isFile()||info.size<=0||info.size>200*1024*1024)throw new Error('The original file is invalid.')
  const mediaFacts=await inspectVideoInputFile(actual,'Video'),sha256=await sha256LocalFile(actual,info.size)
  if(mediaFacts.sizeBytes!==info.size||(file&&file.sha256!==sha256))throw new Error('The original file changed.')
  return{filePath:actual,contentIdentity:'sha256:'+sha256,mediaFacts}
 }
 const sourceResolver=new MiniMaxH3RegenerationSourceResolver({
  getRun:id=>host.queries.getRun(id),getArtifacts:id=>host.queries.getArtifacts(id),
  getLegacyTask:async id=>(await core.readVideoToolData()).tasks.find(t=>t.id===id),
  boundTasks,resolveRuntimeBinding:runtime,inspectOwnedOutput:ownedFile,
 })
 const prepareOriginal=async(source:MiniMaxH3ResolvedRegenerationSource):Promise<OfficialVideoGenerationRequest>=>{
  const preparation=core.getVideoAuxiliaryPreparation()
  if(source.frozenInputs.kind==='generation_run')return (await preparation.prepareRun(source.frozenInputs.run)).request
  const {task,recipe}=source.frozenInputs,config=recipe.configurationSnapshot
  if(!task.conversationId||!config.generationMode||!config.ratio||typeof config.duration!=='number'||typeof config.generateAudio!=='boolean'||typeof recipe.inputSnapshot.prompt!=='string')throw new Error('The frozen original request is incomplete.')
  const content:VideoContentItem[]=[{type:'text',text:recipe.inputSnapshot.prompt}],providerMedia:OfficialVideoMedia[]=[]
  for(const [order,ref]of [...recipe.inputSnapshot.references].sort((a,b)=>a.order-b.order).entries()){
   if(ref.order!==order||!ref.contentHash||!ref.role)throw new Error('A frozen original reference is unavailable.')
   let resolved:{url:string;contentIdentity:string;mediaFacts:import('../assets/VideoInputMediaFacts').VideoInputMediaFacts}
   if(ref.source.kind==='video_task'){
    const owned=(await core.readVideoToolData()).tasks.find(t=>t.id===(ref.source.kind==='video_task'?ref.source.taskId:''))
    if(!owned||owned.conversationId!==task.conversationId||owned.status!=='succeeded'||ref.mediaKind!=='video')throw new Error('The original video reference owner changed.')
    const file=await ownedFile({kind:'video_task',task:owned})
    if(file.contentIdentity!=='sha256:'+ref.contentHash)throw new Error('The original reference bytes changed.')
    const transport=await uploadManagedMedia(core.objectStorageService,file.filePath,'Video',await core.readVideoToolData(),true)
    if('sha256:'+transport.contentHash!==file.contentIdentity)throw new Error('The original reference changed during preparation.')
    resolved={url:transport.url,contentIdentity:file.contentIdentity,mediaFacts:transport.facts}
   }else{
    let canonical:CanonicalVideoGenerationReference,workflowId=task.conversationId
    const common={mediaKind:ref.mediaKind,role:ref.role,contentHash:ref.contentHash,contentIdentity:'sha256:'+ref.contentHash,order}
    if(ref.source.kind==='asset')canonical={...common,kind:'asset',origin:'uploaded_asset',assetId:ref.source.assetId}
    else if(ref.source.kind==='generation_artifact'){
     const original=await host.queries.getRun(ref.source.runId),artifact=(await host.queries.getArtifacts(ref.source.runId)).find(a=>a.id===(ref.source.kind==='generation_artifact'?ref.source.artifactId:''))
     if(!original||!artifact||artifact.contentIdentity!==common.contentIdentity)throw new Error('The original generated reference changed.')
     workflowId=original.workflowId
     const origin=generationArtifactOrigin(artifact)
     if(origin!=='provider_generation'&&origin!=='transferred_generation')throw new Error('The original generated reference is not a generation.')
     canonical={...common,kind:'generation_artifact',origin,runId:original.id,artifactId:artifact.id}
    }else throw new Error('The frozen reference has no owned identity.')
    const item=await preparation.resolveReference({workflowId,providerId:source.binding.providerProfileId!,modelConfigId:source.binding.modelConfigId!,reference:canonical})
    if(!item||item.availability!=='available'||!item.mediaFacts||item.contentIdentity!==common.contentIdentity)throw new Error('The original reference is unavailable.')
    resolved={url:item.url,contentIdentity:item.contentIdentity,mediaFacts:item.mediaFacts}
   }
   if(ref.mediaKind==='image'){
    if(ref.role!=='first_frame'&&ref.role!=='last_frame'&&ref.role!=='reference_image')throw new Error('The original image role is invalid.')
    content.push({type:'image_url',image_url:{url:resolved.url},role:ref.role})
   }else if(ref.mediaKind==='video'){
    if(ref.role!=='reference_video')throw new Error('The original video role is invalid.')
    content.push({type:'video_url',video_url:{url:resolved.url},role:ref.role})
   }else{
    if(ref.role!=='reference_audio')throw new Error('The original audio role is invalid.')
    content.push({type:'audio_url',audio_url:{url:resolved.url},role:ref.role})
   }
   providerMedia.push({kind:ref.mediaKind,url:resolved.url,contentIdentity:resolved.contentIdentity,...resolved.mediaFacts})
  }
  return{...parseVideoOperationParameters(config),provider:'minimax',model:'MiniMax-H3',modelConfigId:source.binding.modelConfigId!,mode:config.generationMode,prompt:recipe.inputSnapshot.prompt,content,providerMedia,resolution:'768p',ratio:config.ratio,duration:config.duration,generateAudio:config.generateAudio,...(typeof config.watermark==='boolean'?{watermark:config.watermark}:{})}
 }
 const service=new MiniMaxH3RegenerationService({
  dataDirectory:core.getVideoToolDataDir(),httpClient:createOfficialVideoHttpClient(core.getProviderHttpFetch()),
  sourceResolver,resolveBinding:async id=>resolveVideoV5GatewayBinding(await runtime(id)),
  prepareBase:async source=>{
   const originalRequest=await prepareOriginal(source),file=await ownedFile(source.output)
   if(file.contentIdentity!==source.source.contentIdentity)throw new Error('The original output changed.')
   const transport=await uploadManagedMedia(core.objectStorageService,file.filePath,'Video',await core.readVideoToolData(),true)
   if('sha256:'+transport.contentHash!==source.source.contentIdentity)throw new Error('The original output changed during preparation.')
   return{originalRequest,baseVideo:{kind:'video',url:transport.url,contentIdentity:file.contentIdentity,...transport.facts}}
  },
  adopt:async(source,task,receipt)=>{
   if(!task.providerTaskId||task.status!=='succeeded')throw new Error('The regeneration is not complete.')
   if(source.frozenInputs.kind==='generation_run'){
    const run=await host.registerAcceptedH3Regeneration({sourceRunId:source.frozenInputs.run.id,commandId:'h3-regeneration:'+receipt.receiptId,providerTaskId:task.providerTaskId,providerConnectionId:source.binding.accountScope,modelConfigId:source.binding.modelConfigId!,upstreamModel:'MiniMax-H3',method:receipt.method,watermark:receipt.watermark})
    return{kind:'generation_run',runId:run.id,workflowId:run.workflowId,nodeId:run.nodeId}
   }
   const original=source.frozenInputs.task,recipe=source.frozenInputs.recipe
   const adopted:VideoTask={...task,id:'h3-regeneration-'+receipt.receiptId,conversationId:original.conversationId!,origin:{kind:'quick_generate',conversationId:original.conversationId!},providerProfileId:source.binding.providerProfileId!,providerConnectionId:source.binding.accountScope,adapterId:'minimax.h3',contractVersion:1,upstreamModel:'MiniMax-H3',modelConfigId:source.binding.modelConfigId!,mode:recipe.configurationSnapshot.generationMode!,prompt:recipe.inputSnapshot.prompt??'',acceptedRecipe:{...recipe,configurationSnapshot:{...recipe.configurationSnapshot,resolution:'2k',watermark:receipt.watermark}}}
   await core.getVideoTaskCoordinator().adoptAcceptedTask(adopted)
   return{kind:'video_task',taskId:adopted.id,conversationId:original.conversationId!}
  },
 })
 return service
}
export const registerMainH3Regeneration=(core:MainCoreRuntime,isTrustedRenderer:WorkflowRuntimeSenderTrustPolicy,workflows:MainWorkflowRuntime)=>{
 const service=createMainH3RegenerationComposition(core,workflows)
 ipcMain.handle(MINIMAX_REGENERATION_CHANNEL,async(event,value:unknown)=>{
  if(!isTrustedRenderer(event as never))throw new Error('Untrusted renderer.')
  try{return await service.operate(parseH3RegenerationRequest(value))}
  catch{throw new Error('原请求再生成未完成。请核对原件、原账号和接口权限；结果不明时只能查询已知任务，不要重复提交。 / Original-request regeneration is unavailable. Check the owned original and account. Never resubmit an unknown outcome.')}
 })
 return{dispose:()=>ipcMain.removeHandler(MINIMAX_REGENERATION_CHANNEL)}
}
