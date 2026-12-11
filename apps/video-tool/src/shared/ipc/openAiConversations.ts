export type OpenAiConversationResourceDto = Readonly<{
  receiptId:string; label:string; state:'ready'|'submission_unknown'|'deleted'|'deletion_unknown'; createdAt?:number
}>
export type OpenAiConversationResourceList = Readonly<{scope:string;resources:readonly OpenAiConversationResourceDto[]}>
export type OpenAiConversationTarget = Readonly<{modelConfigId:string;expectedScope:string;receiptId:string}>
export type OpenAiConversationResourceApi = Readonly<{
  listOpenAiConversationModels():Promise<readonly Readonly<{id:string;label:string}>[]>
  listOpenAiConversations(request:Readonly<{modelConfigId:string}>):Promise<OpenAiConversationResourceList>
  createOpenAiConversation(request:Readonly<{modelConfigId:string;expectedScope:string;requestId:string;purpose:'responses-context';label:string;initialText?:string;confirmed:true}>):Promise<OpenAiConversationResourceList>
  attachOpenAiConversation(request:Readonly<{modelConfigId:string;expectedScope:string;conversationId:string;confirmed:true}>):Promise<OpenAiConversationResourceList>
  refreshOpenAiConversation(request:OpenAiConversationTarget):Promise<OpenAiConversationResourceList>
  updateOpenAiConversation(request:OpenAiConversationTarget&Readonly<{label:string;confirmed:true}>):Promise<OpenAiConversationResourceList>
  deleteOpenAiConversation(request:OpenAiConversationTarget&Readonly<{confirmed:true}>):Promise<OpenAiConversationResourceList>
}>
export const OPENAI_CONVERSATION_IPC_CHANNELS={
  models:'video-tool:openai-conversation:models',list:'video-tool:openai-conversation:list',create:'video-tool:openai-conversation:create',
  attach:'video-tool:openai-conversation:attach',refresh:'video-tool:openai-conversation:refresh',update:'video-tool:openai-conversation:update',delete:'video-tool:openai-conversation:delete',
} as const
