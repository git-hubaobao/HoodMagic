import { PHOTO_CHANNEL, type PhotoApi } from '../shared/photo-editor'
import { CREATIVE_CHANNEL, type CreativeApi } from '../shared/creative/contracts'
import { creativeBridgeError } from '../shared/creative/errorBridge'
import { ANIMATION_CHANNEL, type AnimationApi } from '../shared/animation/contracts'
export function createCreativeApi(ipc:{invoke(channel:string,...args:unknown[]):Promise<unknown>;on?(channel:string,listener:(event:unknown,value:unknown)=>void):unknown;removeListener?(channel:string,listener:(event:unknown,value:unknown)=>void):unknown}):CreativeApi&{animation:AnimationApi;photoEditor:PhotoApi}{
  const animationActions:readonly (keyof AnimationApi)[]=['pickSceneDirectory','list','listCatalog','get','create','save','rename','duplicate','trash','restoreTrashed','deletionImpact','purge','editorLease','setProjects','versions','restore','compile','preview','readAudio','render','renders','cancel','importAsset','exportFile','environment','manageEnvironment','environmentLogs','motionTools','installBlender','cancelBlenderInstall']
  const animation=Object.fromEntries(animationActions.map(action=>[action,(...args:unknown[])=>ipc.invoke(ANIMATION_CHANNEL,action,args)])) as unknown as AnimationApi
  const actions: (keyof PhotoApi)[] = ['fonts','catalog','trash','get','create','rename','edit','versions','importLibrary','importFile','exportFile','restore','checkout','release','collect','preview','library']
  const photoEditor = Object.fromEntries(actions.map(action => [action,(input: unknown) => ipc.invoke(PHOTO_CHANNEL,action,input)])) as unknown as PhotoApi
  return {animation,photoEditor,creative:async request=>{
    const response=await ipc.invoke(CREATIVE_CHANNEL,request) as Awaited<ReturnType<CreativeApi['creative']>>
    if(response.error)throw creativeBridgeError(response.error)
    return response
  },onCreativeConversation:listener=>{const handle=(_event:unknown,value:unknown)=>{if(value&&typeof value==='object'&&'sessionId' in value&&typeof value.sessionId==='string')listener({sessionId:value.sessionId})};ipc.on?.('hoodmagic:creative:conversation',handle);return ()=>{ipc.removeListener?.('hoodmagic:creative:conversation',handle)}}}
}
