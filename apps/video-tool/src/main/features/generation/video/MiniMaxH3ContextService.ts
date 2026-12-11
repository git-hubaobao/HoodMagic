import {randomUUID} from 'node:crypto'
import {mkdir,rename,stat,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {buildMiniMaxH3ContextRequestBody,createMiniMaxH3ContextProvider,type OfficialVideoGenerationRequest} from '@hoodmagic/provider-adapters'
import type {ProviderHttpClient} from '@hoodmagic/video-core'
import {readBoundedRegularFile} from '../../../images/readBoundedRegularFile'
import {miniMaxH3PrivateScopeFingerprint} from './MiniMaxH3RegenerationSourceResolver'
import type {VideoProviderGatewayBinding} from './VideoProviderGateway'
import {parseH3ContextSource,type H3ContextSource,type H3ContextRequest,type H3ContextReceiptDto,type H3ContextInspectionDto} from '../../../../shared/ipc/miniMaxContext'
export type H3ContextCapture=Readonly<{binding:VideoProviderGatewayBinding;fingerprint:string;prepare():Promise<OfficialVideoGenerationRequest>}>
type Dependencies=Readonly<{dataDirectory:string;httpClient:ProviderHttpClient;capture(source:H3ContextSource):Promise<H3ContextCapture>;resolveBinding(modelConfigId:string,source:H3ContextSource):Promise<VideoProviderGatewayBinding>}>
type Row={receiptId:string;scope:string;fingerprint:string;modelConfigId:string;source:H3ContextSource;state:H3ContextReceiptDto['state'];taskId?:string;prompt?:string;usage?:H3ContextReceiptDto['usage']}
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9._:-]{1,256}$/u.test(v)
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/u.test(v)
const validBinding=(b:VideoProviderGatewayBinding)=>b.provider==='minimax'&&b.adapterId==='minimax.h3'&&b.contract==='minimax.h3.v1'&&b.config.defaultModel==='MiniMax-H3'&&b.config.transportContract===undefined
/** Independent text-only auxiliary receipt. Never creates or resubmits a video generation. */
export class MiniMaxH3ContextService{
 private rows:Row[]=[]
 private loaded:Promise<void>|undefined
 private queue:Promise<unknown>=Promise.resolve()
 private readonly provider:ReturnType<typeof createMiniMaxH3ContextProvider>
 private readonly file:string
 constructor(private readonly deps:Dependencies){this.provider=createMiniMaxH3ContextProvider(deps.httpClient);this.file=join(deps.dataDirectory,'minimax-h3-context.json')}
 private load():Promise<void>{
  this.loaded??=(async()=>{
   try{await stat(this.file)}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return;throw e}
   const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBoundedRegularFile(this.file,16*1024*1024)))
   if(data?.version!==1||!Array.isArray(data.rows)||data.rows.length>10000)throw Error('Invalid Context receipt store.')
   this.rows=data.rows.map((r:Row)=>{
    if(!r||Object.keys(r).some(k=>!['receiptId','scope','fingerprint','modelConfigId','source','state','taskId','prompt','usage'].includes(k))||!id(r.receiptId)||!hash(r.scope)||!hash(r.fingerprint)||!id(r.modelConfigId)||!['submission_unknown','queued','running','succeeded','failed','cancelled'].includes(r.state)||(r.state!=='submission_unknown'&&!id(r.taskId))||(r.taskId!==undefined&&!id(r.taskId))||(r.prompt!==undefined&&(typeof r.prompt!=='string'||!r.prompt.trim()||r.prompt.length>40000))||(r.state==='succeeded'&&!r.prompt))throw Error('Invalid Context receipt.')
    if(r.usage!==undefined&&(!r.usage||typeof r.usage!=='object'||Array.isArray(r.usage)||Object.entries(r.usage).some(([k,v])=>!['totalTokens','promptTokens','completionTokens'].includes(k)||!Number.isSafeInteger(v)||Number(v)<0)))throw Error('Invalid Context usage.')
    return{...r,source:parseH3ContextSource(r.source)}
   })
   if(new Set(this.rows.map(r=>r.receiptId)).size!==this.rows.length)throw Error('Duplicate Context receipts.')
  })();return this.loaded
 }
 private async persist(){const value=JSON.stringify({version:1,rows:this.rows});if(Buffer.byteLength(value)>16*1024*1024||this.rows.length>10000)throw Error('Context history is full.');await mkdir(this.deps.dataDirectory,{recursive:true});const temp=this.file+'.'+randomUUID()+'.tmp';await writeFile(temp,value,{encoding:'utf8',flag:'wx'});await rename(temp,this.file)}
 private dto(r:Row):H3ContextReceiptDto{return{receiptId:r.receiptId,state:r.state,...(r.prompt?{prompt:r.prompt}:{}),...(r.usage?{usage:{...r.usage}}:{})}}
 operate(request:H3ContextRequest):Promise<H3ContextInspectionDto|H3ContextReceiptDto>{
  const action=this.queue.then(async()=>{
   await this.load()
   if(request.operation==='refresh'){
    const row=this.rows.find(r=>r.receiptId===request.receiptId);if(!row)throw Error('Context receipt unavailable.')
    const binding=await this.deps.resolveBinding(row.modelConfigId,row.source)
    if(!validBinding(binding)||miniMaxH3PrivateScopeFingerprint(binding)!==row.scope)throw Error('Original Context account changed.')
    if(!row.taskId||['succeeded','failed','cancelled'].includes(row.state))return this.dto(row)
    const result=await this.provider.getTask(row.taskId,binding.config)
    const fresh=await this.deps.resolveBinding(row.modelConfigId,row.source)
    if(!validBinding(fresh)||miniMaxH3PrivateScopeFingerprint(fresh)!==row.scope)throw Error('Original Context account changed.')
    row.state=result.status
    if(result.prompt)row.prompt=result.prompt
    if(result.usage)row.usage=result.usage
    await this.persist();return this.dto(row)
   }
   const source=parseH3ContextSource(request.source),captured=await this.deps.capture(source),binding=captured.binding
   if(!validBinding(binding)||!binding.modelConfigId||!hash(captured.fingerprint))throw Error('Only an official H3 context binding is supported.')
   const scope=miniMaxH3PrivateScopeFingerprint(binding),existing=this.rows.filter(r=>r.scope===scope&&r.modelConfigId===binding.modelConfigId&&r.fingerprint===captured.fingerprint)
   if(request.operation==='inspect')return{kind:'inspection' as const,receipts:existing.map(r=>this.dto(r))}
   if(existing.length)return this.dto(existing[0]!)
   const prepared=await captured.prepare()
   buildMiniMaxH3ContextRequestBody(prepared)
   const fresh=await this.deps.resolveBinding(binding.modelConfigId,source)
   if(!validBinding(fresh)||miniMaxH3PrivateScopeFingerprint(fresh)!==scope)throw Error('Original Context account changed.')
   const row:Row={receiptId:randomUUID(),scope,fingerprint:captured.fingerprint,modelConfigId:binding.modelConfigId,source,state:'submission_unknown'}
   this.rows.push(row);await this.persist()
   const result=await this.provider.createTask(prepared,fresh.config)
   if(!id(result.taskId))throw Error('Invalid Context task ID.')
   row.taskId=result.taskId;row.state='queued';await this.persist();return this.dto(row)
  })
  this.queue=action.catch(()=>undefined);return action
 }
}
