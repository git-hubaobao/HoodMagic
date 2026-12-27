import { join } from 'node:path'
import { mkdirSync, mkdtempSync,readFileSync,writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { registry,pack } from '../../../../../packages/canvas-plugin-sdk/registry.mjs'
import { create } from '../../../../../packages/canvas-plugin-sdk/cli.mjs'
import { createCanvasPluginAgent } from '../canvasPlugins/CanvasPluginAgent'
import { afterEach, expect, it } from 'vitest'
import { createCanvasPrimaryWorkflow, type WorkflowDocument, type WorkflowNode } from '@hoodmagic/video-core'
import { CreativeProjectService } from '../creative/CreativeProjectService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { createNativeCanvasNodes } from '../creative/tools/NativeCanvasCreation'
import type { ProviderRuntimeCatalogPublicDto } from '../../shared/providerConfigurationV5Contracts'
import { CanvasProductionService, createCanvasProductionPlan, type CanvasProductionDependencies,
  type CanvasProductionJob, type CanvasProductionRequest } from './CanvasProductionPlan'
import type { RuntimeToolReceipt } from '../creative/runtime/contracts'

const close: (()=>Promise<unknown>)[]=[]
afterEach(async()=>{for (const release of close.splice(0)) await release()})
type Work = NonNullable<ReturnType<CanvasProductionDependencies['readWork']>>
const digest = 'b'.repeat(64)
const ref = {kind:'generation_run',id:'run',revision:3}
function receipt(job:CanvasProductionJob, tool:string, result:unknown, targetRefs:unknown[]=[]):RuntimeToolReceipt {
  return {tool, operationId:tool+'-'+job.workId, projectId:job.projectId, sessionId:job.sessionId,workItemId:job.workId,
    state:'completed',result,targetRefs}
}
function generated(job:CanvasProductionJob) {
  const source = {...receipt(job,'canvas_generate',{id:ref.id,workflowId:job.workflowId,nodeId:job.nodeId,mediaKind:job.mediaKind},[ref]),state:'accepted'}
  return [source,receipt(job,'delivery_collect',{sourceOperationId:source.operationId,sourceTool:'canvas_generate',
    proofs:[{state:'completed',ref,originals:[{id:'artifact-'+job.nodeId,sha256:digest,sizeBytes:52}]}]},[ref])]
}
const catalog = {models:[],defaults:{}} as unknown as ProviderRuntimeCatalogPublicDto
const image = (key:string) => createNativeCanvasNodes(catalog,[{key,kind:'image',prompt:key,position:{x:0,y:0}}])[0]!
const photo: WorkflowNode={id:'photo',type:'photocraft_source',position:{x:100,y:0},data:{documentId:'poster',sourceRevision:1,label:'Poster'}}

// The database, project, workflow, Canvas identity mapping and claims are real.
// Scheduler and its independently verified delivery receipts are synthetic.
async function fixture(count=1) {
  const f=await templateServiceTestFixture()
  close.push(f.close)
  const projects=new CreativeProjectService(f.store,f.data)
  const {projectId,sessionId}=await projects.createProject({operationId:'create',title:'Studio',creationMode:'canvas'}) as {projectId:string;sessionId:string}
  const {workspaceItemId:boardId}=await projects.createTask({operationId:'board',projectId,sessionId,kind:'canvas',title:'Board'}) as {workspaceItemId:string}
  const initial=await f.repository.getPrimaryWorkflow(await projects.canvasWorkflowOwnerId(boardId),createCanvasPrimaryWorkflow)
  const saved=await f.repository.applyCanvasCommand({workflowId:initial.id,expectedGraphRevision:initial.revision,commandId:'seed',
    operations:[{type:'add_nodes',nodes:[...Array.from({length:count},(_,i)=>image('source'+i)),photo]}]})
  const graph = await f.repository.getWorkflow(initial.id)
  const ids=saved.nodeIdentityAssignments.map(n=>n.permanentNodeId),poster=ids.pop()!
  const scope={projectId,sessionId,workItemId:'canvas',operationId:'production'}
  const works=new Map<string,Work>()
  works.set('canvas',{id:'canvas',projectId,sessionId,role:'canvas_production',state:'running',deliveries:[]})
  const jobs:CanvasProductionJob[]=[]
  const request:CanvasProductionRequest={boardId,workflowId:graph.id,expectedGraphRevision:graph.revision,targets:[poster],nodes:[
    ...ids.map(nodeId=>({nodeId,action:'generate' as const,goal:'Background'})),
    {nodeId:poster,action:'render',goal:'Add title',inputs:ids.map(nodeId=>({nodeId,port:'image'}))}]}
  const deps:CanvasProductionDependencies={projects,getWorkflow:id=>f.repository.getWorkflow(id),readWork:id=>works.get(id),
    enqueue(job) {
      jobs.push(job)
      works.set(job.workId,{id:job.workId,role:job.role,projectId,sessionId,parentWorkItemId:'canvas',state:'running',deliveries:[]})
      return job.workId
    }}
  function finish(job:CanvasProductionJob, deliveries:RuntimeToolReceipt[]) {
    works.set(job.workId,{...works.get(job.workId)!,state:'succeeded',deliveries})
  }
  const service = () => new CanvasProductionService(deps)
  const wake = () => service().wake(projectId,sessionId)
  return {repository:f.repository,service,wake,works,jobs,request,deps,scope,ids,poster,finish,graph}
}

it('persists one generation claim, survives a lost reply, hands the verified original to the plugin and ignores duplicate events',async()=>{
  const f=await fixture()
  const enqueue=f.deps.enqueue
  f.deps.enqueue=job=>{enqueue(job);throw new Error('reply lost')}
  const initial=await f.service().execute(f.scope,f.request)
  expect(initial.state).toBe('unknown')
  f.deps.enqueue=enqueue
  expect((await f.service().execute(f.scope,f.request)).state).toBe('unknown')
  expect(f.jobs).toHaveLength(1)
  f.finish(f.jobs[0]!,generated(f.jobs[0]!))
  expect(await f.service().wake(f.scope.projectId,'other')).toEqual([])
  await f.wake()
  await f.wake()
  expect(f.jobs).toHaveLength(2)
  const job=f.jobs[1]!
  expect(job).toMatchObject({role:'photocraft',target:{id:'poster'},inputs:[{port:'image',contentHash:digest,artifactId:'artifact-'+f.ids[0]}]})
  f.finish(job,[receipt(job,'photocraft_publish',{entryId:'entry',placementId:'placement',contentId:'png',sha256:digest},
    [{kind:'photocraft',id:'poster',revision:5},{kind:'library_entry',id:'entry',parentId:'placement',revision:1}])])
  const [done]=await f.wake()
  expect(done?.state).toBe('succeeded')
  expect(done?.steps.at(-1)?.outputs.map(o=>o.port)).toEqual(['image','document'])
  expect(await f.wake()).toEqual([])
  await f.service().execute({...f.scope,operationId:'repair'},{...f.request,previousExecutionId:initial.operationId,repairNodeIds:[f.poster]})
  expect(f.jobs.map(j=>j.role)).toEqual(['generation','photocraft','photocraft'])
})

it('rechecks the second claim after a sibling writes progress without resubmitting the first', async () => {
  const f = await fixture(2)
  const projects = f.deps.projects
  const readChecks = projects.readChecks.bind(projects)
  let claims = 0
  projects.readChecks = async (projectId, kinds) => {
    const checks = await readChecks(projectId, kinds)
    if (++claims === 2) {
      await projects.commit('sibling-progress', {}, [{kind:'operation', id:'worker-turn', projectId,
        expectedRevision:0, value:{phase:'completed'}}], null)
    }
    return checks
  }
  const plan = await f.service().execute(f.scope, f.request)
  expect(plan.state).toBe('running')
  expect(f.jobs.map(job => job.nodeId).sort()).toEqual([...f.ids].sort())
  expect(claims).toBe(3)
})

it('fans out five independent branches, joins after all originals and repairs only one branch',async()=>{
  const f=await fixture(5)
  await f.service().execute(f.scope,f.request)
  expect(f.jobs).toHaveLength(5)
  for (const job of f.jobs.slice(1)) f.finish(job,generated(job))
  await f.wake()
  expect(f.jobs).toHaveLength(5)
  const first=f.jobs[0]!
  f.works.set(first.workId,{...f.works.get(first.workId)!,state:'failed'})
  expect((await f.wake())[0]?.state).toBe('failed')
  await f.service().execute({...f.scope,operationId:'repair'},{...f.request,previousExecutionId:f.scope.operationId,repairNodeIds:[first.nodeId]})
  expect(f.jobs).toHaveLength(6)
  f.finish(f.jobs[5]!,generated(f.jobs[5]!))
  await f.wake()
  expect(f.jobs[6]?.inputs).toHaveLength(5)
})

it('rejects a forged receipt or missing original, wrong project, cycle, stale graph and incompatible ports',async()=>{
  const f=await fixture()
  const service=f.service()
  await expect(service.execute(f.scope,{...f.request,expectedGraphRevision:f.graph.revision+1})).rejects.toThrow()
  await expect(service.execute({...f.scope,projectId:'other'},f.request)).rejects.toThrow()
  const [source,target]=f.request.nodes
  for (const nodes of [
    [{...source,inputs:[{nodeId:f.poster,port:'image'}]},target],
    [source,{...target,inputs:[{nodeId:f.ids[0],port:'audio'}]}]
  ]) expect(()=>createCanvasProductionPlan(f.graph,f.scope,{...f.request,nodes})).toThrow()
  await service.execute(f.scope,f.request)
  const job=f.jobs[0]!
  f.finish(job,generated(job).map(r=>({...r,workItemId:'forged'})))
  expect((await f.wake())[0]?.state).toBe('failed')
  expect(f.jobs).toHaveLength(1)
})

it('follows active native wires but leaves pinned results alone and stops admission after a graph edit',async()=>{
  const f=await fixture()
  const graph:WorkflowDocument={...f.graph,nodes:[image('a'),image('b')],edges:[{id:'img',order:0,sourceNodeId:'a',targetNodeId:'b',
    sourceHandle:'image',targetHandle:'referenceImages',binding:{mode:'follow_active',sourceNodeId:'a'}}]}
  const request={...f.request,targets:['b'],nodes:['a','b'].map(nodeId=>({nodeId,action:'generate',goal:'Create'}))}
  expect(createCanvasProductionPlan(graph,f.scope,request).steps[1]?.inputs).toEqual([{nodeId:'a',port:'image'}])
  graph.edges[0]!.binding={mode:'pinned',sourceNodeId:'a',artifactId:'img',runId:'run'}
  expect(createCanvasProductionPlan(graph,f.scope,{...request,nodes:request.nodes.slice(1)}).steps).toHaveLength(1)
  await f.service().execute(f.scope,f.request)
  f.deps.getWorkflow=async()=>({...f.graph,revision:f.graph.revision+1})
  f.finish(f.jobs[0]!,generated(f.jobs[0]!))
  expect((await f.wake())[0]?.state).toBe('stale')
  expect(f.jobs).toHaveLength(1)
})

it('hands the exact new revision, preview and approval to the final edit and refuses an unapproved replacement',async()=>{
  const f=await fixture()
  const node:WorkflowNode={id:'edit',type:'edit_sequence',position:{x:0,y:0},data:{name:'Edit',editProjectId:'film',sequence:{id:'edit',revision:0,tracks:[{id:'video',kind:'video',clips:[]}]}}}
  f.deps.getWorkflow=async()=>({...f.graph,nodes:[node]})
  await f.service().execute(f.scope,{...f.request,targets:['edit'],nodes:[{nodeId:'edit',action:'deliver',goal:'Final'}]})
  const preview=f.jobs[0]!
  expect(preview).toMatchObject({action:'preview',role:'editing'})
  const project={kind:'edit_project',id:'film',revision:7}
  const entry={kind:'library_entry',id:'entry',parentId:'place',revision:1}
  const published={entryId:'entry',placementId:'place',placementRevision:2,sha256:digest,previewId:'preview-7',contentId:'media'}
  f.finish(preview,[receipt(preview,'editing_preview',{...published,phase:'preview'},[project,entry])])
  await f.wake()
  const review=f.jobs[1]!
  expect(review).toMatchObject({action:'review',role:'review',target:project,inputs:[{previewId:'preview-7',port:'preview'}]})
  f.finish(review,[receipt(review,'editing_review',{previewId:'preview-7',approved:true},[project])])
  await f.wake()
  const final=f.jobs[2]!
  expect(final).toMatchObject({action:'deliver',role:'editing',target:project,inputs:[{previewId:'preview-7',port:'preview'},{previewId:'preview-7',port:'approval'}]})
  f.finish(final,[receipt(final,'editing_render',{...published,phase:'final',previewId:'replacement'},[project,entry])])
  expect((await f.wake())[0]?.state).toBe('failed')
})

it('binds a declarative proposal to a live work item, installation, human decision and journaled graph update',async()=>{
  const f=await fixture()
  const root=fileURLToPath(new URL('../../../../../output/',import.meta.url))
  mkdirSync(root,{recursive:true})
  const profile=mkdtempSync(join(root,'production-plugin-')),dir=join(profile,'canvas-plugins')
  const plugin=create('third.note',join(profile,'note'))
  const manifest=JSON.parse(readFileSync(join(plugin,'plugin.json'),'utf8'))
  manifest.contributes.tools.push('propose')
  manifest.permissions.push('agent.propose')
  writeFileSync(join(plugin,'plugin.json'),JSON.stringify(manifest))
  const file=join(plugin,'dist','main.js')
  const main=JSON.parse(readFileSync(file,'utf8').slice(15))
  main.tools.push({...main.tools[0],id:'propose',mode:'propose',permission:'agent.propose',
    inputSchema:{type:'object',properties:{text:{type:'string'}},required:['text'],additionalProperties:false}})
  writeFileSync(file,'export default '+JSON.stringify(main))
  registry(dir,'install',pack(plugin))
  const raw=JSON.parse(readFileSync(join(plugin,'fixture.json'),'utf8'))
  const saved=await f.repository.applyCanvasCommand({workflowId:f.graph.id,expectedGraphRevision:f.graph.revision,commandId:'add-plugin',
    operations:[{type:'add_nodes',nodes:[{type:'prompt',id:'memo',position:{x:0,y:0},data:{label:'Memo',text:'draft',plugin:raw}}]}]})
  const nodeId=saved.nodeIdentityAssignments[0]!.permanentNodeId
  const expectedGraphRevision=saved.graphRevision
  await f.service().execute(f.scope,{...f.request,expectedGraphRevision,targets:[nodeId],nodes:[{nodeId,action:'edit',goal:'Revise'}]})
  const job=f.jobs[0]!, address={workflowId:f.graph.id,expectedGraphRevision,nodeId}
  expect(job.role).toBe('plugin')
  const pluginAgent=createCanvasPluginAgent({profile,projects:f.deps.projects,workflows:f.repository})
  const scope={...f.scope,workItemId:job.workId,operationId:'approved-text'}
  const read=async()=>pluginAgent.execute('plugin_agent_read',address,scope,job,false)
  const prepare=async()=>{
    const {result}=await read()
    const toolId=(result.tools as {id:string;mode:string}[]).find(t=>t.mode==='propose')!.id
    const fields={...address,toolId,text:'new text',installationId:result.installationId,pluginVersion:result.pluginVersion}
    const proposal=await pluginAgent.execute('plugin_agent_propose',fields,scope,job,false)
    return {...fields,proposalId:proposal.result.proposalId}
  }
  const old=await prepare()
  await expect(pluginAgent.execute('plugin_agent_apply',old,scope,job,false)).rejects.toThrow()
  await expect(pluginAgent.execute('plugin_agent_apply',{...old,text:'wrong'},scope,job,true)).rejects.toThrow()
  await expect(pluginAgent.execute('plugin_agent_read',address,{...scope,workItemId:'wrong'},job,false)).rejects.toThrow()
  registry(dir,'disable','third.note')
  await expect(read()).rejects.toThrow()
  registry(dir,'enable','third.note')
  await expect(pluginAgent.execute('plugin_agent_apply',old,scope,job,true)).rejects.toThrow()
  const output=await pluginAgent.execute('plugin_agent_apply',await prepare(),scope,job,true)
  f.finish(job,[{...receipt(job,'plugin_agent_apply',output.result,output.artifacts),operationId:scope.operationId}])
  const done=(await f.wake())[0]!
  expect(done.state).toBe('succeeded')
  expect(done.expectedGraphRevision).toBe(expectedGraphRevision+1)
  expect((await f.repository.getWorkflow(f.graph.id)).nodes.find(n=>n.id===nodeId)).toMatchObject({data:{text:'new text',plugin:{fields:{text:'new text'}}}})
})

it('waits for scope-specific authorization and blocks disabled plugins',async()=>{
  const f=await fixture()
  f.deps.authorize=async()=> 'waiting_user'
  expect((await f.service().execute(f.scope,f.request)).state).toBe('waiting_user')
  expect(f.jobs).toHaveLength(0)
  f.deps.authorize=async job=>job.role==='photocraft'?'disabled':'ready'
  await f.wake()
  f.finish(f.jobs[0]!,generated(f.jobs[0]!))
  expect((await f.wake())[0]?.state).toBe('failed')
  expect(f.jobs).toHaveLength(1)
})
