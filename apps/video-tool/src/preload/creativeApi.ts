import { CREATIVE_CHANNEL, type CreativeApi } from '../shared/creative/contracts'
import { creativeBridgeError } from '../shared/creative/errorBridge'
import { ANIMATION_CHANNEL, type AnimationApi } from '../shared/animation/contracts'
import { CHAT_TEXT_IPC, type ChatTextRecordsApi } from '../shared/workbench/chatText'
export function createCreativeApi(ipc:{invoke(channel:string,...args:unknown[]):Promise<unknown>;on?(channel:string,listener:(event:unknown,value:unknown)=>void):unknown;removeListener?(channel:string,listener:(event:unknown,value:unknown)=>void):unknown}):CreativeApi&ChatTextRecordsApi&{animation:AnimationApi}{
  const animationActions:readonly (keyof AnimationApi)[]=['list','listCatalog','get','create','save','rename','duplicate','trash','restoreTrashed','deletionImpact','purge','editorLease','setProjects','versions','restore','compile','preview','readAudio','render','renders','cancel','importAsset','exportFile','environment','manageEnvironment','environmentLogs']
  const animation=Object.fromEntries(animationActions.map(action=>[action,(...args:unknown[])=>ipc.invoke(ANIMATION_CHANNEL,action,args)])) as unknown as AnimationApi
  const text=Object.fromEntries(Object.entries(CHAT_TEXT_IPC).map(([method,channel])=>[method,(...args:unknown[])=>ipc.invoke(channel,...args)])) as ChatTextRecordsApi
  return {...text,animation,creative:async request=>{
    const response=await ipc.invoke(CREATIVE_CHANNEL,request) as Awaited<ReturnType<CreativeApi['creative']>>
    if(response.error)throw creativeBridgeError(response.error)
    return response
  },onCreativeConversation:listener=>{const handle=(_event:unknown,value:unknown)=>{if(value&&typeof value==='object'&&'sessionId' in value&&typeof value.sessionId==='string')listener({sessionId:value.sessionId})};ipc.on?.('hoodmagic:creative:conversation',handle);return ()=>{ipc.removeListener?.('hoodmagic:creative:conversation',handle)}}}
}
