import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const fixture = `
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import '/src/renderer/src/styles/renderer.css'
import {CanvasPlans} from '/src/renderer/src/features/creative/CanvasPlans.tsx'
import {auditButton as button, assertAudit as check, clickAudit as click, nextPaint as paint, runRendererAudit, waitForAudit as wait} from '/src/test-support/rendererAuditClient.ts'
runRendererAudit(async()=>{
  const el=document.body.appendChild(document.createElement('main')),root=createRoot(el)
  el.style.width='280px'
  const calls=[], opened=[]
  const scope={projectId:'project',sessionId:'session',boardId:'board',selectionRevision:2}
  const group={operationId:'create',boardId:'board',workflowId:'workflow',graphRevision:13,
    nodeIds:['v3','v1','v2'],edgeIds:['a','b','c'],current:true,duplicate:true}
  const snapshot={...scope,workflowId:'workflow',workflowRevision:13,plans:[]}
  const plan={...scope,workflowId:'workflow',workflowRevision:13,operationId:'storyboard-create',targetNodeIds:group.nodeIds,
    state:'ready',fingerprint:'a'.repeat(64),budget:{maxCalls:3,uploadNodeIds:['image']},canResume:false,canCancel:true,diagnostics:[],
    steps:group.nodeIds.map(nodeId=>({nodeId,label:'Shot '+nodeId,kind:'video',modelLabel:'Fixture',sourceNodeIds:['image'],
      dependsOn:[],state:'ready',attempt:0,outputRefs:[],diagnostics:[]}))}
  const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {resolve,promise}}
  let respond=()=>snapshot, barrier
  const api={async creative(request){calls.push(structuredClone(request));return {result:structuredClone(await respond(request))}}}
  const selection={ids:['other'],revision:13,flush:async()=>{calls.push('flush');await barrier?.promise}}
  const props={...scope,api,language:'zh',locked:false,group,selection,onOpen:(...args)=>opened.push(args)}
  const render=(changes={})=>{Object.assign(props,changes);flushSync(()=>root.render(h(CanvasPlans,props)))}
  const text=s=>el.textContent.includes(s)
  const review='预检刚创建的三镜', approve='确认执行本轮'
`

it('preflights exactly the new group once, recovers a lost reply by listing and drops approval after undo', async () => {
  const { result } = await runElectronRendererAudit<{ calls: unknown[] }>({
    label: 'canvas-plans-new-group',
    module: `${fixture}
  const first=deferred()
  respond=()=>first.promise
  render();await paint()
  check(!text(review)||button(review).disabled,'duplicate check must precede preflight')
  first.resolve(snapshot);await wait(()=>text(review)&&!button(review).disabled,'new group')
  barrier=deferred()
  respond=r=>{if(r.action==='prepare'){snapshot.plans=[plan];throw Error('reply lost')}return snapshot}
  await click(button(review));check(button(review).disabled,'save in progress')
  await click(button(review));check(calls.length===2,'double click during flush')
  barrier.resolve();await wait(()=>el.querySelector('[role=alert]'),'unknown receipt')
  check(!text(approve)&&button(review).disabled,'do not auto-retry')
  await click(button('核对工作流'))
  check(text(approve)&&text('最多调用 3 次')&&text('可能上传的节点: image')&&!text(review),'recovered approval')
  render({group:structuredClone(group)});await paint()
  check(!text(review),'duplicate receipt must not offer another preflight')
  snapshot.workflowRevision++
  snapshot.plans=[{...plan,state:'stale',fingerprint:undefined,canCancel:false,diagnostics:['stale group']}]
  render({group:undefined,selection:{...selection,revision:14,ids:[]}});await paint()
  check(!text(approve)&&!text(review)&&text('stale group'),'undo left an obsolete approval')
  return {calls}
})`,
  })
  const scope = {
    type: 'canvasPlan',
    projectId: 'project',
    sessionId: 'session',
    boardId: 'board',
    selectionRevision: 2,
  }
  const list = { ...scope, action: 'list' }
  expect(result.calls).toEqual([
    list,
    'flush',
    {
      ...scope,
      action: 'prepare',
      operationId: 'storyboard-create',
      expectedWorkflowRevision: 13,
      targetNodeIds: ['v3', 'v1', 'v2'],
    },
    list,
    list,
  ])
}, 90_000)

