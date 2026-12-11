import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import type { OpenAiConversationResourceApi, OpenAiConversationResourceDto, OpenAiConversationResourceList } from '../../shared/ipc/openAiConversations'
import type { MainOnlyResolvedProviderRuntimeBinding } from './mediaConfigurationV5Contracts'
import { resolveTextExecutionBinding } from '../features/generation/text/TextExecutionBinding'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import { OpenAiConversationProvider, openAiConversationId, openAiConversationMetadata, openAiConversationRoot, type OpenAiConversationRecord } from './OpenAiConversationProvider'
type Binding=MainOnlyResolvedProviderRuntimeBinding
type Row={receiptId:string;scope:string;label:string;state:OpenAiConversationResourceDto['state'];requestId?:string;conversationId?:string;createdAt?:number}
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu.test(value)
const label=(value:unknown):string=>{if(typeof value!=='string'||!value.trim()||value.length>128||/[\u0000-\u001f\u007f]/u.test(value))throw Error('Conversation label is invalid.');return value.trim()}
export const openAiConversationBinding=(binding:Binding)=>{
  if(binding.providerDefinitionId!=='openai'||binding.adapterId!=='openai.chat-completions'||binding.mediaKind!=='text'||binding.contractVersion!==1||
    resolveTextExecutionBinding(binding).capabilities.protocol!=='responses')throw Error('Select an official OpenAI Responses model.')
  const root=openAiConversationRoot(String(binding.transport?.endpoint??binding.endpointConfig.baseUrl))
  if(!binding.credentials.apiKey)throw Error('An existing OpenAI credential is required.')
  const headers=binding.transport?.headers??{Authorization:'Bearer '+binding.credentials.apiKey}
  const scope=createHash('sha256').update(JSON.stringify(['openai.conversations.v1',root,binding.providerConnectionId,binding.credentials.apiKey,Object.entries(headers).map(([key,value])=>[key.toLowerCase(),value]).sort(([a],[b])=>a!.localeCompare(b!))])).digest('hex')
  return {root,headers,scope}
}
/** Explicit remote context only. No access to local chat history, attachments or documents. */
export class OpenAiConversationResourceService{
  private rows:Row[]=[]
  private loaded:Promise<void>|undefined
  private queue:Promise<unknown>=Promise.resolve()
  private readonly tokens=new Map<string,string>()
  private readonly provider:OpenAiConversationProvider
  private readonly path:string
  constructor(private readonly options:Readonly<{dataDirectory:string;httpClient:ProviderHttpClient;resolveRuntimeBinding(modelConfigId:string):Promise<Binding>}>){
    this.provider=new OpenAiConversationProvider(options.httpClient);this.path=join(options.dataDirectory,'openai-conversation-resources.json')
  }
  private exclusive<T>(operation:()=>Promise<T>):Promise<T>{const next=this.queue.then(operation);this.queue=next.catch(()=>undefined);return next}
  private token(scope:string):string{let token=this.tokens.get(scope);if(!token){token=randomBytes(32).toString('hex');this.tokens.set(scope,token)}return token}
  private load():Promise<void>{
    this.loaded??=(async()=>{
      try{await stat(this.path)}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw Error('Remote context receipts are unavailable.')}
      let value:unknown;try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBoundedRegularFile(this.path,4*1024*1024)))}catch{throw Error('Remote context receipts are unavailable.')}
      const document=value as {version?:unknown;rows?:unknown}
      if(document?.version!==1||!Array.isArray(document.rows)||document.rows.length>5000)throw Error('Remote context receipts are invalid.')
      this.rows=document.rows.map((row:Row)=>{
        if(!row||!uuid(row.receiptId)||!/^[a-f0-9]{64}$/u.test(row.scope)||!['ready','submission_unknown','deleted','deletion_unknown'].includes(row.state)||
          row.requestId!==undefined&&!uuid(row.requestId)||row.createdAt!==undefined&&(!Number.isSafeInteger(row.createdAt)||row.createdAt<0))throw Error('Remote context receipts are invalid.')
        return {receiptId:row.receiptId,scope:row.scope,label:label(row.label),state:row.state,...(row.requestId?{requestId:row.requestId}:{}),
          ...(row.conversationId?{conversationId:openAiConversationId(row.conversationId)}:{}),...(row.createdAt!==undefined?{createdAt:row.createdAt}:{})}
      })
      if(new Set(this.rows.map(row=>row.receiptId)).size!==this.rows.length)throw Error('Duplicate remote context receipt.')
    })();return this.loaded
  }
  private async persist():Promise<void>{
    const content=JSON.stringify({version:1,rows:this.rows});if(this.rows.length>5000||Buffer.byteLength(content)>4*1024*1024)throw Error('Remote context receipt storage is full.')
    await mkdir(this.options.dataDirectory,{recursive:true});const temporary=this.path+'.'+randomUUID()+'.tmp'
    await writeFile(temporary,content,{encoding:'utf8',flag:'wx',mode:0o600});await rename(temporary,this.path)
  }
  private async binding(modelConfigId:string,expectedScope?:string){
    if(typeof modelConfigId!=='string'||!modelConfigId.trim()||modelConfigId.length>256)throw Error('Invalid model selection.')
    await this.load();const binding=await this.options.resolveRuntimeBinding(modelConfigId), context=openAiConversationBinding(binding)
    if(expectedScope!==undefined&&this.token(context.scope)!==expectedScope)throw Error('The OpenAI account changed. Reopen remote context management.')
    return {binding,...context}
  }
  private view(scope:string):OpenAiConversationResourceList{return {scope:this.token(scope),resources:this.rows.filter(row=>row.scope===scope).map(row=>({
    receiptId:row.receiptId,label:row.label,state:row.state,...(row.createdAt!==undefined?{createdAt:row.createdAt}:{})
  }))}}
  list(modelConfigId:string):Promise<OpenAiConversationResourceList>{return this.exclusive(async()=>this.view((await this.binding(modelConfigId)).scope))}
  private ingest(scope:string,record:OpenAiConversationRecord,preferred?:Row):Row{
    const existing=this.rows.find(row=>row.scope===scope&&row.conversationId===record.id)??preferred??
      this.rows.find(row=>row.scope===scope&&row.requestId===record.metadata.hoodmagic_request_id)
    if(existing?.state==='deleted'||existing?.state==='deletion_unknown')throw Error('Deleted or uncertain-deletion contexts cannot be reactivated.')
    const proposed=record.metadata.hoodmagic_label, name=typeof proposed==='string'&&proposed.trim()&&proposed.length<=128&&!/[\u0000-\u001f\u007f]/u.test(proposed)?proposed:existing?.label??'Attached remote context'
    const row:Row={...(existing??{}),receiptId:existing?.receiptId??randomUUID(),scope,label:name,state:'ready',conversationId:record.id,createdAt:record.createdAt}
    if(existing)Object.assign(existing,row);else this.rows.push(row);return existing??row
  }
  create(request:Parameters<OpenAiConversationResourceApi['createOpenAiConversation']>[0]):Promise<OpenAiConversationResourceList>{
    return this.exclusive(async()=>{
      const context=await this.binding(request.modelConfigId,request.expectedScope)
      if(request.confirmed!==true||request.purpose!=='responses-context'||!uuid(request.requestId))throw Error('Explicit remote context creation consent is required.')
      const name=label(request.label)
      if(request.initialText!==undefined&&(typeof request.initialText!=='string'||!request.initialText.trim()||request.initialText.length>100000))throw Error('Initial context text is invalid.')
      if(this.rows.some(row=>row.scope===context.scope&&row.requestId===request.requestId))return this.view(context.scope)
      const row:Row={receiptId:randomUUID(),scope:context.scope,label:name,state:'submission_unknown',requestId:request.requestId}
      this.rows.push(row);await this.persist()
      try{
        await this.binding(request.modelConfigId,request.expectedScope)
        const record=await this.provider.create(context.root,context.headers,{hoodmagic_purpose:'responses-context',hoodmagic_label:name,hoodmagic_request_id:request.requestId},request.initialText)
        // Store accepted identity even if the current account changes while the response arrives.
        this.ingest(context.scope,record,row);await this.persist();await this.binding(request.modelConfigId,request.expectedScope)
        return this.view(context.scope)
      }catch{await this.persist();throw Error('Remote context creation was not confirmed locally. Do not repeat creation; attach the known remote ID after checking OpenAI.')}
    })
  }
  attach(request:Parameters<OpenAiConversationResourceApi['attachOpenAiConversation']>[0]):Promise<OpenAiConversationResourceList>{
    return this.exclusive(async()=>{
      if(request.confirmed!==true)throw Error('Explicit remote context attachment is required.')
      const context=await this.binding(request.modelConfigId,request.expectedScope),id=openAiConversationId(request.conversationId)
      const result=await this.provider.retrieve(context.root,context.headers,id)
      await this.binding(request.modelConfigId,request.expectedScope);this.ingest(context.scope,result);await this.persist();return this.view(context.scope)
    })
  }
  refresh(modelConfigId:string,expectedScope:string,receiptId:string):Promise<OpenAiConversationResourceList>{
    return this.exclusive(async()=>{
      const context=await this.binding(modelConfigId,expectedScope),row=this.rows.find(item=>item.scope===context.scope&&item.receiptId===receiptId)
      if(!row?.conversationId||row.state!=='ready')throw Error('Remote context is unavailable; reconcile unknown creation explicitly.')
      const record=await this.provider.retrieve(context.root,context.headers,row.conversationId)
      await this.binding(modelConfigId,expectedScope);this.ingest(context.scope,record,row);await this.persist();return this.view(context.scope)
    })
  }
  update(modelConfigId:string,expectedScope:string,receiptId:string,newLabel:string,confirmed:boolean):Promise<OpenAiConversationResourceList>{
    return this.exclusive(async()=>{
      if(confirmed!==true)throw Error('Explicit metadata update is required.')
      const context=await this.binding(modelConfigId,expectedScope),row=this.rows.find(item=>item.scope===context.scope&&item.receiptId===receiptId)
      if(!row?.conversationId||row.state!=='ready')throw Error('Remote context is unavailable.')
      const name=label(newLabel),current=await this.provider.retrieve(context.root,context.headers,row.conversationId)
      const metadata=openAiConversationMetadata({...current.metadata,hoodmagic_label:name})
      await this.binding(modelConfigId,expectedScope)
      const result=await this.provider.update(context.root,context.headers,row.conversationId,metadata)
      await this.binding(modelConfigId,expectedScope);this.ingest(context.scope,result,row);await this.persist();return this.view(context.scope)
    })
  }
  deleteRemote(modelConfigId:string,expectedScope:string,receiptId:string,confirmed:boolean):Promise<OpenAiConversationResourceList>{
    return this.exclusive(async()=>{
      if(confirmed!==true)throw Error('Explicit deletion confirmation is required.')
      const context=await this.binding(modelConfigId,expectedScope),row=this.rows.find(item=>item.scope===context.scope&&item.receiptId===receiptId)
      if(!row?.conversationId||row.state!=='ready')throw Error('Remote context is unavailable.')
      row.state='deletion_unknown';await this.persist()
      try{await this.provider.delete(context.root,context.headers,row.conversationId);row.state='deleted'}catch{}
      await this.persist();return this.view(context.scope)
    })
  }
  async resolveReceipt(modelConfigId:string,receiptId:string,expected:Readonly<{providerConnectionId:string;apiKey:string;baseUrl:string;authorizationHeaders?:Readonly<Record<string,string>>}>):Promise<string>{
    if(!uuid(receiptId))throw Error('Only a local remote-context receipt can be selected.')
    const context=await this.binding(modelConfigId)
    const expectedHeaders=expected.authorizationHeaders??{Authorization:'Bearer '+expected.apiKey}
    const normalize=(headers:Readonly<Record<string,string>>)=>JSON.stringify(Object.entries(headers).map(([k,v])=>[k.toLowerCase(),v]).sort(([a],[b])=>a!.localeCompare(b!)))
    if(context.binding.providerConnectionId!==expected.providerConnectionId||context.binding.credentials.apiKey!==expected.apiKey||context.root!==openAiConversationRoot(expected.baseUrl)||normalize(context.headers)!==normalize(expectedHeaders))throw Error('Remote context account changed since this generation was frozen.')
    await this.refresh(modelConfigId,this.token(context.scope),receiptId)
    const latest=await this.binding(modelConfigId,this.token(context.scope)),row=this.rows.find(item=>item.scope===latest.scope&&item.receiptId===receiptId)
    if(!row?.conversationId||row.state!=='ready')throw Error('Remote context is unavailable.')
    return row.conversationId
  }
}
