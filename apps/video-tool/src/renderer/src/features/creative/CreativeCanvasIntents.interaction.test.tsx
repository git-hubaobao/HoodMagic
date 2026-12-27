import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('uses the current prompt with explicit confirmation and opens only the recorded native node', async () => {
  const { result } = await runElectronRendererAudit({ label: 'canvas-intent-actions', width: 800, height: 640, zoom: 1.25, timeoutMs: 50000,
    module: `
import { createElement as h } from 'react'; import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom';
import { CreativeCanvasIntents } from '/src/renderer/src/features/creative/CreativeCanvasIntents.tsx';
import { runRendererAudit, assertAudit as check, nextPaint, waitForAudit, clickAudit as click, auditButton as button } from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css'; import '/src/renderer/src/features/creative/creative.css';
const host = document.body.appendChild(document.createElement('main')); host.className='creative-workspace';host.style.display='block';
const messages = { current:host.appendChild(document.createElement('div')) }, root=createRoot(host.appendChild(document.createElement('div')));
const calls=[],opened=[];let receipt,late;
const scope={projectId:'p',sessionId:'s',boardId:'board'};
const sessions=['s','other','worker','archived'].map(id=>({id,projectId:'p',value:{role:id==='worker'?'worker':'primary',lifecycle:id==='archived'?'archived':'active'}}));
const task=(id,sessionId,projectId='p')=>({id:'task-'+id,revision:2,projectId,value:{sessionId,taskKind:'canvas',phase:'committed',title:'Board',workspaceItemId:id,sortOrder:id==='board'?1:2}});
let tasks=[task('board','s'),task('foreign','s','foreign-project'),task('worker','worker'),task('old','archived')];
const api={projectFileWindow:true,async creative(input){
  calls.push(input);
  check(input.type==='canvasIntent'&&input.projectId==='p','Unscoped action');
  if(input.sessionId==='other'){
    const session={projectId:'p',sessionId:'other'};
    if(input.action==='selection')return {result:{...session,selectionRevision:0}};
    if(input.action==='select'){
      check(input.boardId==='second'&&input.taskId==='task-second'&&input.taskRevision===2&&input.selectionRevision===0,'wrong selection');
      return {result:{...session,selectionRevision:1,target:{boardId:'second',taskId:'task-second',taskRevision:2}}};
    }
    check(input.boardId==='second'&&input.selectionRevision===1,'wrong board grant');
    if(input.action==='list')return {result:{...session,boardId:'second',selectionRevision:1,workflowId:'workflow-2',workflowRevision:7,receipts:[]}};
    check(input.action==='prepare'&&input.expectedWorkflowRevision===7,'wrong graph');
    return new Promise(resolve=>{late=()=>resolve({result:{...session,boardId:'second',selectionRevision:1,workflowId:'workflow-2',workflowRevision:8,receipts:[{...receipt,...session,boardId:'second',workflowId:'workflow-2',prompt:'late'}]}})});
  }
  if(input.action==='selection')return {result:{projectId:'p',sessionId:'s',selectionRevision:0,target:{boardId:'board',taskId:'task-board',taskRevision:2}}};
  check(input.boardId==='board'&&input.sessionId==='s'&&input.selectionRevision===0,'Unscoped action');
  if(input.action==='prepare')receipt={...scope,operationId:input.operationId,nodeId:'image-1',kind:'image',workflowId:'workflow',workflowRevision:3,modelLabel:'Example',prompt:input.prompt,sourceNodeIds:[],state:'ready',fingerprint:'a'.repeat(64),outputRefs:[],diagnostics:[]};
  if(input.action==='confirm')receipt={...receipt,state:'succeeded',runId:'run-1',outputRefs:[{runId:'run-1',artifactId:'original',outputIndex:0}]};
  return {result:{...scope,selectionRevision:0,workflowId:'workflow',workflowRevision:receipt?3:2,receipts:receipt?[receipt]:[]}};
}};
const render=(draft,sessionId='s')=>flushSync(()=>root.render(h(CreativeCanvasIntents,{api,projectId:'p',sessionId,tasks,sessions,messages,draft,busy:false,attached:false,language:'zh',onOpen:(...args)=>opened.push(args)})));
runRendererAudit(async()=>{
  render('');await nextPaint();
  const manual=document.querySelector('.creative-intent-tools')
  check(!manual.open&&!/三镜计划|从分镜本选取三行|Pick three storyboard rows/.test(manual.textContent),'manual controls should start collapsed')
  await click(manual.querySelector('summary'));check(button('生图').disabled,'empty prompt should be disabled');
  render('Light');await click(button('生图'));await waitForAudit(()=>document.querySelector('[data-confirm-intent]'),'preflight');
  check(calls.length===3&&calls[2].expectedWorkflowRevision===2&&calls[2].prompt==='Light','unexpected preflight');
  const submit=button('确认生成');submit.click();submit.click();await waitForAudit(()=>document.querySelector('[data-run-id="run-1"]'),'confirmation');
  check(calls.filter(i=>i.action==='confirm').length===1,'duplicate submit');
  await click(button('在画板定位'));check(opened[0][1]==='image-1'&&opened[0][3].parentId==='workflow','wrong location');
  render('Pan left');await click(button('用此图生视频'));await waitForAudit(()=>calls.at(-1).kind==='video','video intent');
  check(calls.at(-1).sourceNodeIds[0]==='image-1'&&calls.at(-1).prompt==='Pan left','lost exact source');
  check(host.scrollWidth<=host.clientWidth,'narrow surface overflow');
  tasks=[...tasks,task('second','s')];render('Lake','other');await nextPaint();await click(document.querySelector('.creative-intent-tools summary'));
  check(!document.querySelector('[data-canvas-intent]')&&button('生图').disabled&&button('目标画板').dataset.value==='','cross-session controls');
  await click(button('目标画板'));
  const options=[...document.querySelectorAll('[role=option]')];
  check(options.map(i=>i.dataset.value).join(',')==='board,second','foreign or unavailable task exposed');
  await click(options[1]);await waitForAudit(()=>!button('生图').disabled,'explicit target');
  check(button('目标画板').dataset.value==='second','second board not selected');
  await click(button('生图'));await waitForAudit(()=>late,'second image');
  tasks=tasks.filter(t=>t.value.workspaceItemId!=='second');render('Lake','other');late();await nextPaint();
  check(!document.querySelector('[data-canvas-intent]')&&button('生图').disabled&&button('目标画板').dataset.value==='','stale result or guessed board');
  check(host.scrollWidth<=host.clientWidth,'multi-board overflow');
  return {actions:calls.map(i=>i.action),opened:opened.length};
});`,
  })
  expect(result).toEqual({ actions: ['selection', 'list', 'prepare', 'confirm', 'prepare', 'selection', 'select', 'list', 'prepare', 'selection'], opened: 1 })
}, 65000)

