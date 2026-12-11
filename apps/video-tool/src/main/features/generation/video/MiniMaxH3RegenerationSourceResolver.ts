import {createHash} from 'node:crypto'
import {artifactBelongsToRun,generationArtifactOrigin,generationRunPurpose,type GenerationArtifact,type GenerationOwner,type GenerationRun} from '@hoodmagic/generation-core'
import {sanitizeVideoTaskAcceptedRecipe,type VideoTask,type VideoTaskAcceptedRecipe} from '@hoodmagic/video-core'
import type {MiniMaxH3RegenerationSource} from '@hoodmagic/provider-adapters'
import type {MainOnlyResolvedProviderRuntimeBinding} from '../../../media/mediaConfigurationV5Service'
import type {VideoInputMediaFacts} from '../../../assets/VideoInputMediaFacts'
import type {VideoBoundTaskPreparer} from './VideoBoundTaskPreparer'
import {resolveVideoV5GatewayBinding} from './VideoV5RuntimeBinding'
import type {VideoProviderGatewayBinding} from './VideoProviderGateway'

/** Local owned identities only. Never accepts provider IDs, URLs, prompts, or file paths. */
export type MiniMaxH3RegenerationSelection =
 | Readonly<{kind:'generation_artifact';runId:string;artifactId:string;owner:GenerationOwner}>
 | Readonly<{kind:'video_task';taskId:string;conversationId:string}>
export type MiniMaxH3OwnedOutput =
 | Readonly<{kind:'generation_artifact';run:GenerationRun;artifact:GenerationArtifact}>
 | Readonly<{kind:'video_task';task:VideoTask}>
