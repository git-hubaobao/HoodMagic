import type { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'

/** Connection observation belongs to one admitted binding. It never alters a
 * business outcome, dispatches an input, or resolves an effect gate. */
export async function recordCreativeRuntimeConnection(projects:CreativeProjectService,input:{projectId:string;sessionId:string;runtimeKey:string;state:string}){
  const session=await projects.session(input.sessionId)
  if(session.projectId!==input.projectId||session.value.runtimeBinding!==input.runtimeKey||typeof session.value.runtimeSessionId!=='string')return false
  const id=`runtime-connection:${creativeFingerprint({sessionId:input.sessionId,runtimeKey:input.runtimeKey})}`,prior=await projects.get('operation',id)
  if(prior?.value.state===input.state)return true
  await projects.commit(`${id}:r${prior?.revision??0}:${input.state}`,input,[{kind:'operation',id,projectId:input.projectId,expectedRevision:prior?.revision??0,value:{kind:'runtime_connection',sessionId:input.sessionId,runtimeKey:input.runtimeKey,runtimeSessionId:session.value.runtimeSessionId,state:input.state}}],null,undefined,[{kind:'session',id:session.id,projectId:input.projectId,expectedRevision:session.revision}])
  return true
}
export async function creativeRuntimeSynchronizing(projects:CreativeProjectService,session:{id:string;value:Record<string,unknown>}|undefined){
  if(!session||typeof session.value.runtimeBinding!=='string')return false
  const record=await projects.get('operation',`runtime-connection:${creativeFingerprint({sessionId:session.id,runtimeKey:session.value.runtimeBinding})}`)
  return !!record&&record.value.runtimeSessionId===session.value.runtimeSessionId&&record.value.state!=='connected'
}
