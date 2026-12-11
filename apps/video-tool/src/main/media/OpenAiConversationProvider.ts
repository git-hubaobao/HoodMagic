import type { ProviderHttpClient } from '@hoodmagic/video-core'
export type OpenAiConversationRecord = Readonly<{ id: string; createdAt: number; metadata: Readonly<Record<string,string>> }>
const record = (value: unknown): Record<string,unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string,unknown> : {}
export const openAiConversationId = (value: unknown): string => {
  if (typeof value !== 'string' || !/^conv_[A-Za-z0-9_-]{1,192}$/u.test(value)) throw new Error('Invalid OpenAI conversation identity.')
  return value
}
export const openAiConversationRoot = (baseUrl: string): string => {
  const url=new URL(baseUrl)
  if(url.protocol!=='https:' || url.hostname!=='api.openai.com' || url.port || url.username || url.password || url.search || url.hash || !['','/','/v1','/v1/'].includes(url.pathname)) throw new Error('Remote conversations require the official OpenAI API root.')
  return url.origin+'/v1'
}
export const openAiConversationMetadata = (value: unknown): Readonly<Record<string,string>> => {
  if (!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).length>16) throw new Error('Conversation metadata supports at most 16 string fields.')
  const result:Record<string,string>={}
  for(const [key,entry] of Object.entries(value)){
    if(!key || [...key].length>64 || /[\u0000-\u001f\u007f]/u.test(key) || typeof entry!=='string' || [...entry].length>512 || /[\u0000-\u001f\u007f]/u.test(entry)) throw new Error('Invalid conversation metadata.')
    Object.defineProperty(result,key,{value:entry,enumerable:true})
  }
  return Object.freeze(result)
}
export class OpenAiConversationProvider {
  constructor(private readonly client: ProviderHttpClient){}
  private async call(root: string, headers: Readonly<Record<string,string>>, method:'POST'|'GET'|'DELETE', id?:string, body?:Record<string,unknown>):Promise<Record<string,unknown>>{
    const url=new URL(openAiConversationRoot(root)+'/conversations'+(id?'/'+encodeURIComponent(openAiConversationId(id)):''))
    const response=await this.client.request({method,url,headers:{...headers,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),
      timeoutMs:60_000,maxResponseBytes:1024*1024,expectedContent:'json',correlationId:'openai-conversation-resource'})
    if(response.status<200||response.status>=300)throw new Error('OpenAI conversation request was not successful.')
    let data:Record<string,unknown>;try{data=record(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(response.body)))}catch{throw new Error('Invalid OpenAI conversation response.')}
    return data
  }
  private decode(value: Record<string,unknown>):OpenAiConversationRecord{
    if(value.object!=='conversation'||!Number.isSafeInteger(value.created_at)||Number(value.created_at)<0)throw new Error('Invalid OpenAI conversation response.')
    return Object.freeze({id:openAiConversationId(value.id),createdAt:Number(value.created_at),metadata:openAiConversationMetadata(value.metadata??{})})
  }
  async create(root:string,headers:Readonly<Record<string,string>>,metadata:Readonly<Record<string,string>>,initialText?:string):Promise<OpenAiConversationRecord>{
    if(initialText!==undefined&&(typeof initialText!=='string'||!initialText.trim()||initialText.length>100000))throw new Error('Initial conversation text is invalid.')
    return this.decode(await this.call(root,headers,'POST',undefined,{metadata:openAiConversationMetadata(metadata),...(initialText?{items:[{type:'message',role:'user',content:initialText}]}:{})}))
  }
  async retrieve(root:string,headers:Readonly<Record<string,string>>,id:string):Promise<OpenAiConversationRecord>{
    const result=this.decode(await this.call(root,headers,'GET',id));if(result.id!==id)throw new Error('Conversation query returned another resource.');return result
  }
  async update(root:string,headers:Readonly<Record<string,string>>,id:string,metadata:Readonly<Record<string,string>>):Promise<OpenAiConversationRecord>{
    const result=this.decode(await this.call(root,headers,'POST',id,{metadata:openAiConversationMetadata(metadata)}));if(result.id!==id)throw new Error('Conversation update returned another resource.');return result
  }
  async delete(root:string,headers:Readonly<Record<string,string>>,id:string):Promise<void>{
    const result=await this.call(root,headers,'DELETE',id);if(result.id!==id||result.object!=='conversation.deleted'||result.deleted!==true)throw new Error('Conversation deletion was not confirmed.')
  }
}
