import { useEffect, useRef, useState } from 'react'
import type { OpenAiConversationResourceApi, OpenAiConversationResourceList } from '../../../../shared/ipc/openAiConversations'
export function OpenAiConversationPicker({api,modelConfigId,value,onChange,disabled=false,chinese=true}:{
  api?:OpenAiConversationResourceApi|undefined;modelConfigId?:string|undefined;value?:string|undefined;onChange(value:string):void;disabled?:boolean;chinese?:boolean
}){
 const [available,setAvailable]=useState(false),[snapshot,setSnapshot]=useState<OpenAiConversationResourceList>(),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const epoch=useRef(0),model=useRef(modelConfigId),busyRef=useRef(false),scopeModel=useRef<string|undefined>(undefined)
 if(model.current!==modelConfigId){model.current=modelConfigId;epoch.current++;scopeModel.current=undefined;busyRef.current=false}
 useEffect(()=>{setAvailable(false);setSnapshot(undefined);setBusy(false);setError('');const captured=epoch.current
   if(api?.listOpenAiConversationModels)void api.listOpenAiConversationModels().then(models=>{if(captured===epoch.current)setAvailable(models.some(item=>item.id===modelConfigId))}).catch(()=>{})
   return()=>{epoch.current++;busyRef.current=false}
 },[api,modelConfigId])
 const current=scopeModel.current===modelConfigId?snapshot:undefined
 const read=async()=>{if(!api||!modelConfigId||busyRef.current||disabled)return;busyRef.current=true;setBusy(true);const captured=epoch.current
   try{const next=await api.listOpenAiConversations({modelConfigId});if(captured===epoch.current){scopeModel.current=modelConfigId;setSnapshot(next);setError('')}}catch{if(captured===epoch.current)setError(chinese?'远端上下文回执不可用，请检查账号配置。':'Remote context receipts are unavailable. Check the account configuration.')}finally{if(captured===epoch.current){busyRef.current=false;setBusy(false)}}
 }
 if(!available&&!value)return null
 return <fieldset disabled={disabled||busy}><legend>{chinese?'显式远端上下文':'Explicit remote context'}</legend>
   <p>{chinese?'仅官方 OpenAI Responses。选择后，下次主动生成会把本次提示词、明确选择的素材和响应保存到该远端会话，不适用 Response 的30天期限；不会自动上传本地聊天历史。':'Official OpenAI Responses only. The next manually submitted prompt, selected materials and response are retained in that remote conversation without the response-object 30-day expiry. Local chat history is not uploaded automatically.'}</p>
   <button type="button" disabled={!available} onClick={()=>void read()}>{chinese?'读取本地会话回执':'Read local context receipts'}</button>
   <label>{chinese?'远端会话':'Remote conversation'}<select value={value??''} onChange={event=>onChange(event.target.value)}><option value="">{chinese?'不使用远端会话':'Do not use remote context'}</option>
    {value&&!current?.resources.some(item=>item.receiptId===value&&item.state==='ready')?<option value={value}>{chinese?'保留的引用（需核对）':'Retained reference (verification required)'}</option>:null}
    {current?.resources.filter(item=>item.state==='ready').map(item=><option key={item.receiptId} value={item.receiptId}>{item.label}</option>)}
   </select></label>{error?<p role="alert">{error}</p>:null}
   <p>{chinese?'创建及删除入口在模型设置。账号切换不会自动替换已保存引用。':'Create or delete contexts in model settings. Changing accounts does not replace saved references.'}</p>
 </fieldset>
}
