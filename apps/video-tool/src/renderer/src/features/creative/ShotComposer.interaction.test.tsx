import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('confirms a bounded wave, withdraws the original approval and reconciles only the frozen cut after a lost reply', async()=>{
  const {result}=await runElectronRendererAudit<{calls:string[]}>({label:'project-shot-composer',width:420,height:780,module:`
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import '/src/renderer/src/styles/renderer.css'
import {ShotComposer} from '/src/renderer/src/features/creative/ShotComposer.tsx'
import {CanvasPlans} from '/src/renderer/src/features/creative/CanvasPlans.tsx'
import {auditButton as button, assertAudit as check, clickAudit as click, nextPaint as paint, runRendererAudit, waitForAudit as wait} from '/src/test-support/rendererAuditClient.ts'
runRendererAudit(async()=>{
  const el=document.body.appendChild(document.createElement('main')),root=createRoot(el),calls=[]
  el.style.width='310px'
  const scope={projectId:'project',sessionId:'session',boardId:'board',selectionRevision:4}
  const wave={...scope,workflowId:'workflow',workflowRevision:9,targetNodeIds:['v'],operationId:'wave',state:'ready',canCancel:true,
    fingerprint:'f'.repeat(64),budget:{maxCalls:1,uploadNodeIds:['source']},diagnostics:[],steps:[{nodeId:'v',label:'镜头',kind:'video',
    state:'ready',sourceNodeIds:['source'],dependsOn:[],attempt:0,outputRefs:[],diagnostics:[],modelLabel:'fixture'}]}
  const media=id=>({adoptionId:id,contentId:id.repeat(64)+'.mp4',nodeId:'node-'+id,label:id})
  let frozen,withdrawn=false
  const api={async creative(r){
    calls.push(r.type+':'+r.action)
    if(r.type==='canvasPlan'){
      if(r.action==='cancel') {check(r.operationId==='wave'&&!r.runId,'stop authority');withdrawn=true}
      return {result:{...scope,workflowId:'workflow',workflowRevision:9,plans:withdrawn?[{...wave,cancelRequested:true,canCancel:false,fingerprint:undefined}]:[wave]}}
    }
    if(r.action==='list')return {result:{boardId:'board',workflowRevision:9,titles:[media('a')],videos:[media('b'),media('c')],edits:[{nodeId:'edit',editProjectId:'cut',revision:2,label:'Cut'}]}}
    if(!frozen){frozen=structuredClone(r.command);throw Error('lost reply')}
    check(JSON.stringify(r.command)===JSON.stringify(frozen),'command changed on replay or undo')
    return {result:{operationId:frozen.operationId,editProjectId:'cut',resultingRevision:6,current:true,duplicate:true}}
  }}
  const props={...scope,api,language:'zh',locked:false,flush:async()=>{}}
  flushSync(()=>root.render(h('div',{},h(CanvasPlans,props),h(ShotComposer,props))))
  await wait(()=>el.textContent.includes('本轮最多调用 1 次'),'cost limit')
  check(el.textContent.includes('可能上传的节点: source'),'upload scope')
  await click(button('撤回授权并停止'))
  await wait(()=>el.textContent.includes('已撤回授权'),'withdraw')
  await click(el.querySelector('.shot-composer summary'))
  await click(button('读取本板选片'))
  await wait(()=>el.querySelectorAll('select').length===5,'selectors')
  for(const [i,select] of [...el.querySelectorAll('select')].entries()){
    select.selectedIndex=[1,1,1,1,2][i];select.dispatchEvent(new Event('change',{bubbles:true}));await paint()
  }
  await click(button('写入空剪辑'))
  await wait(()=>el.textContent.includes('核对同一操作'),'lost reply')
  check(frozen.expectedRevision===2&&frozen.shots[1].gapMs===5000&&!frozen.title.label,'gap and exact originals')
  await click(button('核对同一操作'))
  await wait(()=>el.textContent.includes('写入剪辑版本 6'),'receipt')
  await click(button('撤销本组剪辑'))
  await wait(()=>el.textContent.includes('已撤销本组改动'),'undo')
  check(el.scrollWidth<=el.clientWidth+1,'narrow layout overflow')
  return {calls}
})`})
  expect(result.calls).toEqual(['canvasPlan:list','canvasPlan:cancel','shotAssembly:list','shotAssembly:assemble','shotAssembly:assemble','shotAssembly:undo'])
},90_000)
