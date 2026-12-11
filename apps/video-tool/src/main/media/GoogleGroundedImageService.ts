import { recordProviderResourceUsage } from '../usage/ProviderResourceUsage'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import type { MainOnlyResolvedProviderRuntimeBinding } from './mediaConfigurationV5Contracts'
import { decodeStrictImageBase64, validateImageBinary } from '../images/validateImageBinary'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import { groundedImageHttpsUrl, validateGroundedSearchSuggestions, type GoogleGroundedImageApi, type GoogleGroundedImageResult } from '../../shared/ipc/googleGroundedImages'

type Binding=MainOnlyResolvedProviderRuntimeBinding
type Attempt={id:string;connectionId:string;modelConfigId:string;createdAt:string;status:'submission_unknown'|'succeeded'|'failed';sequence:number;observedAt:string;pendingUsage:boolean;usage?:Record<string,number>}
type Context={id:string;owner:number;modelConfigId:string;scope:string;expiresAt:number;controller:AbortController;used:boolean;result?:{dto:GoogleGroundedImageResult;bytes:Uint8Array;mime:string;displayed:boolean;saved:boolean;links:readonly string[]}}
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu
const record=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{}
const TTL=15*60*1000
export const googleGroundedImageBinding=(binding:Binding)=>{
 if(binding.providerDefinitionId!=='google'||binding.mediaKind!=='image'||binding.adapterId!=='google.gemini-interactions'||binding.upstreamModel!=='gemini-3.1-flash-image'||binding.contractVersion!==1)throw Error('Select the reviewed official Gemini 3.1 Flash Image Interactions connection.')
 const url=new URL(String(binding.transport?.endpoint??binding.endpointConfig.baseUrl))
 if(url.protocol!=='https:'||url.hostname!=='generativelanguage.googleapis.com'||url.port||url.username||url.password||url.search||url.hash||!['','/v1beta'].includes(url.pathname.replace(/\/+$/u,'')))throw Error('The official Gemini root is required.')
 const apiKey=binding.credentials.apiKey
 if(!apiKey||/[\r\n]/u.test(apiKey))throw Error('An existing Google API credential is required.')
 const headers=binding.transport?.headers??{'x-goog-api-key':apiKey}
 const scope=createHash('sha256').update(JSON.stringify(['google.grounded-image.transient.v1',binding.providerConnectionId,apiKey,Object.entries(headers).map(([k,v])=>[k.toLowerCase(),v]).sort(([a],[b])=>a!.localeCompare(b!))])).digest('hex')
 return {scope,headers}
}
/** Content stays in memory only. This class has no task, artifact, history or project-store port. */
export class GoogleGroundedImageService{
 private readonly contexts=new Map<string,Context>()
 private readonly ownerEpoch=new Map<number,number>()
 private attempts:Attempt[]=[]
 private loaded:Promise<void>|undefined
 private writes:Promise<unknown>=Promise.resolve()
 private readonly path:string
 private readonly timer:ReturnType<typeof setInterval>
 constructor(private readonly options:Readonly<{
  dataDirectory:string;httpClient:ProviderHttpClient;resolveRuntimeBinding(id:string):Promise<Binding>
  saveImage(bytes:Uint8Array,mime:string):Promise<boolean>;openSource(url:string):Promise<void>;now?:()=>number;recordUsage?:typeof recordProviderResourceUsage
 }>){
  this.path=join(options.dataDirectory,'google-grounded-image-attempts.json')
  this.timer=setInterval(()=>this.expire(),30_000);this.timer.unref?.()
 }
 private now(){return this.options.now?.()??Date.now()}
 private expire(){for(const row of this.contexts.values())if(row.expiresAt<=this.now())this.release(row.owner,row.id)}
 dispose(){clearInterval(this.timer);for(const row of this.contexts.values())this.release(row.owner,row.id)}
 releaseOwner(owner:number){this.ownerEpoch.set(owner,(this.ownerEpoch.get(owner)??0)+1);for(const row of this.contexts.values())if(row.owner===owner)this.release(owner,row.id)}
 private load(){return this.loaded??= (async()=>{
  try{await stat(this.path);const parsed=JSON.parse((await readBoundedRegularFile(this.path,4*1024*1024)).toString('utf8')) as unknown;const root=record(parsed)
   if(root.version!==1||!Array.isArray(root.attempts)||root.attempts.length>10000)throw Error('Invalid attempt audit.')
   this.attempts=root.attempts.map(item=>{const r=record(item);if(typeof r.id!=='string'||!UUID.test(r.id)||typeof r.connectionId!=='string'||typeof r.modelConfigId!=='string'||typeof r.createdAt!=='string'||!['submission_unknown','succeeded','failed'].includes(String(r.status)))throw Error('Invalid attempt audit.');return r as Attempt})
  }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
 })()}
 private persist(){const run=this.writes.then(async()=>{await mkdir(this.options.dataDirectory,{recursive:true});const temporary=this.path+'.'+randomUUID()+'.tmp';await writeFile(temporary,JSON.stringify({version:1,attempts:this.attempts}),{encoding:'utf8',flag:'wx'});await rename(temporary,this.path)});this.writes=run.catch(()=>{});return run}
 private async flushUsage(attempt:Attempt){
  if(!attempt.pendingUsage)return
  const u=attempt.usage,tokens=u?{...(u.total_input_tokens!==undefined?{input:u.total_input_tokens}:{}),...(u.total_output_tokens!==undefined?{output:u.total_output_tokens}:{}),...(u.total_tokens!==undefined?{total:u.total_tokens}:{})}:undefined
  await (this.options.recordUsage??recordProviderResourceUsage)(this.options.dataDirectory,{id:attempt.id,operation:'google_grounded_image_generate',connectionId:attempt.connectionId,modelConfigId:attempt.modelConfigId,acceptedAt:attempt.createdAt,observedAt:attempt.observedAt,sequence:attempt.sequence,status:attempt.status,...(tokens?{reportedTokens:tokens}:{})})
  attempt.pendingUsage=false;await this.persist()
 }
 private async observeFinal(attempt:Attempt){if(attempt.status!=='submission_unknown'&&attempt.sequence===0){attempt.sequence=1;attempt.observedAt=new Date(this.now()).toISOString();attempt.pendingUsage=true}await this.persist();await this.flushUsage(attempt).catch(()=>{})}
 async prepare(owner:number,modelConfigId:string):Promise<{contextId:string}>{
  this.expire();await this.load();for(const attempt of this.attempts)await this.flushUsage(attempt).catch(()=>{});if(typeof modelConfigId!=='string'||!modelConfigId.trim()||modelConfigId.length>256)throw Error('Invalid model.')
  this.releaseOwner(owner);const epoch=this.ownerEpoch.get(owner);const binding=await this.options.resolveRuntimeBinding(modelConfigId),scope=googleGroundedImageBinding(binding).scope
  if(this.ownerEpoch.get(owner)!==epoch)throw Error('The preview selection changed.')
  const id=randomUUID();this.contexts.set(id,{id,owner,modelConfigId,scope,expiresAt:this.now()+TTL,controller:new AbortController(),used:false});return {contextId:id}
 }
 private context(owner:number,id:string){this.expire();const row=this.contexts.get(id);if(!row||row.owner!==owner)throw Error('The transient preview session has expired.');return row}
 release(owner:number,id:string){const row=this.contexts.get(id);if(!row||row.owner!==owner)return;row.controller.abort();if(row.result)row.result.bytes.fill(0);this.contexts.delete(id)}
 async generate(owner:number,input:Parameters<GoogleGroundedImageApi['generateGoogleGroundedImage']>[0]):Promise<GoogleGroundedImageResult>{
  if(input.confirmed!==true||!UUID.test(input.requestId)||typeof input.prompt!=='string'||!input.prompt.trim()||input.prompt.length>10000||!['1:1','16:9','9:16'].includes(input.aspectRatio)||!['web','images','web_and_images'].includes(input.search))throw Error('Invalid explicit grounded image request.')
  const context=this.context(owner,input.contextId)
  if(context.used)throw Error('This attempt cannot be submitted again. Its acceptance may be unknown.')
  context.used=true
  await this.load()
  if(this.attempts.some(row=>row.id===input.requestId)||this.attempts.length>=10000)throw Error('The attempt is already recorded or the local audit is full.')
  const binding=await this.options.resolveRuntimeBinding(context.modelConfigId),resolved=googleGroundedImageBinding(binding)
  if(context.scope!==resolved.scope)throw Error('The selected account changed.')
  if(this.attempts.some(row=>row.id===input.requestId)||this.attempts.length>=10000)throw Error('The attempt is already recorded or the local audit is full.')
  const attempt:Attempt={id:input.requestId,connectionId:binding.providerConnectionId,modelConfigId:context.modelConfigId,createdAt:new Date(this.now()).toISOString(),status:'submission_unknown',sequence:0,observedAt:new Date(this.now()).toISOString(),pendingUsage:true}
  this.attempts.push(attempt);await this.persist();await this.flushUsage(attempt)
  this.context(owner,context.id)
  if(googleGroundedImageBinding(await this.options.resolveRuntimeBinding(context.modelConfigId)).scope!==context.scope)throw Error('The selected account changed before submission.')
  try{
   const response=await this.options.httpClient.request({
    method:'POST',url:new URL('https://generativelanguage.googleapis.com/v1beta/interactions'),headers:{...resolved.headers,'Content-Type':'application/json'},
    body:JSON.stringify({model:'gemini-3.1-flash-image',input:input.prompt,tools:[{type:'google_search',search_types:input.search==='web'?['web_search']:input.search==='images'?['image_search']:['web_search','image_search']}],
     response_format:{type:'image',mime_type:'image/png',aspect_ratio:input.aspectRatio,image_size:'1K'},store:false}),
    correlationId:'grounded-image-'+input.requestId,expectedContent:'json',maxResponseBytes:20*1024*1024,timeoutMs:180000,signal:context.controller.signal,
   })
   if(response.status<200||response.status>=300){attempt.status='failed';throw Error('Grounded image request failed.')}
   const payload=record(JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(response.body)))
   if(payload.status==='completed')attempt.status='failed'
   const usage=record(payload.usage),safeUsage:Record<string,number>={}
   for(const key of ['total_input_tokens','total_output_tokens','total_tokens'])if(Number.isSafeInteger(usage[key])&&Number(usage[key])>=0)safeUsage[key]=Number(usage[key])
   if(Object.keys(safeUsage).length)attempt.usage=safeUsage
   if(payload.status!=='completed'||!Array.isArray(payload.steps)||payload.steps.length>100)throw Error('Grounded image output is incomplete.')
   const suggestions:string[]=[],texts:string[]=[],images:Record<string,unknown>[]=[],citations:{url:string;title:string}[]=[]
   for(const item of payload.steps){
    const step=record(item)
    if(step.type==='google_search_result'){
     if(step.is_error===true||!Array.isArray(step.result)||step.result.length>5)throw Error('Search attribution is unavailable.')
     for(const result of step.result){const html=record(result).search_suggestions;validateGroundedSearchSuggestions(html);suggestions.push(html as string)}
    }
    if(step.type==='model_output'&&Array.isArray(step.content))for(const item of step.content){
     const content=record(item)
     if(content.type==='image')images.push(content)
     if(content.type==='text'){
      if(typeof content.text!=='string'||content.text.length>50000)throw Error('Invalid grounded text.')
      texts.push(content.text)
      if(content.annotations!==undefined&&!Array.isArray(content.annotations))throw Error('Invalid grounding citations.')
      for(const item of (content.annotations as unknown[]|undefined)??[]){
       const annotation=record(item);if(annotation.type!=='url_citation')continue
       const url=groundedImageHttpsUrl(annotation.url),title=typeof annotation.title==='string'?annotation.title:url
       if(title.length>1000||citations.length>=50)throw Error('Grounding citations exceed the limit.')
       citations.push({url,title})
      }
     }
    }
   }
   if(!suggestions.length||suggestions.length>5)throw Error('Required search suggestions were not returned.')
   if(!images.length&&payload.output_image)images.push(record(payload.output_image))
   if(images.length!==1||images[0]!.mime_type!=='image/png'||typeof images[0]!.data!=='string')throw Error('Expected one grounded PNG image.')
   const binary=await validateImageBinary(decodeStrictImageBase64(images[0]!.data as string,{maxBytes:12*1024*1024}).bytes,{maxBytes:12*1024*1024,maxPixels:2_000_000,expectedMimeType:'image/png'})
   const current=this.context(owner,context.id)
   if(current!==context||googleGroundedImageBinding(await this.options.resolveRuntimeBinding(context.modelConfigId)).scope!==context.scope)throw Error('The preview account changed.')
   const suggestionsHtml=suggestions.join('\n')
   validateGroundedSearchSuggestions(suggestionsHtml)
   const dto:GoogleGroundedImageResult={resultId:randomUUID(),expiresAt:context.expiresAt,imageDataUrl:'data:image/png;base64,'+binary.bytes.toString('base64'),text:texts.join('\n'),suggestionsHtml,citations}
   context.result={dto,bytes:binary.bytes,mime:binary.mimeType,displayed:false,saved:false,links:[...validateGroundedSearchSuggestions(suggestionsHtml),...citations.map(item=>item.url)]}
   attempt.status='succeeded';await this.observeFinal(attempt);return dto
  }catch{await this.observeFinal(attempt);throw Error('Grounded preview unavailable. The request may have been accepted; do not repeat it automatically. Unsupported attribution is not modified or omitted.')}
 }
 private result(owner:number,id:string){this.expire();for(const row of this.contexts.values())if(row.owner===owner&&row.result?.dto.resultId===id)return row.result;throw Error('The transient preview has expired.')}
 acknowledge(owner:number,id:string){this.result(owner,id).displayed=true}
 async save(owner:number,id:string,confirmed:boolean){const result=this.result(owner,id);if(!confirmed||!result.displayed||result.saved)throw Error('Display the result and explicitly save it once.');result.saved=true;try{const saved=await this.options.saveImage(Uint8Array.from(result.bytes),result.mime);if(!saved)result.saved=false;return {saved}}catch{throw Error('The selected image could not be saved.')}}
 async open(owner:number,id:string,value:string){const result=this.result(owner,id),url=groundedImageHttpsUrl(value);if(!result.displayed||!result.links.includes(url))throw Error('Unrecognized grounding source.');await this.options.openSource(url)}
}
