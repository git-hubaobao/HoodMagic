import { randomUUID } from 'node:crypto'
import { createWorkspaceItem, type VideoToolData } from '@hoodmagic/storage'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import type { VideoToolDataStore } from '../videoToolDataStore'
import type { WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import type { CreationMode, CreativeCommit, CreativeEntityKind, CreativeMessage, CreativeMutation, CreativeProject, CreativeRecord, CreativeSession, CreativeSnapshot, CreativeTask } from '../../shared/creative/contracts'
import { creativeFingerprint } from './CreativeStore'
import { homeToolGrant, isHomeTool } from './HomeToolAgent'
import { CREATIVE_CONTEXT_COLLECTIONS, creativeContextPage, type CreativeContextCollection } from './CreativeModelContext'
import { orderCreativeMessagesByTurn } from '../../shared/creative/conversationOrder'
import { KnownToolRejectionError } from './CreativeToolRejection'

const id=(prefix:string)=>`${prefix}-${randomUUID()}`
export const creativeName=(value:unknown):string=>{if(typeof value!=='string'||!value.trim()||value.length>200)throw new Error('A name of 1–200 characters is required.');return value.trim()}
export class CreativeProjectService {
  constructor(readonly store:WorkbenchStorePort,private data:Pick<VideoToolDataStore,'read'|'transact'>,private hasActiveTask?:(workspaceItemId:string)=>Promise<boolean>,private readonly fileDomain=false){}
  get<T=Record<string,unknown>>(kind:CreativeEntityKind,identity:string):Promise<CreativeRecord<T>|undefined>{return this.store.workbench({type:'creativeGet',input:{kind,id:identity}}) as Promise<CreativeRecord<T>|undefined>}
  async list(kind:CreativeEntityKind,projectId?:string):Promise<readonly CreativeRecord[]>{const records:CreativeRecord[]=[]
    if(kind==='link' && projectId && isHomeTool(projectId)) {
      const project=await this.get('project',projectId)
      if(project?.value.lifecycle==='active') records.push(homeToolGrant(project))
    }
    let afterId:string|undefined;for(;;){const page=await this.store.workbench({type:'creativeList',input:{kind,...(projectId?{projectId}:{}),limit:1000,...(afterId?{afterId}:{})}});records.push(...page.filter(record=>kind!=='link'||!record.value.unlinkedAt));if(page.length<1000)return records;afterId=page.at(-1)!.id}}
  async requireProject(projectId:string,active=true):Promise<CreativeProject>{const p=await this.get<CreativeProject['value']>('project',projectId);if(!p||(active&&p.value.lifecycle!=='active'))throw new Error('The creative project is unavailable.');return p}
  // File restore publishes a complete batch through commit, not createProject/createTask.
  private async guardFileMutations(operationId: string, input: unknown, mutations: readonly CreativeMutation[]): Promise<readonly CreativeMutation[]> {
    const roots = mutations.filter(m => m.kind === 'project')
    if (roots.length > 1) throw new Error('A project file can contain only one project.')
    const root = roots[0]
    if (root) {
      if (root.value.lifecycle !== 'active') throw new Error('A file project cannot be archived or moved to trash.')
      if (root.value.creationMode !== 'canvas') throw new Error('Project files require Canvas mode.')
    }
    for (const task of mutations) {
      if (task.kind !== 'task') continue
      if (!task.projectId || task.value.taskKind !== 'canvas') throw new Error('Project files support project-owned Canvas tasks only.')
      if (task.expectedRevision === 0) {
        // Only v2 restore may publish existing boards. New boards go through prepare.
        if (task.value.phase !== 'prepared' && !(root?.expectedRevision === 0 && task.projectId === root.id && task.value.phase === 'committed')) {
          throw new Error('A file board cannot change owners.')
        }
        continue
      }
      const prior = await this.get('task', task.id)
      if (prior && (prior.projectId !== task.projectId || prior.value.workspaceItemId !== task.value.workspaceItemId ||
        (prior.value.sessionId && prior.value.sessionId !== task.value.sessionId))) {
        throw new Error('A file board cannot change owners.')
      }
    }
    if (root?.expectedRevision !== 0) return mutations
    // Older profiles have no claim. For simultaneous first writes the fixed key's
    // revision is checked atomically with the root, including during v2 restore.
    if ((await this.list('project')).length && !(await this.replay(operationId, input))) {
      throw new Error('A project file can contain only one project.')
    }
    return [...mutations, { kind: 'settings', id: 'project-file-root-v2', expectedRevision: 0, value: { projectId: root.id } }]
  }
  private folderObserver: ((mutations: readonly CreativeMutation[]) => void) | undefined
  observeFolders(observer: (mutations: readonly CreativeMutation[]) => void) {
    this.folderObserver = observer
    return () => { this.folderObserver = undefined }
  }
  private libraryObserver: ((mutations: readonly CreativeMutation[]) => void) | undefined
  observeLibrary(observer: (mutations: readonly CreativeMutation[]) => void) {
    this.libraryObserver = observer
    return () => { this.libraryObserver = undefined }
  }
  async commit(operationId:string,input:unknown,mutations:readonly CreativeMutation[],result:unknown,event?:CreativeCommit['event'],readChecks?:CreativeCommit['readChecks']):Promise<unknown>{
    if(this.fileDomain)mutations=await this.guardFileMutations(operationId,input,mutations)
    // Every session writer (queue, draft, refs and runtime completion) uses the
    // same order. Keep the caller's operation fingerprint, CAS and receipt exact.
    const ordered=mutations.map(mutation=>mutation.kind==='session'&&Array.isArray(mutation.value.messages)?{...mutation,value:{...mutation.value,messages:orderCreativeMessagesByTurn(mutation.value.messages as CreativeMessage[])}}:mutation)
    const committed = await this.store.workbench({type:'creativeCommit',input:{operationId,fingerprint:creativeFingerprint(input),mutations:ordered,result,...(event?{event}:{}),...(readChecks?{readChecks}:{})}})
    this.libraryObserver?.(ordered)
    this.folderObserver?.(ordered)
    return committed
  }
  async readChecks(projectId:string,kinds:readonly CreativeEntityKind[]):Promise<NonNullable<CreativeCommit['readChecks']>>{
    const checks:NonNullable<CreativeCommit['readChecks']>[number][]=[]
    for(const kind of kinds){
      const revisions:{id:string;revision:number}[]=[];let afterId:string|undefined
      for(;;){const page=await this.store.workbench({type:'creativeList',input:{kind,projectId,limit:1000,...(afterId?{afterId}:{})}});revisions.push(...page.map(({id,revision})=>({id,revision})));if(page.length<1000)break;afterId=page.at(-1)!.id}
      checks.push({kind,projectId,expectedCollectionHash:creativeFingerprint(revisions)})
    }
    return checks
  }
  async replay(operationId:string,input:unknown):Promise<{result:unknown}|undefined>{return this.store.workbench({type:'creativeReceipt',input:{operationId,fingerprint:creativeFingerprint(input)}})}
  async createProject(input:{operationId:string;title:string;creationMode:CreationMode}):Promise<unknown>{
    const prior=await this.replay(input.operationId,input);if(prior)return prior.result
    if(!['canvas','chat','mixed'].includes(input.creationMode))throw new Error('Invalid creation mode.')
    const projectId=id('creative-project'),workspaceId=id('harness-workspace'),sessionId=id('harness-session')
    return this.commit(input.operationId,input,[
      {kind:'project',id:projectId,expectedRevision:0,value:{title:creativeName(input.title),creationMode:input.creationMode,lifecycle:'active',brief:'',sortOrder:Date.now()}},
      {kind:'workspace',id:workspaceId,projectId,expectedRevision:0,value:{runtimeKind:'hoodmagic',runtimeProfileRevision:1,contextRevision:1}},
      {kind:'session',id:sessionId,projectId,expectedRevision:0,value:{title:input.title,workspaceId,role:'primary',messages:[],draft:''}},
    ],{projectId,workspaceId,sessionId},{projectId,type:'project_created',data:{projectId,sessionId}})
  }
  async createSession(input:{operationId:string;projectId:string;title:string}):Promise<unknown>{
    const prior=await this.replay(input.operationId,input);if(prior)return prior.result
    await this.requireProject(input.projectId)
    const workspace=(await this.list('workspace',input.projectId))[0];if(!workspace)throw new Error('Harness workspace is missing.')
    const sessionId=id('harness-session')
    return this.commit(input.operationId,input,[{kind:'session',id:sessionId,projectId:input.projectId,expectedRevision:0,value:{title:creativeName(input.title),workspaceId:workspace.id,role:'primary',messages:[],draft:''}}],{sessionId},{projectId:input.projectId,sessionId,type:'session_created',data:{sessionId}})
  }
  async updateSession(input:Extract<import('../../shared/creative/contracts').CreativeRequest,{type:'updateSession'}>):Promise<unknown>{
    const prior=await this.replay(input.operationId,input);if(prior)return prior.result
    const session=await this.session(input.sessionId)
    if(input.modelId!==undefined&&(typeof input.modelId!=='string'||input.modelId.length>200))throw new Error('Invalid assistant model.')
    if(input.lifecycle!==undefined&&!['active','archived'].includes(input.lifecycle))throw new Error('Invalid session lifecycle.')
    return this.commit(input.operationId,input,[{kind:'session',id:session.id,projectId:session.projectId,expectedRevision:input.expectedRevision,value:{...session.value,...(input.title!==undefined?{title:creativeName(input.title)}:{}),...(input.modelId!==undefined?{modelId:input.modelId.trim()}:{}),...(input.lifecycle!==undefined?{lifecycle:input.lifecycle}:{})}}],{sessionId:session.id,revision:input.expectedRevision+1},{projectId:session.projectId!,sessionId:session.id,type:'session_updated',data:{sessionId:session.id}})
  }
  async updateProject(input:{operationId:string;projectId:string;expectedRevision:number;title?:string;brief?:string;modelId?:string;sortOrder?:number;creationMode?:CreationMode;lifecycle?:'active'|'archived'|'trashed'}):Promise<unknown>{
    if(this.fileDomain&&input.sortOrder!==undefined)throw new Error('A file project cannot be reordered.')
    const prior=await this.replay(input.operationId,input);if(prior)return prior.result
    const p=await this.requireProject(input.projectId,false)
    if(input.sortOrder!==undefined&&(!Number.isSafeInteger(input.sortOrder)||input.sortOrder<0))throw new Error('Invalid project order.');
    if(input.modelId!==undefined&&(typeof input.modelId!=='string'||input.modelId.length>200))throw new Error('Invalid Agent model.')
    if(input.brief!==undefined&&(typeof input.brief!=='string'||input.brief.length>200000))throw new Error('Invalid brief.')
    if(input.creationMode!==undefined&&!['canvas','chat','mixed'].includes(input.creationMode))throw new Error('Invalid creation mode.')
    if(input.lifecycle!==undefined&&!['active','archived','trashed'].includes(input.lifecycle))throw new Error('Invalid lifecycle.')
    return this.commit(input.operationId,input,[{kind:'project',id:p.id,expectedRevision:input.expectedRevision,value:{...p.value,...(input.sortOrder!==undefined?{sortOrder:input.sortOrder}:{}),...(input.modelId!==undefined?{modelId:input.modelId.trim()}:{}),...(input.title!==undefined?{title:creativeName(input.title)}:{}),...(input.brief!==undefined?{brief:input.brief}:{}),...(input.creationMode?{creationMode:input.creationMode}:{}),...(input.lifecycle?{lifecycle:input.lifecycle}:{})}}],{projectId:p.id,revision:p.revision+1},{projectId:p.id,type:'project_updated',data:{lifecycle:input.lifecycle}})
  }
  async reorderProjects(request:import('../../shared/creative/contracts').CreativeProjectReorderRequest):Promise<import('../../shared/creative/contracts').CreativeProjectReorderResult>{
    if(this.fileDomain)throw new Error('A file project cannot be reordered.')
    return this.store.workbench({type:'creativeReorderProjects',input:{request}})
  }
  async createTask(raw:{operationId:string;projectId:string;sessionId?:string;kind:'canvas'|'chat';title:string}):Promise<unknown>{
    const input={operationId:raw.operationId,projectId:raw.projectId,kind:raw.kind,title:raw.title,...(raw.sessionId!==undefined?{sessionId:raw.sessionId}:{})}
    if(this.fileDomain&&input.kind!=='canvas')throw new Error('Project files support Canvas tasks only.')
    if(!['canvas','chat'].includes(input.kind))throw new Error('Invalid task kind.')
    creativeName(input.title);await this.requireProject(input.projectId)
    if(input.sessionId!==undefined){const session=await this.get('session',input.sessionId);if(!session||session.projectId!==input.projectId||session.value.role!=='primary')throw new Error('Task owner must be an existing primary conversation in this project.')}
    const final=await this.replay(input.operationId,input);if(final)return final.result
    const prepId=`${input.operationId}:prepare`
    let prep=await this.replay(prepId,input)
    if(!prep){
      const taskId=id('creative-task'),workspaceItemId=id(input.kind)
      const result={taskId,workspaceItemId,createdAt:new Date().toISOString()}
      await this.commit(prepId,input,[{kind:'task',id:taskId,projectId:input.projectId,expectedRevision:0,value:{workspaceItemId,taskKind:input.kind,sortOrder:Date.now(),operationId:input.operationId,phase:'prepared',title:input.title,createdAt:result.createdAt,...(input.sessionId?{sessionId:input.sessionId}:{})}}],result)
      prep={result}
    }
    const prepared=prep.result as {taskId:string;workspaceItemId:string;createdAt:string}
    await this.data.transact(data=>{
      const existing=data.workspaceItems.find(item=>item.id===prepared.workspaceItemId)
      if(existing){if(existing.kind!==input.kind)throw new Error('Prepared task identity changed.');return data}
      return createWorkspaceItem(data,{kind:input.kind,title:input.title},{id:prepared.workspaceItemId,createdAt:prepared.createdAt}).data
    })
    const task=await this.get('task',prepared.taskId);if(!task)throw new Error('Prepared task is missing.')
    return this.commit(input.operationId,input,[{kind:'task',id:task.id,projectId:input.projectId,expectedRevision:task.revision,value:{...task.value,phase:'committed'}}],{workspaceItemId:prepared.workspaceItemId,taskId:task.id},{projectId:input.projectId,...(input.sessionId?{sessionId:input.sessionId}:{}),type:'task_created',data:{workspaceItemId:prepared.workspaceItemId,taskId:task.id}})
  }
  async recoverPreparedTasks():Promise<void>{for(const raw of await this.list('task')){const t=raw as CreativeTask;if(t.value.phase==='prepared'&&t.projectId){const p=await this.requireProject(t.projectId,false);if(p.value.lifecycle!=='active')continue;await this.createTask({operationId:t.value.operationId,projectId:t.projectId,kind:t.value.taskKind,title:String((t.value as unknown as Record<string,unknown>).title),...(t.value.sessionId?{sessionId:t.value.sessionId}:{})})}}}
  /** Historical tasks may recover ownership only from their exact Main tool
   * operation scope. Current selection, project defaults and titles are never
   * evidence of a conversation owner. Unknown/unprovable tasks stay at project. */
  async recoverTaskSessionOwners():Promise<void>{
    for(const task of await this.list('task')){
      if(!task.projectId||task.value.sessionId||task.value.phase!=='committed'||typeof task.value.operationId!=='string')continue
      const operation=await this.get('operation',task.value.operationId),scope=operation?.value.scope as import('../../shared/creative/tools').CreativeToolScope|undefined
      if(!operation||operation.projectId!==task.projectId||operation.value.tool!=='project_create_task'||scope?.projectId!==task.projectId||scope.operationId!==operation.id||typeof scope.sessionId!=='string')continue
      const owner=await this.get('session',scope.sessionId)
      if(!owner||owner.projectId!==task.projectId||owner.value.role!=='primary')continue
      try{await this.commit(`task-session-owner:${task.id}:${task.revision}`,{taskId:task.id,operationId:operation.id,sessionId:owner.id},[{kind:'task',id:task.id,projectId:task.projectId,expectedRevision:task.revision,value:{...task.value,sessionId:owner.id}}],{taskId:task.id,sessionId:owner.id},{projectId:task.projectId,sessionId:owner.id,type:'task_session_recovered',data:{taskId:task.id}})}catch(error){if((await this.get('task',task.id))?.revision===task.revision)throw error}
    }
  }
  async synchronizeDeletedTasks():Promise<void>{const data=await this.data.read();for(const task of await this.list('task'))if(task.value.phase==='committed'&&!data.workspaceItems.some(item=>item.id===task.value.workspaceItemId))await this.commit(`detach-deleted-${task.id}:${task.revision}`,{id:task.id,revision:task.revision},[{kind:'task',id:task.id,projectId:task.projectId,expectedRevision:task.revision,value:{...task.value,phase:'deleted'}}],{taskId:task.id})}
  async moveTask(input:{operationId:string;workspaceItemId:string;projectId?:string;expectedRevision:number}):Promise<unknown>{
    if(this.fileDomain)throw new Error('A file board cannot change owners.')
    const prior=await this.replay(input.operationId,input);if(prior)return prior.result
    if(input.projectId)await this.requireProject(input.projectId)
    const data=await this.data.read();if(!data.workspaceItems.some(item=>item.id===input.workspaceItemId))throw new Error('Task not found.')
    if(await this.hasActiveTask?.(input.workspaceItemId))throw new Error('Wait for active generation before moving this task.')
    const all=await this.list('task');const existing=all.find(t=>t.value.workspaceItemId===input.workspaceItemId)
    const source=data.workspaceItems.find(item=>item.id===input.workspaceItemId)!
    const aliases=new Set([source.id]);if(source.kind==='canvas')aliases.add(createPrimaryWorkflow(await this.canvasWorkflowOwnerId(source.id)).id)
    const leases=await this.list('lease');if(leases.some(l=>aliases.has(String(l.value.targetId))&&l.value.active))throw new Error('The task is under manual takeover.')
    return this.commit(input.operationId,input,[{kind:'task',id:existing?.id??id('creative-task'),...(input.projectId?{projectId:input.projectId}:{}),expectedRevision:input.expectedRevision,value:{workspaceItemId:source.id,taskKind:source.kind,sortOrder:source.sortOrder,operationId:input.operationId,phase:'committed',...(existing?.projectId===input.projectId&&existing?.value.sessionId?{sessionId:existing.value.sessionId}:{})}}],{workspaceItemId:source.id,projectId:input.projectId??null},{projectId:input.projectId??existing?.projectId??'independent',type:'task_moved',data:{workspaceItemId:source.id,projectId:input.projectId}})
  }
  async assertTask(projectId:string,workspaceItemId:string):Promise<void>{await this.requireProject(projectId);if(!(await this.list('task',projectId)).some(t=>t.value.workspaceItemId===workspaceItemId&&t.value.phase==='committed'))throw new Error('Task is outside the granted project.')}
  /** Native legacy Canvas owners may differ from the visible task identity. */
  async canvasWorkflowOwnerId(workspaceItemId:string):Promise<string>{const data=await this.data.read(),item=data.workspaceItems.find(item=>item.id===workspaceItemId);if(!item||item.kind!=='canvas')throw new Error('Canvas task is unavailable.');if(data.workspaceItems.filter(other=>other.kind==='canvas'&&other.workflowOwnerId===item.workflowOwnerId).length!==1)throw new Error('Canvas workflow ownership is ambiguous.');return item.workflowOwnerId}
  async canvasWorkspaceItemId(workflowOwnerId:string):Promise<string|undefined>{const matches=(await this.data.read()).workspaceItems.filter(item=>item.kind==='canvas'&&item.workflowOwnerId===workflowOwnerId);if(matches.length>1)throw new Error('Canvas workflow ownership is ambiguous.');return matches[0]?.id}
  async snapshot(projectId?:string,afterSequence?:number):Promise<CreativeSnapshot>{
    if(projectId)await this.requireProject(projectId,false)
    const [projects,sessions,tasks,documents,work,links,events]=await Promise.all([this.list('project'),this.list('session',projectId),this.list('task',projectId),this.list('document',projectId),this.list('work',projectId),this.list('link',projectId),this.store.workbench({type:'creativeEvents',input:{...(projectId?{projectId}:{}),afterSequence,limit:1000}})])
    return {projects:(projects as CreativeProject[]).sort((a,b)=>(a.value.sortOrder??Date.parse(a.createdAt))-(b.value.sortOrder??Date.parse(b.createdAt))||a.id.localeCompare(b.id)),sessions:(sessions as CreativeSession[]).map(session=>({...session,value:{...session.value,messageCount:session.value.messages.length,messages:orderCreativeMessagesByTurn(session.value.messages).slice(-100)}})),tasks:tasks.filter(t=>t.value.phase==='committed').sort((a,b)=>Number(a.value.sortOrder)-Number(b.value.sortOrder)) as CreativeTask[],documents,work,links,events,lastSequence:events.at(-1)?.sequence??afterSequence??0}
  }
  /** Runtime activity is a UI log, never a duplicate model transcript. All model pages are explicit summaries. */
  async contextSnapshot(projectId:string,boundSessionId?:string){
    const project=await this.requireProject(projectId),[sessions,tasks,documents,work,links]=await Promise.all([this.list('session',projectId),this.list('task',projectId),this.list('document',projectId),this.list('work',projectId),this.list('link',projectId)])
    const collections={projects:[project],sessions:boundSessionId?sessions.filter(session=>session.id===boundSessionId):sessions,tasks:tasks.filter(task=>task.value.phase==='committed'),documents:boundSessionId?documents.filter(document=>document.value.kind==='decision'?document.value.sessionId===boundSessionId:!document.value.sourceSessionId||document.value.sourceSessionId===boundSessionId):documents,work:boundSessionId?work.filter(item=>item.value.sessionId===boundSessionId):work,links},contextPages:Record<string,unknown>={},result={...collections,events:[],lastSequence:0,modelSummary:true as const,contextPages}
    for(const collection of CREATIVE_CONTEXT_COLLECTIONS){const page=creativeContextPage(collection,collections[collection]);Object.assign(result,{[collection]:page.items});const {items:_,...metadata}=page;contextPages[collection]=metadata}
    return result
  }
  async contextPage(projectId:string,input:{collection:CreativeContextCollection;afterId?:string;limit?:number}){
    await this.requireProject(projectId);if(!CREATIVE_CONTEXT_COLLECTIONS.includes(input.collection))throw new Error('Unknown project context collection.')
    const kinds={projects:'project',sessions:'session',tasks:'task',documents:'document',work:'work',links:'link'} as const
    let records=await this.list(kinds[input.collection],input.collection==='projects'?undefined:projectId)
    if(input.collection==='projects')records=records.filter(record=>record.id===projectId)
    if(input.collection==='tasks')records=records.filter(record=>record.value.phase==='committed')
    return creativeContextPage(input.collection,records,input)
  }
  async contextRead(projectId:string,input:{collection:'projects'|'documents'|'work'|'sessions'|'scheduler'|'inputs';objectId:string;field?:string;messageId?:string;offset?:number;limit?:number;expectedRevision?:number},scope?:{sessionId:string;workItemId?:string}){
    const project=await this.get('project',projectId)
    if(project?.value.lifecycle!=='active')throw new KnownToolRejectionError('context_project_unavailable','The creative project is unavailable.')
    const kinds={projects:'project',documents:'document',work:'work',sessions:'session',scheduler:'operation',inputs:'operation'} as const
    if(!Object.hasOwn(kinds,input.collection))throw new KnownToolRejectionError('context_collection_unavailable','This context collection has no text reader.')
    const record=await this.get(kinds[input.collection],input.objectId)
    if(!record||(input.collection==='projects'?record.id!==projectId:record.projectId!==projectId))throw new KnownToolRejectionError('context_scope_denied','The context object is outside this project.')
    if(input.collection==='inputs'){
      if(!scope||record.value.sessionId!==scope.sessionId||scope.workItemId&&record.value.workItemId!==scope.workItemId||(await this.get('session',scope.sessionId))?.projectId!==projectId)throw new KnownToolRejectionError('context_scope_denied','The input context is outside this conversation or worker.')
      if(scope.workItemId){const work=await this.get('work',scope.workItemId);if(work?.projectId!==projectId||work.value.sessionId!==scope.sessionId)throw new KnownToolRejectionError('context_scope_denied','The worker context grant is unavailable.')}
      const envelope=record.value.contextEnvelope as {version?:unknown;authority?:unknown}|undefined
      if(envelope?.version!==2||envelope.authority!=='Main'||input.field!=='contextEnvelope')throw new KnownToolRejectionError('context_manifest_unavailable','The saved input has no safe context manifest.')
    }
    if(input.collection==='scheduler'&&record.id!==`native-scheduler-${projectId}`&&record.id!==`scheduler-${projectId}`&&!record.id.startsWith(`scheduler-${projectId}:`))throw new KnownToolRejectionError('context_manifest_unavailable','The requested scheduler context is unavailable.')
    if(input.expectedRevision!==undefined&&record.revision!==input.expectedRevision)throw new KnownToolRejectionError('context_revision_changed','The context object revision changed. Read its current summary before continuing.')
    const allowed={projects:['brief'],documents:['text','question','answer','choices','affectedWorkIds'],work:['objective','error','dependsOn','targetRefs','deliveries','readVersions','latestHumanDecision','decisionReviewIds','continuation'],sessions:['message','messageRefs'],scheduler:['budgets','takenOverTargets'],inputs:['contextEnvelope']} as const
    const field=input.field??(input.collection==='projects'?'brief':input.collection==='work'?'objective':input.collection==='sessions'?'message':input.collection==='scheduler'?'budgets':'text')
    if(!(allowed[input.collection] as readonly string[]).includes(field))throw new KnownToolRejectionError('context_field_unavailable','This context field is unavailable.')
    let source=record.value[field],contentType='text/plain'
    if(input.collection==='scheduler')source=(record.value.snapshot as Record<string,unknown>|undefined)?.[field]
    if(input.collection==='sessions'){if(!input.messageId)throw new KnownToolRejectionError('context_message_required','A session message identity is required.');const messages=Array.isArray(record.value.messages)?record.value.messages as {id:string;text:string;refs?:unknown[]}[]:[],message=messages.find(message=>message.id===input.messageId);if(!message)throw new KnownToolRejectionError('context_message_unavailable','The requested session message is unavailable.');source=field==='message'?message.text:message.refs??[]}
    if(source!==null&&typeof source==='object'){source=JSON.stringify(source);contentType='application/json'}
    if(typeof source!=='string')throw new KnownToolRejectionError('context_text_unavailable','The requested context text is unavailable.')
    const offset=input.offset??0,limit=input.limit??4000
    if(!Number.isSafeInteger(offset)||offset<0||offset>source.length||!Number.isSafeInteger(limit)||limit<1||limit>8000)throw new KnownToolRejectionError('context_page_invalid','Read an explicit 1–8000 character text page within the saved content.')
    const text=source.slice(offset,offset+limit),nextOffset=offset+text.length
    return {collection:input.collection,objectId:record.id,revision:record.revision,...(input.messageId?{messageId:input.messageId}:{}),field,contentType,text,totalChars:source.length,hasMore:nextOffset<source.length,...(nextOffset<source.length?{nextOffset}:{})}
  }
  async contextSessionMessages(projectId:string,input:{sessionId:string;beforeId?:string;limit?:number}){
    if((await this.session(input.sessionId)).projectId!==projectId)throw new Error('The session history is outside this project.')
    const limit=input.limit??10;if(!Number.isSafeInteger(limit)||limit<1||limit>20)throw new Error('Read 1–20 session messages per page.')
    const page=await this.sessionMessages({...input,limit})
    return {...page,sessionId:input.sessionId,items:page.items.map(message=>({id:message.id,role:message.role,...(message.turnId?{turnId:message.turnId}:{}),createdAt:message.createdAt,text:message.text.slice(0,512),totalChars:message.text.length,hasMoreText:message.text.length>512,referenceCount:message.refs?.length??0,readTextTool:'project_context_read'})),...(page.hasMore?{nextBeforeId:page.items[0]!.id}:{})}
  }
  async sessionMessages(input:{sessionId:string;beforeId?:string;limit?:number}):Promise<{items:readonly CreativeMessage[];revision:number;hasMore:boolean;total:number}>{
    const session=await this.get<CreativeSession['value']>('session',input.sessionId)
    if(!session?.projectId)throw new Error('Session unavailable.')
    await this.requireProject(session.projectId,false)
    const limit=input.limit??100
    if(!Number.isInteger(limit)||limit<1||limit>100)throw new Error('Read 1–100 messages per page.')
    // Normalize the complete durable transcript before choosing an ID cursor or
    // the latest page. Sorting only the sliced page loses cross-page ownership.
    const messages=orderCreativeMessagesByTurn(session.value.messages),end=input.beforeId?messages.findIndex(message=>message.id===input.beforeId):messages.length
    if(end<0)throw new Error('Message page cursor is unavailable.')
    const start=Math.max(0,end-limit)
    return {items:messages.slice(start,end),revision:session.revision,hasMore:start>0,total:messages.length}
  }
  async saveDraft(input:{operationId:string;sessionId:string;expectedRevision:number;draft:string;context?:readonly import('../../shared/creative/contracts').CreativeInputReference[]}):Promise<unknown>{
    const prior=await this.replay(input.operationId,input);if(prior)return prior.result
    const s=await this.get('session',input.sessionId);if(!s||typeof input.draft!=='string'||input.draft.length>200000)throw new Error('Invalid session draft.')
    if(input.context!==undefined&&(!Array.isArray(input.context)||input.context.length>50))throw new Error('Invalid input context.')
    return this.commit(input.operationId,input,[{kind:'session',id:s.id,projectId:s.projectId,expectedRevision:input.expectedRevision,value:{...s.value,draft:input.draft,...(input.context?{draftContext:input.context}:{})}}],{sessionId:s.id,revision:s.revision+1})
  }
  async session(sessionId:string):Promise<CreativeSession>{const s=await this.get<CreativeSession['value']>('session',sessionId);if(!s?.projectId)throw new Error('Session unavailable.');await this.requireProject(s.projectId);return {...s,value:{...s.value,messages:orderCreativeMessagesByTurn(s.value.messages)}}}
  async appendMessage(sessionId:string,message:Omit<import('../../shared/creative/contracts').CreativeMessage,'createdAt'>,operationId:string):Promise<void>{
    const input={sessionId,message};if(await this.replay(operationId,input))return
    for(let attempt=0;attempt<4;attempt++){
      const s=await this.session(sessionId)
      if(s.value.messages.some(existing=>existing.id===message.id))return
      try{await this.commit(operationId,input,[{kind:'session',id:s.id,projectId:s.projectId,expectedRevision:s.revision,value:{...s.value,draft:message.role==='user'?'':s.value.draft,messages:[...s.value.messages,{...message,createdAt:new Date().toISOString()}]}}],{messageId:message.id},{projectId:s.projectId!,sessionId:s.id,type:'message',data:message});return}catch(error){if(attempt===3||!(error instanceof Error)||!error.message.includes('changed'))throw error}
    }
  }
}
