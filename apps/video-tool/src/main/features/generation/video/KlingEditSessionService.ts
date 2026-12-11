import {createHash,randomUUID} from 'node:crypto'
import {mkdir,stat,writeFile} from 'node:fs/promises'
import { retryAtomicJsonRename } from '../../../persistence/atomicJson'
import {join} from 'node:path'
import {VideoProviderError,assertKlingSelectionVideo,buildKlingMultiElementsBody,createKlingMultiElementsProvider,requireOfficialVideoMedia,type KlingMultiElementsSubmission,type KlingSelectionSession,type OfficialVideoGenerationRequest,type OfficialVideoMedia} from '@hoodmagic/provider-adapters'
import type {ProviderHttpClient,VideoProviderConfig,VideoTask,VideoTaskStatus} from '@hoodmagic/video-core'
import {readBoundedRegularFile} from '../../../images/readBoundedRegularFile'
import type {VideoProviderGatewayBinding} from './VideoProviderGateway'
import {parseKlingEditSessionSource,type KlingEditSessionDto,type KlingEditSessionSource,type KlingEditSessionRequest,type KlingEditSessionResult,type KlingEditPoint} from '../../../../shared/ipc/klingEditSession'
export type KlingEditCapture=Readonly<{binding:VideoProviderGatewayBinding;owner:string;sourceIdentity:string;video:OfficialVideoMedia;prepare():Promise<OfficialVideoMedia>}>
type Cache=Readonly<{key:string;mimeType:string}>
type Dependencies=Readonly<{
 dataDirectory:string;httpClient:ProviderHttpClient;capture(source:KlingEditSessionSource):Promise<KlingEditCapture>;
 resolveBinding(modelConfigId:string,surface:'chat'|'canvas'):Promise<VideoProviderGatewayBinding>;
 materialize(url:string,key:string):Promise<Cache>;readCache(cache:Cache):Promise<string>;now?:()=>number
}>
type Row={receiptId:string;modelConfigId:string;owner:string;sourceIdentity:string;scope:string;source:KlingEditSessionSource;createdAt:number;state:'ready'|'initialization_unknown'|'operation_unknown';selectionRevision:number;
 selections:{frameIndex:number;points:KlingEditPoint[]}[];session?:KlingSelectionSession;sourceCache?:Cache;previewCache?:Cache;previewUrl?:string;previewRevision?:number;
 actions:{id:string;digest:string}[];submissions:{id:string;digest:string;task?:{providerTaskId:string;status:VideoTaskStatus;createdAt:string;updatedAt:string}}[]}
