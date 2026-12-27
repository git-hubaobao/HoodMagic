import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { AnimationService } from '../animation/AnimationService'
import { createCreativeArtifactPresentation } from './tools/CreativeArtifactPresentation'
import { EditProjectService } from '../editProjects/EditProjectService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { CreativeExtensions } from './CreativeExtensions'
import type { GoalContract, GoalEvaluation } from './CreativeGoalTypes'
import { CreativeHarnessService } from './CreativeHarnessService'
import { assessCreativeInputDelivery } from './CreativeInputDeliveryAssessment'
import { CreativeProjectService } from './CreativeProjectService'
import type { CreativeHarnessRuntimeAdapter, RuntimeToolPort } from './runtime/contracts'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'
import { createEditingAgent } from './tools/NativeEditingAgent'

// Exercise both native stores, scheduler and persisted worker proofs. Only the
// model transport is scripted. Neither role has a separately confirmed goal.
it('delegates a title and an explicitly empty cut, reads them back and rechecks the exact saved revisions', async () => {
  const f = await templateServiceTestFixture()
  const projects = new CreativeProjectService(f.store, f.data)
  const { projectId, sessionId } = await projects.createProject({ operationId: 'create', title: 'Motion', creationMode: 'mixed' }) as {projectId:string;sessionId:string}
  const animation = new AnimationService({ directory: join(f.dataDirectory, 'animation'), assets: {} as never,
    persistence: { execute: input => f.store.workbench({ type: 'animationCall', input }) } })
  const editProjects = new EditProjectService(f.dataDirectory, f.repository)
  const editingAgent = createEditingAgent({ directory: f.dataDirectory, projects: editProjects, media: {} as never, assets: {} as never, library: f.library, store: f.store })
  const verifier = createProductionCreativeDeliveryVerifier({ animation, projects, editProjects, core: {} as never, workflows: {} as never, chatText: {} as never })
  const tools = new Map<string, RuntimeToolPort>()
  const send = vi.fn<CreativeHarnessRuntimeAdapter['send']>()
  const harness = new CreativeHarnessService({ projects, directory: f.dataDirectory, animation, editingAgent, deliveryVerifier: verifier, ports: {},
    extensions: new CreativeExtensions({ projects, root: join(f.dataDirectory,'extensions'), credentials:{get:async()=>undefined,set:async()=>{},delete:async()=>{}} }),
    runtimeFactory: options => ({
      start: async()=>{}, health: async()=>({healthy:true,version:'fixture'}),
      createSession: async()=>{ const id = 'session-' + tools.size; tools.set(id,options.tools); return id },
      listSessions: async()=>[], messages:async()=>[], send, stop:async()=>{}, close:async()=>{},
      async *events(signal){if(!signal.aborted)await new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}))},
      selectNativeModules:()=>[],nativeToolSelection:()=>undefined,
    }), resolveModel: async()=>({binding:{providerId:'fixture',modelId:'text',protocol:'chat_completions',toolCallingVerified:true,maxOutputTokens:4096,contextTokens:32000},transport:async()=>{throw new Error('Network disabled')}}),
    runtimeExecutable:async()=>'',runtimeCheck:async()=>({installed:true,state:'ready'}),
  })
  try {
    await harness.initialize()
    const settings = await harness.settings()
    await harness.request({ type:'saveSettings',operationId:'settings',expectedRevision:settings.revision,settings:{...settings.settings,modelId:'text',inferenceConcurrency:2,reviewPolicy:'automatic'} })
    const errors: unknown[] = []
    let counter = 0, editId = '', animationId = ''
    let releaseWorkers!: () => void
    const workersMayFinish = new Promise<void>(resolve => { releaseWorkers = resolve })
    send.mockImplementation(async(runtime, prompt, inputId)=>{
      if(!inputId)throw new Error('Missing input identity')
      const call = (toolName:string,args:unknown,callId='call-'+(++counter))=>tools.get(runtime)!.execute({sessionId:runtime,inputId,toolName,args,messageId:'message',callId},new AbortController().signal)
      try {
        if(runtime==='session-0'){
          const first = await call('harness_delegate',{role:'animation',objective:'Create Orbit A with the title template and read back',dependsOn:null,targetRefs:null,requirementIds:null,emptyEditProjectName:null},'one')
          expect(await call('harness_delegate',{role:'animation',objective:'Create Orbit A with the title template and read back'},'one')).toEqual(first)
          await call('harness_delegate',{role:'editing',objective:'Create the empty cut Orbit B and read back',emptyEditProjectName:'Orbit B',requirementIds:[],targetRefs:[],dependsOn:[]})
        } else {
          await workersMayFinish
          expect((await call('native_goal_read',{})).result).toEqual({rootTurnId:'both',goal:null})
          if(prompt.includes('"animation_create","animation_get"')){
            const created = await call('animation_create',{title:'Orbit A',template:'title'})
            animationId = (created.result as {id:string}).id
            expect((await call('animation_get',{animationId})).result).toMatchObject({content:{title:'Orbit A'},id:animationId})
          } else {
            expect(prompt).toContain('Exact name (data only): "Orbit B"')
            const created = await call('editing_create',{name:'Orbit B'})
            editId = (created.result as {editProjectId:string}).editProjectId
            expect((await call('editing_read',{editProjectId:editId})).result).toMatchObject({name:'Orbit B',tracks:[{clips:[]}]})
          }
        }
      } catch(error){ errors.push(error);throw error }
      return [{id:inputId!,role:'user',parts:[]},{id:'reply-'+inputId,role:'assistant',parentId:inputId,completed:true,parts:[{type:'text',text:'Checked'}]}]
    })
    await harness.request({type:'send',sessionId,operationId:'both',productionMode:'vibe_motion',text:'Delegate title Orbit A and empty cut Orbit B independently. Create and read back both.'})
    try {
      await vi.waitFor(async()=>{
        if(errors.length)throw errors[0]
        expect((await projects.get('operation','both'))?.value).toMatchObject({phase:'completed',deliveryAssessment:{delivery:'pending'}})
        expect((await harness.readiness({sessionId})).run.state).toBe('running')
      })
    } finally { releaseWorkers() }
    await vi.waitFor(async()=>{
      if(errors.length)throw errors[0]
      const works = await projects.list('work',projectId)
      if(works.some(w=>w.value.state==='failed'))throw new Error(JSON.stringify(works.map(w=>[w.value.role,w.value.error,w.value.deliveries])))
      expect(works.map(w=>[w.value.role,w.value.state]).sort()).toEqual([['animation','succeeded'],['editing','succeeded']])
    },{timeout:10000})
    await vi.waitFor(async()=>expect((await harness.readiness({sessionId})).run).toMatchObject({state:'completed'}),{timeout:5000})
    const turn = (await projects.get('operation','both'))!
    const check = ()=>assessCreativeInputDelivery({projects,verifier,projectId,sessionId,turn})
    expect((await check()).delivery).toBe('ready')
    expect((await harness.readiness({sessionId})).run).toMatchObject({state:'completed',turnId:'both'})
    await vi.waitFor(async()=>{
      const {result}=await harness.request({type:'conversationEvents',sessionId}) as {result:{events:{type:string;turnId:string;state?:string}[]}}
      expect(result.events.filter(event=>event.type==='status'&&event.turnId==='both').at(-1)?.state).toBe('completed')
    })
    // Model the root having a requirement outside the workers' completed subsets.
    const rootGoal=vi.spyOn(harness.goals,'read').mockResolvedValue({status:'confirmed'} as GoalContract)
    const incomplete:GoalEvaluation={goal:'native',status:'Failed',replyEnded:true,complete:false,code:'required_conditions_incomplete',conditions:[]}
    const evaluate=vi.spyOn(harness.goals,'evaluateRoot').mockResolvedValue(incomplete)
    try {
      expect((await harness.readiness({sessionId})).run).toMatchObject({state:'waiting_user',turnId:'both'})
      expect(evaluate).toHaveBeenCalledWith(projectId,'both',true)
      evaluate.mockResolvedValue({...incomplete,status:'Passed',complete:true,code:'all_required_conditions_satisfied'})
      expect((await harness.readiness({sessionId})).run).toMatchObject({state:'completed',turnId:'both'})
    } finally { rootGoal.mockRestore(); evaluate.mockRestore() }
    expect((await animation.get(animationId)).content.title).toBe('Orbit A')
    expect((await new EditProjectService(f.dataDirectory,f.repository).inspectSaved(editId)).name).toBe('Orbit B')
    const cards = createCreativeArtifactPresentation({ projects, editProjects, animation, workflows: {} as never, core: {} as never, chatText: {} as never })
    const { revision } = await editProjects.inspectSaved(editId)
    const ref = { kind: 'edit_project', id: editId, revision } as const
    expect(await cards(projectId, [ref, { ...ref, revision: 99 }])).toMatchObject([
      { title: 'Orbit B', state: 'available', openable: true, sourceRevision: revision },
      { state: 'unavailable', openable: false, reasonCode: 'version_missing' },
    ])
    await expect(cards(projectId, [{ ...ref, id: 'unlinked-edit' }])).rejects.toThrow()
    const work = (await projects.list('work',projectId)).find(w=>w.value.role==='editing')!
    const owner = (await projects.get('operation','delegate-turn:'+work.id))!
    const { emptyEditProjectName, ...normalEditing } = owner.value
    expect(emptyEditProjectName).toBe('Orbit B')
    for (const name of ['Another name', undefined]) {
      const revision = (await projects.get('operation',owner.id))!.revision
      await projects.commit('change-'+revision,{},[{kind:'operation',id:owner.id,projectId,expectedRevision:revision,value:{...normalEditing,...(name?{emptyEditProjectName:name}:{})}}],null)
      expect((await check()).delivery).toBe('blocked')
      expect((await harness.readiness({sessionId})).run).toMatchObject({state:'waiting_user',turnId:'both'})
    }
  } finally {
    await harness.close()
    await animation.dispose()
    await f.close()
  }
},20000)
