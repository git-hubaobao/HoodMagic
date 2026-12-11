import { useEffect, useRef, useState } from 'react'
import type { CreativeApi, CreativeProject } from '../../../../shared/creative/contracts'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'

export function CreativeProjectMetadata({api,project,projects,language,onSaved}:Readonly<{api:CreativeApi;project:CreativeProject;projects:readonly CreativeProject[];language:'zh'|'en';onSaved:()=>Promise<void>}>){
  const c=(zh:string,en:string)=>language==='zh'?zh:en
  const [title,setTitle]=useState(project.value.title),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const composing=useRef(false),current=useRef({title,project});current.current={title,project}
  useEffect(()=>setTitle(project.value.title),[project.id,project.value.title])
  const save=async()=>{const captured=current.current;if(captured.title===captured.project.value.title)return;if(composing.current)throw new Error(c('请先完成输入法编辑。','Finish composing first.'));await api.creative({type:'updateProject',operationId:crypto.randomUUID(),projectId:captured.project.id,expectedRevision:captured.project.revision,title:captured.title});await onSaved()}
  const saveRef=useRef(save);saveRef.current=save
  useEffect(()=>workspaceLeaveBarrier.register({id:`creative-metadata-${project.id}`,prepare:()=>saveRef.current()}),[project.id])
  const run=async(action:()=>Promise<unknown>)=>{setBusy(true);setError('');try{await action()}catch(e){setError(e instanceof Error?e.message:String(e))}finally{setBusy(false)}}
  const order=async(direction:-1|1)=>{await save();const snapshot=(await api.creative({type:'snapshot'})).snapshot;if(!snapshot)return;const ordered=snapshot.projects,index=ordered.findIndex(p=>p.id===project.id),other=ordered[index+direction],latest=ordered[index];if(!other||!latest)return;await api.creative({type:'updateProject',operationId:crypto.randomUUID(),projectId:project.id,expectedRevision:latest.revision,sortOrder:Math.max(0,(other.value.sortOrder??Date.parse(other.createdAt))+direction)});await onSaved()}

  return <section className="creative-project-metadata"><label>{c('项目名称','Project name')}<input value={title} aria-label={c('编辑项目名称','Edit project name')} onChange={e=>setTitle(e.target.value)} onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}}/></label><div className="creative-row"><button type="button" disabled={busy||!title.trim()} onClick={()=>void run(save)}>{c('保存名称','Save name')}</button><button type="button" disabled={busy||projects[0]?.id===project.id} onClick={()=>void run(()=>order(-1))}>{c('上移项目','Move project up')}</button><button type="button" disabled={busy||projects.at(-1)?.id===project.id} onClick={()=>void run(()=>order(1))}>{c('下移项目','Move project down')}</button></div>{error?<p role="alert">{error}</p>:null}</section>
}
