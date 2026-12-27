import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath } from 'node:fs/promises'
import { basename, join, parse, relative } from 'node:path'
import type { CreativeRequest } from '../../shared/creative/contracts'
import { CreativeAssistantFailure } from '../creative/CreativeAssistantErrors'
import { isWithinDirectory } from '../creative/CreativeDirectoryGrants'
import { creativeName, type CreativeProjectService } from '../creative/CreativeProjectService'
import { atomicPublishFileIfAbsent, serializeJsonPathOperation } from '../persistence/atomicJson'
import type { WorkflowRepository } from '../workflows/workflowRepository'
import { initializeMainBoard } from './ProjectScope'

type FolderRequest = Extract<CreativeRequest, {type:'createProjectFolder'|'openProjectFolder'|'reopenProjectFolder'|'bindProjectFolder'|'revealProjectFolder'|'recentProjectFolders'}>
type Binding = { projectId: string; root: string; key: string; identity: string; accessed: number }
type Ports = {
  host: string
  projects: CreativeProjectService
  workflows: Pick<WorkflowRepository,'getPrimaryWorkflow'>
  pick(create: boolean): Promise<string | undefined>
  reveal(path: string): Promise<string>
  sync(projectId: string, directory: string, sessionsOnly?:boolean): Promise<void>
}
const conflict = () => new CreativeAssistantFailure({code:'project_folder_conflict',scope:'input',retryable:true,
  messageZh:'该目录已存在、属于其他项目，或项目标识与本机记录不符。请选择原项目文件夹或换一个名称。',
  messageEn:'The folder already exists or does not match its local project. Select the original folder or use a different name.'})
const missing = () => new CreativeAssistantFailure({code:'project_folder_missing',scope:'input',retryable:true,
  messageZh:'无法读写此项目文件夹。请检查目录权限，移动后请重新选择原文件夹。',messageEn:'Check folder permissions and select the original folder again if it moved.'})
const absent = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT'
const metadata = (root:string) => join(root,'.hoodmagic')
const marker = (root:string) => join(metadata(root),'project.json')
const bindingId = (id:string) => 'project-folder-'+id
async function identity(path:string) {
  const info = await lstat(path,{bigint:true})
  if(!info.isDirectory() || info.isSymbolicLink() || relative(path,await realpath(path))) throw conflict()
  return String(info.dev)+'-'+String(info.ino)
}
async function markerKey(root:string) {
  await identity(metadata(root))
  const file = marker(root), stat = await lstat(file)
  if(!stat.isFile() || stat.isSymbolicLink() || stat.size>1024) throw conflict()
  const doc=JSON.parse(await readFile(file,'utf8'))
  if(doc?.format!=='hoodmagic-folder' || doc.version!==1 || typeof doc.key!=='string') throw conflict()
  return doc.key as string
}

