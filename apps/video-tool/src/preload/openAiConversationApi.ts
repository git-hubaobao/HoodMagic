import type { IpcRenderer } from 'electron'
import { OPENAI_CONVERSATION_IPC_CHANNELS as channels, type OpenAiConversationResourceApi } from '../shared/ipc/openAiConversations'
export const createOpenAiConversationApi=(ipc:Pick<IpcRenderer,'invoke'>):OpenAiConversationResourceApi=>({
 listOpenAiConversationModels:()=>ipc.invoke(channels.models),
 listOpenAiConversations:request=>ipc.invoke(channels.list,request),
 createOpenAiConversation:request=>ipc.invoke(channels.create,request),
 attachOpenAiConversation:request=>ipc.invoke(channels.attach,request),
 refreshOpenAiConversation:request=>ipc.invoke(channels.refresh,request),
 updateOpenAiConversation:request=>ipc.invoke(channels.update,request),
 deleteOpenAiConversation:request=>ipc.invoke(channels.delete,request),
})
