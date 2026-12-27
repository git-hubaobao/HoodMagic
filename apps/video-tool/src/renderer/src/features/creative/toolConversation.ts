import type { CreativeApi, CreativeMessage, CreativeToolTarget } from '../../../../shared/creative/contracts'
import type { PluginDocument } from '../../../../shared/plugins/catalog'

const pluginIds = {storyboard:'storyboard',director_scene:'director',edit_project:'editing',photocraft:'photocraft',animation:'animation'} as const
export type ToolIdentity = Pick<CreativeToolTarget,'kind'|'id'>
export function confirmedToolRevision(target:CreativeToolTarget, messages:readonly CreativeMessage[]) {
  let revision=target.revision
  for(const message of messages){
    if(message.role!=='assistant'||!message.turnId)continue
    for(const ref of message.refs??[]){
      if(ref.kind===target.kind && ref.id===target.id && ref.revision!==undefined && Number.isSafeInteger(ref.revision))
        revision=Math.max(revision,ref.revision)
    }
  }
  return revision
}
export type ToolConversation = {
  projectId: string
  sessionId: string
  target: CreativeToolTarget
  title: string
}

export async function savedTool(api:CreativeApi, work:ToolIdentity, localSessionId?:string) {
  const pluginId = pluginIds[work.kind]
  const response = await api.creative({type:'canvasPlugin',action:'read',pluginId,id:work.id,...(localSessionId?{localSessionId}:{})})
  const doc = response.result as PluginDocument | undefined
  if (response.error || !doc || doc.id!==work.id || doc.pluginId!==pluginId || !Number.isSafeInteger(doc.revision))
    throw new Error('tool_target_changed')
  return doc
}

export async function toolConversation(api:CreativeApi, work:ToolIdentity):Promise<ToolConversation> {
  const independent=api.projectFileWindow?undefined:await savedTool(api,work).catch(()=>undefined)
  let projectId:string|undefined
  let doc=independent
  if (!doc) {
    const {snapshot}=await api.creative({type:'snapshot'})
    const owners=snapshot?.links.filter(link=>link.value.relation==='owned'&&link.value.objectId===work.id&&
      (link.value.objectKind===work.kind||work.kind==='storyboard'&&link.value.objectKind==='storyboard_book'||work.kind==='director_scene'&&link.value.objectKind==='director'))
    const projects=snapshot?.projects.filter(p=>p.value.lifecycle==='active'&&(api.projectFileWindow||owners?.some(l=>l.projectId===p.id)))
    if(!snapshot||projects?.length!==1)throw new Error('tool_project_missing')
    projectId=projects[0]!.id
    const local=api.projectFileWindow?undefined:snapshot.sessions.find(s=>s.projectId===projectId&&s.value.role==='primary'&&s.value.lifecycle!=='archived')?.id
    doc=await savedTool(api,work,local)
  }
  const target={kind:work.kind,id:work.id,revision:doc.revision}
  const response=await api.creative({type:'openToolAgent',target,...(projectId?{projectId}:{})})
  const scope=response.result as {projectId?:string;sessionId?:string}|undefined
  if(response.error || !scope?.projectId || !scope.sessionId || projectId && scope.projectId!==projectId) throw new Error('tool_session_missing')
  return {projectId:scope.projectId,sessionId:scope.sessionId,title:doc.title,target}
}