// The native folder selection and the local binding are authoritative. Project
// files cannot name a database owner, redirect writes or supply a path to IPC.
export class ProjectFolders {
  onPhotoChange?: (id:string)=>void
  private readonly bindings = new Map<string,Binding>()
  private readonly dirty = new Map<string,boolean>()
  private timer?: NodeJS.Timeout | undefined
  private tail: Promise<void> = Promise.resolve()
  private readonly stop: ()=>void
  constructor(private readonly d: Ports) {
    this.stop = d.projects.observeFolders(rows=>{
      for(const row of rows) {
        if(row.kind==='settings'){
          if(row.id.startsWith('photocraft-'))this.onPhotoChange?.(row.id.slice('photocraft-'.length))
          continue
        }
        if(!['project','session','document','link','task'].includes(row.kind))continue
        const id = row.kind==='project'?row.id:row.projectId
        if(id) this.changed(id,row.kind==='session')
      }
    })
  }
  async initialize(){
    for(const row of await this.d.projects.list('settings')) {
      if(row.value.kind==='project_folder' && row.projectId && row.id===bindingId(row.projectId))
        this.bindings.set(row.projectId,{...row.value,projectId:row.projectId} as Binding)
    }
  }
  projectIds(){return new Set(this.bindings.keys())}
  changed(id:string,sessionsOnly=false){
    if(!this.bindings.has(id))return
    this.dirty.set(id,sessionsOnly&&this.dirty.get(id)!==false)
    if(!this.timer) {
      this.timer=setTimeout(()=>{this.timer=undefined;this.tail=this.tail.then(()=>this.flush())},750)
      this.timer.unref()
    }
  }
  private async check(b:Binding){
    if(await identity(b.root)!==b.identity || await markerKey(b.root)!==b.key)throw conflict()
  }
  private async save(b:Binding,sessionsOnly=false){
    await serializeJsonPathOperation(marker(b.root),async()=>{
      await this.check(b)
      await this.d.sync(b.projectId,metadata(b.root),sessionsOnly)
    })
  }
  async flush(){
    const ids=[...this.dirty]
    this.dirty.clear()
    for(const [id,sessionsOnly] of ids){
      const b=this.bindings.get(id)
      if(!b)continue
      try{await this.save(b,sessionsOnly)}catch{console.warn('[project-folder] Local records retained. Could not update project folder.',id)}
    }
  }
  async close(){this.stop();clearTimeout(this.timer);await this.tail;await this.flush()}
  async request(req:FolderRequest):Promise<unknown>{
    const work=this.tail.then(()=>this.handle(req))
    this.tail=work.then(()=>{},()=>{})
    try{return await work}catch(e){throw e instanceof CreativeAssistantFailure?e:missing()}
  }
  private async handle(req:FolderRequest){
    const {projects}=this.d
    if(req.type==='recentProjectFolders'){
      const rows=[]
      for(const b of [...this.bindings.values()].sort((a,b)=>b.accessed-a.accessed)){
        const project=await projects.get('project',b.projectId)
        if(project?.value.lifecycle==='active')rows.push({key:b.key,title:project.value.title,location:b.root})
        if(rows.length===12)break
      }
      return rows
    }
    if(req.type==='revealProjectFolder'){
      await projects.requireProject(req.projectId)
      const b=this.bindings.get(req.projectId)
      if(!b)return {unbound:true}
      await this.check(b)
      if(await this.d.reveal(b.root))throw missing()
      return {revealed:true}
    }
    if(typeof req.operationId!=='string'||!req.operationId.trim()||req.operationId.length>160)throw conflict()
    const operationId='folder:'+req.operationId
    const prior=await projects.replay(operationId,req)
    if(prior){
      const previous=this.bindings.get((prior.result as {projectId:string}).projectId)
      if(!previous)throw missing()
      await this.save(previous)
      return prior.result
    }
    let b:Binding|undefined
    if(req.type==='reopenProjectFolder'){
      b=[...this.bindings.values()].find(item=>item.key===req.key)
      if(!b)throw missing()
      await this.check(b)
    }else{
      const bind=req.type==='bindProjectFolder'?req.projectId:undefined
      if(req.type==='bindProjectFolder'&&(!bind||this.bindings.has(bind)||!bind.startsWith('creative-project-')))throw conflict()
      const title=bind?(await projects.requireProject(bind)).value.title:req.type==='createProjectFolder'?creativeName(req.title):undefined
      if(title && (/[<>:"/\\|?*\x00-\x1f]|[. ]$/u.test(title)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(title)||title.toLowerCase()==='.hoodmagic'))throw conflict()
      const selected=await this.d.pick(!!title)
      if(!selected)return {cancelled:true}
      const parent=await realpath(selected)
      const root=title?join(parent,title):parent
      if(root===parse(root).root||isWithinDirectory(this.d.host,root)||isWithinDirectory(root,this.d.host)||
         root.split(/[\\/]/u).some(part=>part.toLowerCase()==='.hoodmagic'))throw conflict()
      await identity(parent)
      if(title)await mkdir(root).catch(e=>{if(e.code==='EEXIST')throw conflict();throw e})
      const token=await identity(root)
      const exists=await lstat(metadata(root)).catch(e=>{if(!absent(e))throw e;return undefined})
      if(exists){
        const key=await markerKey(root)
        b=[...this.bindings.values()].find(item=>item.key===key)
        if(!b||b.identity!==token||bind)throw conflict()
        if(relative(b.root,root)){
          await lstat(b.root).then(()=>{throw conflict()},e=>{if(!absent(e))throw e})
          b={...b,root}
        }
      }else{
        if([...this.bindings.values()].some(item=>!relative(item.root,root)||item.identity===token))throw conflict()
        await mkdir(metadata(root))
        const key=randomUUID()
        if(await atomicPublishFileIfAbsent(marker(root),Buffer.from(JSON.stringify({format:'hoodmagic-folder',version:1,key})))!=='published')throw conflict()
        const projectId=bind??(await initializeMainBoard(projects,this.d.workflows,{operationId:'folder-init:'+key,title:title??creativeName(basename(root))})).projectId
        b={projectId,root,identity:token,key,accessed:Date.now()}
      }
    }
    const {projectId}=b
    await projects.requireProject(projectId)
    const sessions=(await projects.list('session',projectId)).filter(row=>row.value.role==='primary'&&!row.value.agentWork&&row.value.lifecycle!=='archived')
    const sessionId=sessions.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))[0]?.id??
      (await projects.createSession({operationId:operationId+':session',projectId,title:'新会话'}) as {sessionId:string}).sessionId
    const id=bindingId(projectId), current=await projects.get('settings',id)
    const binding={...b,accessed:Date.now()}
    await projects.commit(operationId,req,[{kind:'settings',id,projectId,expectedRevision:current?.revision??0,
      value:{kind:'project_folder',...binding}}],{projectId,sessionId})
    this.bindings.set(projectId,binding)
    await this.save(binding)
    return {projectId,sessionId}
  }
}
