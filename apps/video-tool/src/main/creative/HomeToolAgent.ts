import type { CreativeSession, CreativeRecord, CreativeSnapshot, CreativeToolTarget } from '../../shared/creative/contracts'
import type { NativeToolbox } from '../plugins/NativeToolbox'
import type { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'
import { KnownToolRejectionError } from './CreativeToolRejection'
import { targetPlugins, targetSchema } from './ProductionAgent'

const prefix = 'home-tool-'
export const isHomeTool = (id:string) => id.startsWith(prefix)
export function homeToolProject({kind,id}:Pick<CreativeToolTarget,'kind'|'id'>) {
  return prefix + kind + '-' + creativeFingerprint({kind,id})
}
export function checkHomeTool(projectId:string, target:CreativeToolTarget|undefined) {
  if (isHomeTool(projectId) && (!target || homeToolProject(target)!==projectId))
    throw new KnownToolRejectionError('creative_object_not_granted','Open the agent for this work before continuing.')
}

/** The binding is a conversation grant. A persistent ownership link would
 * remove an independent work from the toolbox and change its export scope. */
export function homeToolGrant(project:CreativeRecord):CreativeRecord {
  const target=targetSchema.parse(project.value.homeTool)
  checkHomeTool(project.id,target)
  return {...project,kind:'link',id:'grant-'+project.id,projectId:project.id,value:{
    objectKind:target.kind,objectId:target.id,access:'write',relation:'reference',
  }}
}

export function projectAgentSessionId(projectId:string, work:NonNullable<CreativeSession['value']['agentWork']>) {
  return 'work-agent-'+creativeFingerprint({projectId,agentWork:{kind:work.kind,id:work.id}})
}

export async function projectAgentSession(projects:CreativeProjectService, projectId:string,
  agentWork:NonNullable<CreativeSession['value']['agentWork']>, title:string, workspaceId?:string) {
  await projects.requireProject(projectId)
  const sessionId=projectAgentSessionId(projectId,agentWork)
  if(!await projects.get('session',sessionId)){
    const workspace=workspaceId??(await projects.list('workspace',projectId))[0]?.id
    if(!workspace) throw new Error('Project workspace unavailable.')
    await projects.commit('init-'+sessionId,{projectId,agentWork},[{
      kind:'session',id:sessionId,projectId,expectedRevision:0,
      value:{title,workspaceId:workspace,role:'primary',agentWork,messages:[],draft:''}
    }],{projectId,sessionId})
  }
  const session=await projects.session(sessionId)
  if(session.projectId!==projectId || session.value.role!=='primary' || session.value.lifecycle==='archived' ||
     session.value.agentWork?.id!==agentWork.id || session.value.agentWork.kind!==agentWork.kind ||
     workspaceId && session.value.workspaceId!==workspaceId) throw new Error('Work conversation unavailable.')
  return {projectId,sessionId}
}

export async function openToolAgent(projects:CreativeProjectService, toolbox:Pick<NativeToolbox,'execute'>, input:CreativeToolTarget, owner?:string, fileProject?:string) {
  const target=targetSchema.parse(input), pluginId=targetPlugins[target.kind]
  if(fileProject && owner!==fileProject || owner && /^(home-tool-|home-canvas-)/.test(owner)) throw new Error('Invalid project.')
  if(owner) await projects.requireProject(owner)
  const doc=await toolbox.execute({type:'canvasPlugin',action:'read',pluginId,id:target.id},owner)
  if (!('id' in doc) || doc.pluginId!==pluginId || doc.id!==target.id || doc.revision!==target.revision)
    throw new KnownToolRejectionError('tool_target_changed','Save and refresh the work before opening its agent.')
  if(owner) return projectAgentSession(projects,owner,{kind:target.kind,id:target.id},doc.title)
  const projectId=homeToolProject(target), workspaceId='workspace-'+projectId, sessionId='session-'+projectId
  if (!await projects.get('project',projectId)) {
    const title=doc.title.slice(0,180)
    await projects.commit('init-'+projectId,{projectId},[
      {kind:'project',id:projectId,expectedRevision:0,value:{title,creationMode:'chat',lifecycle:'active',brief:'',homeTool:target}},
      {kind:'workspace',id:workspaceId,projectId,expectedRevision:0,value:{runtimeKind:'hoodmagic',runtimeProfileRevision:1,contextRevision:1}},
      {kind:'session',id:sessionId,projectId,expectedRevision:0,value:{title,workspaceId,role:'primary',messages:[],draft:''}},
    ],{projectId,sessionId})
  }
  const project=await projects.requireProject(projectId), session=await projects.session(sessionId)
  homeToolGrant(project)
  if(session.projectId!==projectId || session.value.workspaceId!==workspaceId || session.value.role!=='primary' || session.value.lifecycle==='archived')
    throw new Error('Tool conversation unavailable.')
  return {projectId,sessionId}
}

/** Independent tool and Canvas sessions are read by explicit scope only. */
export function visibleSnapshot(snapshot:CreativeSnapshot, projectId?:string, agentSessionId?:string):CreativeSnapshot {
  const internal=(id:string) => isHomeTool(id) || id.startsWith('home-canvas-')
  const visible=(id:string) => projectId && internal(projectId) ? id===projectId : !internal(id)
  const keep=(record:{projectId?:string|undefined})=>visible(record.projectId??'')
  const privateIds=new Set(snapshot.sessions.filter(s=>s.value.agentWork).map(s=>s.id))
  const show=(id:unknown)=>typeof id!=='string'||(agentSessionId ? id===agentSessionId : !privateIds.has(id))
  return {...snapshot,projects:snapshot.projects.filter(p=>visible(p.id)),sessions:snapshot.sessions.filter(s=>keep(s)&&show(s.id)),
    tasks:snapshot.tasks.filter(keep),documents:snapshot.documents.filter(keep),work:snapshot.work.filter(w=>keep(w)&&show(w.value.sessionId)),
    links:snapshot.links.filter(keep),events:snapshot.events.filter(e=>keep(e)&&show(e.sessionId))}
}

/** A write can be durable while its reply is still streaming. Allow such receipts
 * at enqueue only. Dispatch checks the same chain again after the turns finish. */
export async function queuedToolTarget(projects:CreativeProjectService, session:CreativeSession,
  target:CreativeToolTarget, predecessorIds:readonly string[], stage:'enqueue'|'dispatch') {
  const projectId=session.projectId!
  const binding=session.value.agentWork
  if(!isHomeTool(projectId) && (binding?.kind!==target.kind || binding.id!==target.id)) return target
  checkHomeTool(projectId,target)
  let revision=target.revision
  for(const id of predecessorIds){
    const turn=await projects.get('operation',id)
    if(!turn || turn.projectId!==projectId || turn.value.sessionId!==session.id ||
       (turn.value.phase!=='completed' && !(stage==='enqueue' && turn.value.phase==='running')) ||
       turn.value.workItemId || !Array.isArray(turn.value.artifactRefs))continue
    const prior=(turn.value.dispatchedToolTarget ?? (turn.value.frozenInput as {toolTarget?:CreativeToolTarget})?.toolTarget) as CreativeToolTarget|undefined
    if(prior?.kind!==target.kind || prior.id!==target.id || prior.revision!==revision)continue
    for(const ref of turn.value.artifactRefs){
      if(ref?.kind===target.kind && ref.id===target.id && ref.revision===revision+1)revision++
    }
  }
  return {...target,revision}
}
