import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { creativePortableValue } from '../creative/CreativeArchiveModel'
import { atomicWriteJson } from '../persistence/atomicJson'
import { readFolderTools } from './ProjectFolderTools'
import type { WorkflowRepository } from '../workflows/workflowRepository'
import type { ProjectFolders } from './ProjectFolders'

type Dependencies = Parameters<typeof readFolderTools>[0] & { workflows: WorkflowRepository }

async function writeChanged(dir:string,name:string,value:unknown) {
  const file=join(dir,name+'.json')
  const record=creativePortableValue(value)
  const info=await lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e;return undefined})
  if(info){
    if(!info.isFile()||info.isSymbolicLink())throw Error('Unexpected project record')
    const json=JSON.stringify(record,null,2)
    if(info.size===Buffer.byteLength(json)&&await readFile(file,'utf8')===json)return
  }
  await atomicWriteJson(file,record)
}

export function folderRecords(d:Dependencies) {
  const {projects,workflows,core}=d
  const graphs=new Map<string,{projectId:string;revision:number}>()
  const owners=new Map<string,string>()
  async function indexExisting(ids:Set<string>){
    if(!ids.size)return
    const data=await core.readVideoToolData()
    const items=new Map(data.workspaceItems.map(item=>[item.id,item]))
    for(const task of await projects.list('task')){
      if(!task.projectId||!ids.has(task.projectId)||task.value.phase!=='committed')continue
      const item=items.get(String(task.value.workspaceItemId))
      if(item?.kind==='canvas')graphs.set(createCanvasPrimaryWorkflow(item.workflowOwnerId).id,{projectId:task.projectId,revision:-1})
    }
    for(const link of await projects.list('link')){
      if(link.projectId&&ids.has(link.projectId)&&link.value.relation==='owned')owners.set(String(link.value.objectId),link.projectId)
    }
  }
  async function sync(projectId:string,dir:string,sessionsOnly=false){
    const project=await projects.requireProject(projectId,false)
    await writeChanged(dir,'sessions',await projects.list('session',projectId))
    if(sessionsOnly)return
    const tasks=(await projects.list('task',projectId)).filter(t=>t.value.phase==='committed'&&t.value.taskKind==='canvas')
    const boards=[]
    const data=await core.readVideoToolData()
    for(const task of tasks){
      const boardId=String(task.value.workspaceItemId)
      const owner=await projects.canvasWorkflowOwnerId(boardId)
      const id=createCanvasPrimaryWorkflow(owner).id
      const graph=await workflows.getWorkflow(id)
      if(graph.projectId!==owner)throw Error('Board project mismatch')
      graphs.set(id,{projectId,revision:graph.revision})
      boards.push({boardId,title:data.workspaceItems.find(i=>i.id===boardId)?.title,graph})
    }
    await writeChanged(dir,'workspace',{project,tasks,links:await projects.list('link',projectId)})
    await writeChanged(dir,'documents',await projects.list('document',projectId))
    await writeChanged(dir,'boards',boards)
    const tools=await readFolderTools(d,projectId)
    for(const [id,owner] of owners)if(owner===projectId)owners.delete(id)
    for(const tool of tools)owners.set(tool.id,projectId)
    for(const kind of ['storyboard','director_scene','animation','edit_project','photocraft']){
      const rows=tools.filter(t=>t.kind===kind)
      if(rows.length||await lstat(join(dir,kind+'.json')).catch(()=>undefined))await writeChanged(dir,kind,rows)
    }
  }
  function observe(folders:ProjectFolders){
    const change=(id:string)=>{
      const owner=owners.get(id)
      if(owner)folders.changed(owner)
    }
    const api=core.getStoryboardRuntime().api
    const stop=[
      api.onStoryboardChanged(e=>change(e.bookId)),api.onStoryboardGenerationChanged(e=>change(e.target.bookId)),
      core.getDirectorRuntime().subscribe(change),d.editProjects?.observe(edit=>change(edit.id)),
      workflows.observeDocuments((graph,id)=>{
        const known=graphs.get(id)
        if(known&&graph?.revision!==known.revision){
          if(graph)known.revision=graph.revision
          else graphs.delete(id)
          folders.changed(known.projectId)
        }
      }),
    ]
    return {change,stop:()=>stop.forEach(unsubscribe=>unsubscribe?.())}
  }
  return {sync,observe,indexExisting}
}
