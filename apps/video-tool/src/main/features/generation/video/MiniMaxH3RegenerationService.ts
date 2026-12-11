import {createHash,randomUUID} from 'node:crypto'
import {mkdir,rename,stat,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {assertMiniMaxH3RegenerationBaseMedia,buildMiniMaxH3RegenerationBody,createMiniMaxH3RegenerationProvider,type MiniMaxH3RegenerationInput,type OfficialVideoGenerationRequest,type OfficialVideoMedia} from '@hoodmagic/provider-adapters'
import type {ProviderHttpClient,VideoTask} from '@hoodmagic/video-core'
import {parseH3RegenerationSelection,type H3RegenerationRequest,type H3RegenerationReceiptDto,type H3RegenerationInspectionDto,type H3RegenerationSelection,type H3RegenerationMethod} from '../../../../shared/ipc/miniMaxRegeneration'
import {readBoundedRegularFile} from '../../../images/readBoundedRegularFile'
import {miniMaxH3PrivateScopeFingerprint,type MiniMaxH3ResolvedRegenerationSource,type MiniMaxH3RegenerationSourceResolver} from './MiniMaxH3RegenerationSourceResolver'
import type {VideoProviderGatewayBinding} from './VideoProviderGateway'
type Row={receiptId:string;key:string;scope:string;selection:H3RegenerationSelection;modelConfigId:string;method:H3RegenerationMethod;watermark:boolean;sourceIdentity:string;createdAt:string;state:H3RegenerationReceiptDto['state'];providerTaskId?:string;result?:H3RegenerationReceiptDto['result']}
type Dependencies=Readonly<{
 dataDirectory:string;httpClient:ProviderHttpClient;sourceResolver:Pick<MiniMaxH3RegenerationSourceResolver,'resolve'>
 resolveBinding(modelConfigId:string):Promise<VideoProviderGatewayBinding>
 prepareBase(source:MiniMaxH3ResolvedRegenerationSource):Promise<Readonly<{originalRequest:OfficialVideoGenerationRequest;baseVideo:OfficialVideoMedia}>>
 adopt(source:MiniMaxH3ResolvedRegenerationSource,task:VideoTask,receipt:Readonly<{receiptId:string;method:H3RegenerationMethod;watermark:boolean}>):Promise<NonNullable<H3RegenerationReceiptDto['result']>>
 now?:()=>number
}>
const object=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{}
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9._:-]{1,256}$/u.test(v)
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/u.test(v)
const selectionKey=(s:H3RegenerationSelection)=>JSON.stringify(s.kind==='video_task'?['video_task',s.taskId,s.conversationId]:['generation_artifact',s.runId,s.artifactId,s.owner.workspaceItemId,s.owner.workflowId,s.owner.nodeId])
const states=['submission_unknown','queued','running','succeeded','failed']
/** A durable create-once ledger. Inspect never prepares transport; recovery only queries a known ID. */
export class MiniMaxH3RegenerationService{
 private rows:Row[]=[]
 private loaded:Promise<void>|undefined
 private queue:Promise<unknown>=Promise.resolve()
 private readonly file:string
 private readonly provider:ReturnType<typeof createMiniMaxH3RegenerationProvider>
 constructor(private readonly deps:Dependencies){this.file=join(deps.dataDirectory,'minimax-h3-regeneration.json');this.provider=createMiniMaxH3RegenerationProvider(deps.httpClient)}
 private now(){return this.deps.now?.()??Date.now()}
 private exclusive<T>(fn:()=>Promise<T>):Promise<T>{const next=this.queue.then(fn);this.queue=next.catch(()=>undefined);return next}
 private load():Promise<void>{
  this.loaded??=(async()=>{
   try{await stat(this.file)}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return;throw e}
   const doc=object(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBoundedRegularFile(this.file,4*1024*1024))))
   if(doc.version!==1||!Array.isArray(doc.rows)||doc.rows.length>10000)throw new Error('Regeneration receipt storage is invalid.')
   this.rows=doc.rows.map(value=>{
    const r=object(value),selection=parseH3RegenerationSelection(r.selection)
    if(Object.keys(r).some(k=>!['receiptId','key','scope','selection','modelConfigId','method','watermark','sourceIdentity','createdAt','state','providerTaskId','result'].includes(k))||!id(r.receiptId)||!hash(r.key)||!hash(r.scope)||!id(r.modelConfigId)||!['source_task','base_video'].includes(String(r.method))||typeof r.watermark!=='boolean'||typeof r.sourceIdentity!=='string'||!/^sha256:[a-f0-9]{64}$/u.test(r.sourceIdentity)||typeof r.createdAt!=='string'||!Number.isFinite(Date.parse(r.createdAt))||!states.includes(String(r.state))||(r.providerTaskId!==undefined&&!id(r.providerTaskId))||(r.state!=='submission_unknown'&&!id(r.providerTaskId)))throw new Error('Regeneration receipt storage is invalid.')
    if(r.result!==undefined){
     const result=object(r.result)
     if(result.kind==='video_task'?(!id(result.taskId)||!id(result.conversationId)||Object.keys(result).length!==3):result.kind==='generation_run'?(!id(result.runId)||!id(result.workflowId)||!id(result.nodeId)||Object.keys(result).length!==4):true)throw new Error('Regeneration result identity is invalid.')
    }
    return {...r,selection} as Row
   })
   if(new Set(this.rows.map(r=>r.receiptId)).size!==this.rows.length||new Set(this.rows.map(r=>r.key)).size!==this.rows.length)throw new Error('Duplicate regeneration receipts.')
  })();return this.loaded
 }
 private async persist(){const text=JSON.stringify({version:1,rows:this.rows});if(this.rows.length>10000||Buffer.byteLength(text)>4*1024*1024)throw new Error('Regeneration storage is full.');await mkdir(dirname(this.file),{recursive:true});const tmp=this.file+'.'+randomUUID()+'.tmp';await writeFile(tmp,text,{encoding:'utf8',flag:'wx'});await rename(tmp,this.file)}
 private dto(row:Row):H3RegenerationReceiptDto{return{receiptId:row.receiptId,method:row.method,state:row.state,...(row.result?{result:structuredClone(row.result)}:{})}}
 private sameSource(row:Row,source:MiniMaxH3ResolvedRegenerationSource,selection:H3RegenerationSelection){return row.scope===source.scopeFingerprint&&row.sourceIdentity===source.source.contentIdentity&&selectionKey(row.selection)===selectionKey(selection)}
 operate(request:H3RegenerationRequest):Promise<H3RegenerationReceiptDto|H3RegenerationInspectionDto>{return this.exclusive(async()=>{
  await this.load()
  if(request.operation==='refresh'){
   const row=this.rows.find(r=>r.receiptId===request.receiptId);if(!row)throw new Error('Regeneration receipt is unavailable.')
   const binding=await this.deps.resolveBinding(row.modelConfigId)
   if(binding.provider!=='minimax'||binding.adapterId!=='minimax.h3'||binding.config.defaultModel!=='MiniMax-H3'||binding.contract!=='minimax.h3.v1'||miniMaxH3PrivateScopeFingerprint(binding)!==row.scope)throw new Error('The original regeneration account changed.')
   if(!row.providerTaskId||row.result||row.state==='failed')return this.dto(row)
   const task=await this.provider.getTask(row.providerTaskId,binding.config)
   const latest=await this.deps.resolveBinding(row.modelConfigId)
   if(miniMaxH3PrivateScopeFingerprint(latest)!==row.scope)throw new Error('The original regeneration account changed.')
   row.state=task.status==='succeeded'?'succeeded':task.status==='failed'||task.status==='cancelled'?'failed':task.status==='running'?'running':'queued'
   await this.persist()
   if(task.status==='succeeded'){
    const source=await this.deps.sourceResolver.resolve(row.selection)
    if(!this.sameSource(row,source,row.selection))throw new Error('The original regeneration source changed.')
    row.result=await this.deps.adopt(source,task,{receiptId:row.receiptId,method:row.method,watermark:row.watermark})
    await this.persist()
   }
   return this.dto(row)
  }
  const selection=parseH3RegenerationSelection(request.source),source=await this.deps.sourceResolver.resolve(selection)
  let baseVideoEligible=true
  try{assertMiniMaxH3RegenerationBaseMedia(source.mediaFacts)}catch{baseVideoEligible=false}
  const age=this.now()-Date.parse(source.source.createdAt),sourceTaskEligible=age>=0&&age<7*24*60*60*1000
  const existing=this.rows.filter(row=>this.sameSource(row,source,selection))
  if(request.operation==='inspect')return{kind:'inspection',sourceTaskEligible,baseVideoEligible,receipts:existing.map(row=>this.dto(row))}
  // A previous attempt blocks both routes. Unknown outcomes must never trigger a fallback POST.
  if(existing.length)return this.dto(existing[0]!)
  if(request.method==='source_task'?!sourceTaskEligible:!baseVideoEligible)throw new Error('This regeneration method is not eligible.')
  let input:MiniMaxH3RegenerationInput
  if(request.method==='base_video')input={source:source.source,method:'base_video',watermark:request.watermark,...await this.deps.prepareBase(source)}
  else input={source:source.source,method:'source_task',watermark:request.watermark}
  buildMiniMaxH3RegenerationBody(input,source.binding.config,this.now())
  const current=await this.deps.resolveBinding(source.binding.modelConfigId!)
  if(miniMaxH3PrivateScopeFingerprint(current)!==source.scopeFingerprint)throw new Error('The original regeneration account changed.')
  const key=createHash('sha256').update(JSON.stringify([selectionKey(selection),source.source.contentIdentity,source.scopeFingerprint])).digest('hex')
  const row:Row={receiptId:randomUUID(),key,scope:source.scopeFingerprint,selection,modelConfigId:source.binding.modelConfigId!,method:request.method,watermark:request.watermark,sourceIdentity:source.source.contentIdentity,createdAt:new Date(this.now()).toISOString(),state:'submission_unknown'}
  this.rows.push(row);await this.persist()
  // Persist the unknown boundary before any provider create. Exceptions keep the tombstone.
  const task=await this.provider.createTask(input,current.config)
  if(!task.providerTaskId)throw new Error('Regeneration task ID is unavailable.')
  row.providerTaskId=task.providerTaskId;row.state='queued';await this.persist()
  return this.dto(row)
 })}
}
