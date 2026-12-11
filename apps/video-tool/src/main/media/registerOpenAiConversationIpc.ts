import { ipcMain } from 'electron'
import { OPENAI_CONVERSATION_IPC_CHANNELS as channels, type OpenAiConversationResourceApi } from '../../shared/ipc/openAiConversations'
import type { OpenAiConversationResourceService } from './OpenAiConversationResourceService'
export function registerOpenAiConversationIpc(service:OpenAiConversationResourceService,listModels:OpenAiConversationResourceApi['listOpenAiConversationModels']):void{
  const parse=(value:unknown,required:readonly string[],optional:readonly string[]=[]):Record<string,unknown>=>{
    if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid remote context request.')
    const row=value as Record<string,unknown>
    if(required.some(key=>!Object.hasOwn(row,key))||Object.keys(row).some(key=>!required.includes(key)&&!optional.includes(key))||
      typeof row.modelConfigId!=='string'||!row.modelConfigId.trim()||row.modelConfigId.length>256||
      required.includes('expectedScope')&&(typeof row.expectedScope!=='string'||!/^[a-f0-9]{64}$/u.test(row.expectedScope))||
      required.includes('receiptId')&&(typeof row.receiptId!=='string'||!/^[a-f0-9-]{36}$/iu.test(row.receiptId))||
      required.includes('confirmed')&&row.confirmed!==true)throw Error('Invalid remote context request.')
    return row
  }
  const guarded=async<T>(run:()=>Promise<T>):Promise<T>=>{try{return await run()}catch{throw Error('Remote context operation failed or its acceptance is unknown. Read local receipts and verify the selected OpenAI account before another operation.')}}
  ipcMain.handle(channels.models,()=>guarded(listModels))
  ipcMain.handle(channels.list,(_event,value:unknown)=>{const row=parse(value,['modelConfigId']);return guarded(()=>service.list(row.modelConfigId as string))})
  ipcMain.handle(channels.create,(_event,value:unknown)=>{
    const row=parse(value,['modelConfigId','expectedScope','requestId','purpose','label','confirmed'],['initialText'])
    return guarded(()=>service.create(row as Parameters<OpenAiConversationResourceApi['createOpenAiConversation']>[0]))
  })
  ipcMain.handle(channels.attach,(_event,value:unknown)=>{
    const row=parse(value,['modelConfigId','expectedScope','conversationId','confirmed'])
    return guarded(()=>service.attach(row as Parameters<OpenAiConversationResourceApi['attachOpenAiConversation']>[0]))
  })
  for(const action of ['refresh','update','delete'] as const)ipcMain.handle(channels[action],(_event,value:unknown)=>{
    const row=parse(value,['modelConfigId','expectedScope','receiptId',...(action==='refresh'?[]:['confirmed']),...(action==='update'?['label']:[])])
    return guarded(()=>action==='refresh'?service.refresh(row.modelConfigId as string,row.expectedScope as string,row.receiptId as string):
      action==='update'?service.update(row.modelConfigId as string,row.expectedScope as string,row.receiptId as string,row.label as string,true):
        service.deleteRemote(row.modelConfigId as string,row.expectedScope as string,row.receiptId as string,true))
  })
}