export type MiniMaxH3ResolvedRegenerationSource = Readonly<{
 source:MiniMaxH3RegenerationSource
 binding:VideoProviderGatewayBinding
 /** Main-only key/root scope fingerprint. Persist privately and compare again before submit/reconcile. */
 scopeFingerprint:string
 output:MiniMaxH3OwnedOutput
 mediaFacts:VideoInputMediaFacts
 frozenInputs:Readonly<{kind:'generation_run';run:GenerationRun}> | Readonly<{kind:'video_task';recipe:VideoTaskAcceptedRecipe;task:VideoTask}>
}>
export type MiniMaxH3RegenerationSourceResolverDependencies=Readonly<{
 getRun(runId:string):Promise<GenerationRun|undefined>
 getArtifacts(runId:string):Promise<readonly GenerationArtifact[]>
 getLegacyTask(taskId:string):Promise<VideoTask|undefined>
 boundTasks:Pick<VideoBoundTaskPreparer,'prepare'>
 resolveRuntimeBinding(modelConfigId:string,mediaKind:'video'):Promise<MainOnlyResolvedProviderRuntimeBinding>
 /** Must use the authoritative owned-file reader, hash actual bytes and inspect MP4, without network/upload. */
 inspectOwnedOutput(output:MiniMaxH3OwnedOutput,signal?:AbortSignal):Promise<Readonly<{contentIdentity:string;mediaFacts:VideoInputMediaFacts}>>
}>
const fail=():never=>{throw Object.assign(new Error('The owned original H3 768P generation is unavailable or its binding changed.'),{code:'minimax_regeneration_source_invalid'})}
const id=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9._:-]{1,256}$/u.test(v)
const sameOwner=(a:GenerationOwner|undefined,b:GenerationOwner):boolean=>{
 if(!a||a.kind!==b.kind)return false
 if(a.kind==='canvas'&&b.kind==='canvas')return a.workspaceItemId===b.workspaceItemId&&a.workflowId===b.workflowId&&a.nodeId===b.nodeId
 if(a.kind==='chat'&&b.kind==='chat')return a.workspaceItemId===b.workspaceItemId&&a.messageId===b.messageId
 return a.kind==='storyboard'&&b.kind==='storyboard'&&a.bookId===b.bookId&&a.rowId===b.rowId&&a.columnId===b.columnId&&a.cellId===b.cellId
}
const originalModes=['text_only','first_frame','last_frame','first_last_frame','reference']
export const miniMaxH3PrivateScopeFingerprint=(binding:VideoProviderGatewayBinding):string=>{
 const root=new URL(binding.config.baseUrl)
 root.pathname=root.pathname.replace(/\/+$/u,'').replace(/\/v1$/u,'')||'/'
 return createHash('sha256').update(JSON.stringify([binding.accountScope,root.toString(),binding.config.apiKey])).digest('hex')
}
export class MiniMaxH3RegenerationSourceResolver {
 constructor(private readonly dependencies:MiniMaxH3RegenerationSourceResolverDependencies){}
 async resolve(selection:MiniMaxH3RegenerationSelection,signal?:AbortSignal):Promise<MiniMaxH3ResolvedRegenerationSource>{
  if(signal?.aborted)return fail()
  selection=structuredClone(selection)
  let output:MiniMaxH3OwnedOutput,frozenInputs:MiniMaxH3ResolvedRegenerationSource['frozenInputs']
  let modelConfigId:string,providerTaskId:string,providerConnectionId:string,providerProfileId:string,createdAt:string
  let historicBinding:VideoProviderGatewayBinding|undefined
  if(selection.kind==='generation_artifact'){
   if(!id(selection.runId)||!id(selection.artifactId))return fail()
   const foundRun=await this.dependencies.getRun(selection.runId)
   const run=foundRun?structuredClone(foundRun):undefined
   if(!run||run.id!==selection.runId||!sameOwner(run.owner,selection.owner)||run.mediaKind!=='video'||run.status!=='succeeded'||generationRunPurpose(run)!=='generation'||run.transferSource||!run.artifactIds.includes(selection.artifactId))return fail()
   const config=run.configurationSnapshot
   if(config.modelId!=='MiniMax-H3'||config.resolution!=='768p'||!originalModes.includes(String(config.generationMode))||!id(config.modelConfigId)||!id(config.providerId)||run.providerBinding?.provider!=='minimax'||!id(run.providerBinding.providerTaskId)||!id(run.providerBinding.accountScope))return fail()
   const matches=(await this.dependencies.getArtifacts(run.id)).filter(item=>item.id===selection.artifactId)
   const artifact=matches[0]?structuredClone(matches[0]):undefined
   if(matches.length!==1||!artifact||!artifactBelongsToRun(artifact,run)||generationArtifactOrigin(artifact)!=='provider_generation'||!artifact.isPrimary||artifact.availability!=='available'||artifact.locator.kind!=='controlled_local')return fail()
   const bound=await this.dependencies.boundTasks.prepare(run,signal)
   if(bound.model!=='MiniMax-H3'||bound.providerTaskId!==run.providerBinding.providerTaskId)return fail()
   historicBinding=bound.binding
   modelConfigId=config.modelConfigId;providerProfileId=config.providerId;providerTaskId=run.providerBinding.providerTaskId;providerConnectionId=run.providerBinding.accountScope;createdAt=run.acceptedAt
   output={kind:'generation_artifact',run,artifact};frozenInputs={kind:'generation_run',run}
  }else if(selection.kind==='video_task'){
   if(!id(selection.taskId)||!id(selection.conversationId))return fail()
   const foundTask=await this.dependencies.getLegacyTask(selection.taskId)
   const task=foundTask?structuredClone(foundTask):undefined
   const recipe=sanitizeVideoTaskAcceptedRecipe(task?.acceptedRecipe)
   if(!task||task.id!==selection.taskId||task.conversationId!==selection.conversationId||task.hidden||task.status!=='succeeded'||task.provider!=='minimax'||task.model!=='MiniMax-H3'||task.upstreamModel!=='MiniMax-H3'||task.adapterId!=='minimax.h3'||task.contractVersion!==1||task.providerBaseUrl!==undefined||task.protocol!==undefined||!id(task.modelConfigId)||!id(task.providerConnectionId)||!id(task.providerProfileId)||!id(task.providerTaskId)||!recipe)return fail()
   const config=recipe.configurationSnapshot
   if(config.model!=='MiniMax-H3'||config.provider!=='minimax'||config.modelConfigId!==task.modelConfigId||config.resolution!=='768p'||!originalModes.includes(String(config.generationMode))||task.mode!==config.generationMode)return fail()
   modelConfigId=task.modelConfigId;providerProfileId=task.providerProfileId;providerTaskId=task.providerTaskId;providerConnectionId=task.providerConnectionId;createdAt=task.createdAt
   output={kind:'video_task',task};frozenInputs={kind:'video_task',task,recipe}
  }else return fail()
  const runtime=await this.dependencies.resolveRuntimeBinding(modelConfigId,'video')
  if(runtime.providerDefinitionId!=='minimax'||runtime.adapterId!=='minimax.h3'||runtime.upstreamModel!=='MiniMax-H3'||runtime.providerConnectionId!==providerConnectionId||runtime.providerProfileId!==providerProfileId||runtime.modelConfigId!==modelConfigId||runtime.contractVersion!==1)return fail()
  const binding=resolveVideoV5GatewayBinding(runtime)
  if(binding.contract!=='minimax.h3.v1'||binding.config.transportContract!==undefined||binding.accountScope!==providerConnectionId||(historicBinding&&miniMaxH3PrivateScopeFingerprint(historicBinding)!==miniMaxH3PrivateScopeFingerprint(binding)))return fail()
  const inspected=await this.dependencies.inspectOwnedOutput(output,signal)
  if(signal?.aborted||!/^sha256:[a-f0-9]{64}$/u.test(inspected.contentIdentity)||(output.kind==='generation_artifact'&&inspected.contentIdentity!==output.artifact.contentIdentity)||!['video/mp4','video/quicktime'].includes(inspected.mediaFacts.mimeType)||!Number.isFinite(Date.parse(createdAt)))return fail()
  // Inspection can yield while connection credentials change. Recheck before handing an executable source to Main.
  const latest=await this.dependencies.resolveRuntimeBinding(modelConfigId,'video')
  if(signal?.aborted||latest.providerDefinitionId!=='minimax'||latest.adapterId!=='minimax.h3'||latest.upstreamModel!=='MiniMax-H3'||latest.modelConfigId!==modelConfigId||latest.providerProfileId!==providerProfileId||latest.providerConnectionId!==providerConnectionId||latest.contractVersion!==1||miniMaxH3PrivateScopeFingerprint(resolveVideoV5GatewayBinding(latest))!==miniMaxH3PrivateScopeFingerprint(binding))return fail()
  return Object.freeze({source:Object.freeze({localSourceId:output.kind==='generation_artifact'?output.run.id:output.task.id,providerTaskId,providerConnectionId,model:'MiniMax-H3',resolution:'768p',createdAt,contentIdentity:inspected.contentIdentity}),binding,scopeFingerprint:miniMaxH3PrivateScopeFingerprint(binding),output,mediaFacts:inspected.mediaFacts,frozenInputs})
 }
}