it('only offers approval for the exact prepared group and withdraws it without generating', async () => {
  const { result } = await runElectronRendererAudit<{ actions: string[] }>({
    label: 'canvas-plans-review',
    module: `${fixture}
  render({selection:{...selection,ids:[]}});await paint()
  respond=()=>({...snapshot,plans:[{...plan,targetNodeIds:['v1','v2','other']}]})
  await click(button(review))
  check(el.querySelector('[role=alert]')&&!text(approve),'unexpected targets offered for approval')
  respond=()=>snapshot;await click(button('核对工作流'))
  respond=r=>{
    check(r.operationId===plan.operationId,'different operation')
    if(r.action==='prepare')return {...snapshot,plans:[plan]}
    check(r.action==='cancel'&&!('fingerprint' in r),'unexpected dispatch')
    return {...snapshot,plans:[{...plan,state:'cancelled',canCancel:false,cancelRequested:true,fingerprint:undefined}]}
  }
  await click(button(review))
  check(text(approve)&&!text(review)&&el.querySelector('[data-plan-id="storyboard-create"]').open,'approval not visible')
  await click(button('撤回授权并停止'))
  check(text('已撤回授权')&&!text(approve)&&!text(review)&&!text('撤回授权并停止'),'approval still active')
  return {actions:calls.map(r=>r.action??r)}
})`,
  })
  expect(result.actions).toEqual(['list', 'flush', 'prepare', 'list', 'flush', 'prepare', 'cancel'])
}, 90_000)

it('revokes pending preflight on takeover or board change and ignores late receipts', async () => {
  const { result } = await runElectronRendererAudit<{ actions: string[] }>({
    label: 'canvas-plans-board-change',
    module: `${fixture}
  render();await paint()
  for(const patch of [{boardId:'other'},{workflowId:'other'},{current:false},{graphRevision:12},{nodeIds:['v1','v1','v2']}]){
    render({group:{...group,...patch}})
    check(!text(review)||button(review).disabled,'invalid group offered: '+JSON.stringify(patch))
  }
  render({group});barrier=deferred();await click(button(review))
  render({locked:true});render({locked:false});barrier.resolve();await paint()
  check(calls.length===2,'takeover did not revoke flush')
  check(!el.querySelector('[role=alert]')&&!button(review).disabled,'preflight stays blocked after release')
  barrier=deferred();await click(button(review))
  const second={...snapshot,boardId:'second',workflowId:'second-workflow',selectionRevision:3}
  const late=deferred()
  respond=r=>r.boardId==='second'?late.promise:{...snapshot,plans:[plan]}
  render({boardId:'second',selectionRevision:3});barrier.resolve();await paint()
  check(!text(review)&&!text(approve),'previous group on new board')
  render({...scope});await paint()
  check(text(approve)&&!text(review),'existing plan on return')
  late.resolve(second);await paint()
  check(text(approve)&&!text(review)&&!el.querySelector('[role=alert]'),'late read replaced current board')
  return {actions:calls.filter(r=>r!=='flush').map(r=>r.action+':'+r.boardId)}
})`,
  })
  expect(result.actions).toEqual(['list:board', 'list:second', 'list:board'])
}, 90_000)

it('opens the exact board and exported edit revision, labels older exports and clears them on switch', async () => {
  const { result } = await runElectronRendererAudit<{ opened: unknown[]; actions: string[] }>({
    label: 'canvas-plans-deliveries',
    module: `${fixture}
  const delivery={editProjectId:'cut',nodeId:'edit-node',name:'Final',revision:7,current:true,contentId:'b'.repeat(64)+'.mp4'}
  snapshot.deliveries=[delivery]
  render({selection:undefined,group:undefined,language:'en'});await paint()
  const video=el.querySelector('video')
  check(video?.controls&&video.getAttribute('src')==='hoodmagic-media://workbench/'+delivery.contentId,'managed export')
  check(text('Final · r7')&&!text('changed since'),'current export')
  await click(button('Open board'))
  delivery.current=false;await click(button('Refresh workflow'))
  check(text('changed since this export'),'stale export warning')
  await click(button('Continue editing'))
  render({boardId:'another'});await paint()
  check(!el.querySelector('video')&&!text('Continue editing')&&el.querySelector('[role=alert]'),'foreign delivery')
  return {opened,actions:calls.map(r=>r.action)}
})`,
  })
  expect(result.opened).toEqual([
    ['task', 'board', 'project'],
    ['edit_project', 'cut', 'project', { kind: 'edit_project', id: 'cut', revision: 7 }],
  ])
  expect(result.actions).toEqual(['list', 'list', 'list'])
}, 90_000)