const hash=(v:string)=>createHash('sha256').update(v).digest('hex')
export const klingEditScope=(config:VideoProviderConfig,account:string):string=>hash(JSON.stringify([account,new URL(config.baseUrl).href.replace(/\/+$/u,''),config.apiKey]))
const validBinding=(b:VideoProviderGatewayBinding)=>b.provider==='kling'&&b.adapterId==='kling.video'&&b.contract==='kling.video.v1'&&b.config.defaultModel==='kling-multi-elements'&&!b.config.transportContract&&b.modelConfigId&&b.accountScope
const samePoint=(a:KlingEditPoint,b:KlingEditPoint)=>a.x===b.x&&a.y===b.y
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/u.test(v)
const preparationFailure=()=>new VideoProviderError('kling_edit_preparation_invalid','The original edit session, account or source is no longer valid. No generation was submitted.')
const digestPattern=/^[a-f0-9]{64}$/u
const validCache=(v:Cache|undefined)=>v===undefined||(!!v&&/^[A-Za-z0-9_-]{1,128}\.(?:mp4|mov|webm|m4v|mkv)$/u.test(v.key)&&/^video\/[A-Za-z0-9.+-]+$/u.test(v.mimeType))
export class KlingEditSessionService{
 private rows:Row[]=[];private loaded:Promise<void>|undefined;private queue:Promise<unknown>=Promise.resolve()
 private readonly provider:ReturnType<typeof createKlingMultiElementsProvider>;private readonly file:string;private readonly now:()=>number
 constructor(private readonly deps:Dependencies){this.provider=createKlingMultiElementsProvider(deps.httpClient);this.file=join(deps.dataDirectory,'kling-edit-sessions.json');this.now=deps.now??Date.now}
 private load():Promise<void>{return this.loaded??=(async()=>{
  try{await stat(this.file)}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return;throw e}
  const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBoundedRegularFile(this.file,16*1024*1024)))
  if(data?.version!==1||!Array.isArray(data.rows)||data.rows.length>1000)throw Error('Invalid session store.')
  for(const r of data.rows as Row[]){
   if(!r||!id(r.receiptId)||typeof r.modelConfigId!=='string'||typeof r.owner!=='string'||!/^sha256:[a-f0-9]{64}$/u.test(r.sourceIdentity)||!digestPattern.test(r.scope)||!Number.isFinite(r.createdAt)||!['ready','initialization_unknown','operation_unknown'].includes(r.state)||!Number.isSafeInteger(r.selectionRevision)||r.selectionRevision<0||!Array.isArray(r.selections)||r.selections.length>10||!Array.isArray(r.actions)||r.actions.length>1000||!Array.isArray(r.submissions)||r.submissions.length>1000||!validCache(r.sourceCache)||!validCache(r.previewCache))throw Error('Invalid session store.')
   parseKlingEditSessionSource(r.source)
   if(r.state!=='initialization_unknown'&&(!r.session||!(typeof r.session.sessionId==='string'&&/^[A-Za-z0-9_-]{1,256}$/u.test(r.session.sessionId))||![24,30,60].includes(r.session.fps)||!Number.isSafeInteger(r.session.totalFrames)||r.session.totalFrames<1||r.session.totalFrames>1200))throw Error('Invalid session state.')
   if(r.selections.some(s=>!Number.isSafeInteger(s.frameIndex)||s.frameIndex<0||s.frameIndex>=(r.session?.totalFrames??0)||!Array.isArray(s.points)||s.points.length<1||s.points.length>10||s.points.some(p=>!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)||p.x<0||p.x>1||p.y<0||p.y>1))||new Set(r.selections.map(s=>s.frameIndex)).size!==r.selections.length||r.actions.some(a=>!id(a.id)||!digestPattern.test(a.digest)))throw Error('Invalid session selections.')
  }
  if(new Set(data.rows.map((r:Row)=>r.receiptId)).size!==data.rows.length)throw Error('Duplicate session receipts.')
  this.rows=data.rows
 })()}
 private async persist(){const data=JSON.stringify({version:1,rows:this.rows});if(this.rows.length>1000||Buffer.byteLength(data)>16*1024*1024)throw Error('Session history full.');await mkdir(this.deps.dataDirectory,{recursive:true});const temp=this.file+'.'+randomUUID()+'.tmp';await writeFile(temp,data,{flag:'wx',encoding:'utf8'});await retryAtomicJsonRename(temp,this.file)}
 private expired(row:Row){return this.now()>=row.createdAt+24*60*60*1000}
 private async dto(row:Row):Promise<KlingEditSessionDto>{
  const read=async(cache:Cache|undefined)=>cache?this.deps.readCache(cache).catch(()=>undefined):undefined
  const [sourcePreview,selectionPreview]=await Promise.all([read(row.sourceCache),read(row.previewCache)])
  return{receiptId:row.receiptId,state:this.expired(row)?'expired':row.state,expiresAt:new Date(row.createdAt+24*60*60*1000).toISOString(),selectionRevision:row.selectionRevision,selections:structuredClone(row.selections),
   ...(row.session?{fps:row.session.fps,totalFrames:row.session.totalFrames}:{}),...(sourcePreview?{sourcePreview}:{}),...(selectionPreview&&row.previewRevision===row.selectionRevision?{selectionPreview,previewRevision:row.previewRevision}:{})}
 }
 private async current(source:KlingEditSessionSource){const captured=await this.deps.capture(source);if(!validBinding(captured.binding)||!/^sha256:[a-f0-9]{64}$/u.test(captured.sourceIdentity)||captured.sourceIdentity!==captured.video.contentIdentity)throw Error('Invalid session source.');assertKlingSelectionVideo(captured.video);return captured}
 private assertRow(row:Row,capture:KlingEditCapture){if(row.owner!==capture.owner||row.modelConfigId!==capture.binding.modelConfigId||row.sourceIdentity!==capture.sourceIdentity||row.scope!==klingEditScope(capture.binding.config,capture.binding.accountScope))throw Error('Session source or account changed.')}
 private async recheck(row:Row,source:KlingEditSessionSource){const fresh=await this.current(source);this.assertRow(row,fresh);if(this.expired(row))throw Error('Session expired.');return fresh}
 private async cache(row:Row){
  // Explicit operations may repair a missing local cache using GET, never repeat a selection POST.
  if(row.sourceCache){try{await this.deps.readCache(row.sourceCache)}catch{delete row.sourceCache}}
  if(row.previewCache){try{await this.deps.readCache(row.previewCache)}catch{delete row.previewCache}}
  if(row.session&&!row.sourceCache){row.sourceCache=await this.deps.materialize(row.session.normalizedVideo,row.receiptId+'_source');await this.persist()}if(row.previewUrl&&!row.previewCache){row.previewCache=await this.deps.materialize(row.previewUrl,row.receiptId+'_preview_'+row.selectionRevision);await this.persist()}}
 operate(input:KlingEditSessionRequest):Promise<KlingEditSessionResult>{
  const action=this.queue.then(async()=>{
   await this.load();const source=parseKlingEditSessionSource(input.source),captured=await this.current(source),scope=klingEditScope(captured.binding.config,captured.binding.accountScope)
   if(input.operation==='inspect'||input.operation==='initialize'){
    const found=[...this.rows].reverse().find(r=>r.scope===scope&&r.modelConfigId===captured.binding.modelConfigId&&r.owner===captured.owner&&r.sourceIdentity===captured.sourceIdentity)
    if(input.operation==='inspect')return{kind:'inspection' as const,...(found?{receipt:await this.dto(found)}:{})}
    if(found&&!this.expired(found)){await this.cache(found);return this.dto(found)}
    const video=await captured.prepare();if(video.contentIdentity!==captured.sourceIdentity)throw Error('Original video changed.');assertKlingSelectionVideo(video)
    const row:Row={receiptId:randomUUID(),modelConfigId:captured.binding.modelConfigId!,owner:captured.owner,sourceIdentity:captured.sourceIdentity,scope,source,createdAt:this.now(),state:'initialization_unknown',selectionRevision:0,selections:[],actions:[],submissions:[]}
    await this.recheck(row,source);this.rows.push(row);await this.persist()
    row.session=await this.provider.initialize(video,captured.binding.config);row.state='ready';await this.persist()
    await this.recheck(row,source);await this.cache(row);return this.dto(row)
   }
   if(!('receiptId'in input))throw Error('Invalid selection action.')
   const row=this.rows.find(r=>r.receiptId===input.receiptId);if(!row)throw Error('Session unavailable.')
   this.assertRow(row,captured);if(this.expired(row))throw Error('Session expired.')
   const actionDigest=hash(JSON.stringify({...input,source:undefined})),previous=row.actions.find(a=>a.id===input.actionId)
   if(previous){if(previous.digest!==actionDigest)throw Error('Action identity changed.');await this.cache(row);return this.dto(row)}
   if(row.state!=='ready'||!row.session||input.expectedRevision!==row.selectionRevision||row.actions.length>=1000)throw Error('Selection revision unavailable.')
   const next=structuredClone(row.selections)
   if(input.operation==='add'||input.operation==='delete'){
    if(input.frameIndex>=row.session.totalFrames)throw Error('Frame outside source.')
    let selected=next.find(s=>s.frameIndex===input.frameIndex)
    if(input.operation==='add'){
     if(!selected){if(next.length>=10)throw Error('At most ten marked frames.');selected={frameIndex:input.frameIndex,points:[]};next.push(selected)}
     for(const point of input.points){if(selected.points.some(p=>samePoint(p,point)))throw Error('Point already selected.');selected.points.push(point)}
     if(selected.points.length>10)throw Error('At most ten points per frame.')
    }else{
     if(!selected||input.points.some(p=>!selected!.points.some(old=>samePoint(old,p))))throw Error('Deletion must use exact selected points.')
     selected.points=selected.points.filter(p=>!input.points.some(remove=>samePoint(p,remove)))
     if(!selected.points.length)next.splice(next.indexOf(selected),1)
    }
   }
   await this.recheck(row,source)
   row.actions.push({id:input.actionId,digest:actionDigest});row.state='operation_unknown';await this.persist()
   if(input.operation==='add'||input.operation==='delete')await this.provider.selection(input.operation,row.session.sessionId,input.frameIndex,input.points,captured.binding.config)
   else if(input.operation==='clear')await this.provider.clear(row.session.sessionId,captured.binding.config)
   else row.previewUrl=await this.provider.preview(row.session.sessionId,captured.binding.config)
   row.state='ready'
   if(input.operation==='preview'){row.previewRevision=row.selectionRevision;delete row.previewCache}
   else{row.selections=input.operation==='clear'?[]:next;row.selectionRevision++;delete row.previewRevision;delete row.previewUrl;delete row.previewCache}
   await this.persist();await this.recheck(row,source);await this.cache(row);return this.dto(row)
  });this.queue=action.catch(()=>undefined);return action
 }
 withSubmission(request:OfficialVideoGenerationRequest,config:VideoProviderConfig,submit:(proof:KlingMultiElementsSubmission)=>Promise<VideoTask>):Promise<VideoTask>{
  const action=this.queue.then(async():Promise<VideoTask>=>{
   await this.load();const settings=request.kling?.editSession,row=this.rows.find(r=>r.receiptId===settings?.receiptId)
   if(!settings||!row||!row.session||this.expired(row)||settings.selectionRevision!==row.selectionRevision||request.modelConfigId!==row.modelConfigId||request.editSessionOwner!==row.owner||!config.routingScope||klingEditScope(config,config.routingScope)!==row.scope)throw preparationFailure()
   const submissionId=request.editSessionSubmissionId
   if(!submissionId||!/^[A-Za-z0-9._:-]{1,256}$/u.test(submissionId))throw preparationFailure()
   const submissionDigest=hash(JSON.stringify({owner:row.owner,source:row.sourceIdentity,settings,prompt:request.prompt,content:request.content.filter(item=>item.type==='text'),duration:request.duration,watermark:request.watermark,media:request.providerMedia?.map(m=>({kind:m.kind,contentIdentity:m.contentIdentity}))}))
   const existing=row.submissions.find(s=>s.id===submissionId)
   if(existing){
    if(existing.digest!==submissionDigest||!existing.task)throw Error('Accepted generation outcome unknown. Never resubmit.')
    return{id:existing.task.providerTaskId,provider:'kling',model:'kling-multi-elements',mode:'edit',...existing.task}
   }
   if(row.state!=='ready'||row.submissions.length>=1000)throw Error('Session action outcome unknown.')
   const video=requireOfficialVideoMedia(request,'video');if(video.contentIdentity!==row.sourceIdentity)throw preparationFailure()
   const binding=await this.deps.resolveBinding(row.modelConfigId,row.source.kind).catch(()=>{throw preparationFailure()})
   if(!validBinding(binding)||klingEditScope(binding.config,binding.accountScope)!==row.scope)throw preparationFailure()
   const proof={sessionId:row.session.sessionId,sourceIdentity:row.sourceIdentity,selectionRevision:row.selectionRevision,selected:row.selections.length>0,previewed:row.previewRevision===row.selectionRevision&&Boolean(row.previewCache)}
   buildKlingMultiElementsBody(request,proof)
   const submission:Row['submissions'][number]={id:submissionId,digest:submissionDigest}
   row.submissions.push(submission);row.state='operation_unknown';await this.persist()
   const task=await submit(proof)
   if(!task.providerTaskId||task.provider!=='kling'||task.model!=='kling-multi-elements')throw Error('Invalid accepted generation.')
   submission.task={providerTaskId:task.providerTaskId,status:task.status,createdAt:task.createdAt,updatedAt:task.updatedAt}
   row.state='ready';await this.persist()
   const {request:_request,...safe}=task
   return safe
  });this.queue=action.catch(()=>undefined);return action
 }
}