it('withdraws a draft, cancels only a cancellable run and checks unknown results without submitting again', async () => {
  const { result } = await runElectronRendererAudit({ label: 'canvas-intent-cancel', width: 640, height: 700, zoom: 1.25, timeoutMs: 50000,
    module: `
import { createElement as h } from 'react'; import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom';
import { CreativeCanvasIntents } from '/src/renderer/src/features/creative/CreativeCanvasIntents.tsx';
import { runRendererAudit, assertAudit as check, nextPaint, waitForAudit, clickAudit as click, auditButton as button, auditBridge } from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css'; import '/src/renderer/src/features/creative/creative.css';
const host=document.body.appendChild(document.createElement('main')); host.className='creative-workspace'; host.style.display='block';
const messages={current:host.appendChild(document.createElement('div'))}, root=createRoot(host.appendChild(document.createElement('div')));
const scope={projectId:'p',sessionId:'s',boardId:'board',selectionRevision:1};
const sessions=[{id:'s',projectId:'p',value:{role:'primary',lifecycle:'active'}}];
const tasks=[{id:'task',projectId:'p',revision:1,value:{sessionId:'s',taskKind:'canvas',phase:'committed',title:'样片',workspaceItemId:'board'}}];
const calls=[], card=()=>messages.current.querySelector('[data-canvas-intent]');
let receipt, finishCancel, loseReply=false;
const api={projectFileWindow:true,async creative(input){
  calls.push(input);
  check(input.type==='canvasIntent'&&input.sessionId==='s'&&input.projectId==='p','wrong conversation');
  if(input.action==='selection')return {result:{...scope,target:{boardId:'board',taskId:'task',taskRevision:1}}};
  check(input.boardId==='board'&&input.selectionRevision===1,'wrong board');
  if(input.action==='prepare')receipt={...scope,operationId:input.operationId,nodeId:'node',kind:input.kind,workflowId:'w',workflowRevision:3,
    modelLabel:'样片模型',prompt:input.prompt,sourceNodeIds:[],state:'ready',fingerprint:'a'.repeat(64),outputRefs:[],diagnostics:[]};
  if(input.action==='confirm')receipt={...receipt,state:'running',fingerprint:undefined,runId:'run',progress:45,canCancel:true};
  if(input.action==='cancel'){
    check(input.operationId===receipt.operationId&&!('commandId'in input)&&!('fingerprint'in input),'wrong operation');
    if(receipt.state==='ready'){
      check(!('runId'in input),'draft cancellation addressed a run');
      receipt={...receipt,state:'cancelled',fingerprint:undefined,diagnostics:['已撤回，未提交，已保留节点。']};
    }else{
      check(input.runId==='run','wrong run');
      await new Promise(resolve=>{finishCancel=resolve});
      receipt={...receipt,state:'unknown',canCancel:false,diagnostics:['取消结果待核对，原任务可能仍在执行。']};
    }
  }
  if(loseReply&&input.action==='confirm')throw new Error('lost IPC reply');
  return {result:{...scope,workflowId:'w',workflowRevision:3,receipts:receipt?[receipt]:[]}};
}};
const render=key=>flushSync(()=>root.render(h(CreativeCanvasIntents,{key,api,projectId:'p',sessionId:'s',tasks,sessions,messages,draft:'海岸边的灯塔',busy:false,attached:false,language:'zh',onOpen:()=>{}})));
const twice=label=>{const el=button(label);el.click();el.click()};
const state=label=>waitForAudit(()=>card()?.querySelector('output')?.textContent.includes(label),label);
runRendererAudit(async()=>{
  render('first');await click(document.querySelector('.creative-intent-tools summary'));await waitForAudit(()=>!button('生视频').disabled,'board loaded');
  twice('生视频');await state('预检通过');await nextPaint();
  check(document.activeElement===button('确认生成'),'confirmation not focused');
  twice('撤回生成');await state('已取消');
  check(card().textContent.includes('已撤回')&&!card().querySelector('[data-confirm-intent]')&&!calls.some(i=>i.action==='confirm'),'withdrawal submitted');
  twice('生视频');await state('预检通过');twice('确认生成');await state('45%');await nextPaint();
  check(document.activeElement!==button('取消生成'),'keyboard repeat could cancel after confirmation');
  await auditBridge().capture('running');
  twice('取消生成');await waitForAudit(()=>finishCancel,'cancel in flight');await nextPaint();
  check(button('取消生成').disabled&&button('生图').disabled,'writes still available');
  finishCancel();await state('结果待核对');
  check(!card().textContent.includes('45%')&&!card().querySelector('[data-cancel-intent],[data-confirm-intent]'),'unknown offers repeat action or stale progress');
  check(host.scrollWidth<=host.clientWidth,'narrow card overflow');
  await auditBridge().capture('unknown');
  document.documentElement.dataset.theme='light';render('cold');await state('结果待核对');
  receipt={...receipt,state:'failed',diagnostics:['供应商拒绝了请求，请检查输入。']};
  await click(button('核对原任务'));await state('生成失败');
  check(calls.at(-1).action==='list'&&card().textContent.includes('供应商拒绝')&&!card().querySelector('[data-cancel-intent],[data-confirm-intent]'),'incorrect failure or replay');
  await auditBridge().capture('failed');
  receipt={...receipt,state:'running',canCancel:false,diagnostics:[]};render('unsupported');await state('生成中');
  check(!card().querySelector('[data-cancel-intent]'),'unsupported cancellation exposed');
  receipt={...receipt,state:'cancelled'};render('stopped');await state('已取消');
  check(!card().textContent.includes('已撤回')&&button('在画板定位'),'lost native cancellation');
  await click(document.querySelector('.creative-intent-tools summary'));loseReply=true;twice('生视频');await state('预检通过');twice('确认生成');
  await waitForAudit(()=>host.querySelector('[role=alert]')?.textContent.includes('待核对'),'lost confirmation');
  check(!card()&&button('生视频').disabled,'stale confirmation remained live');
  await click(button('核对画板'));await state('生成中');
  check(calls.slice(-2).map(i=>i.action).join(',')==='selection,list','bridge recovery repeated a write');
  root.unmount();return calls.map(i=>i.action).filter(a=>!['selection','list'].includes(a));
});`,
  })
  expect(result).toEqual(['prepare', 'cancel', 'prepare', 'confirm', 'cancel', 'prepare', 'confirm'])
}, 65000)
