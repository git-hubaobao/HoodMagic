import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

type GeometryAudit = Readonly<{
  samples: readonly { phase: string; rowId: string; error: number; handleError: number }[]
  failures: readonly { phase: string; rowId: string; error: number; handleError: number }[]
  phases: readonly string[]
  resizeScheduling: Readonly<{ hostDeferredDelivery: boolean; deferredDelivery: boolean; geometrySettled: boolean; cancelledOnUnmount: boolean; nativeObserverUnchanged: boolean; resizeObserverLoops: number }>
}>

it('keeps pre-existing storyboard edges attached on the first visible frame of asynchronous load, culling, reopen and sorting', async () => {
  const { result } = await runElectronRendererAudit<GeometryAudit>({
    label: 'canvas-storyboard-initial-edge-geometry',
    evidenceDirectory: 'storyboard-details-2026-10-19',
    width: 1440,
    height: 1000,
    graphics: 'warp',
    timeoutMs: 60000,
    module: `
import '/src/renderer/src/styles/renderer.css';import '@xyflow/react/dist/style.css';
import {createElement as h,useRef,useState} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {ReactFlow,ReactFlowProvider,Handle,Position,useReactFlow} from '@xyflow/react';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {CanvasStoryboardProvider} from '/src/renderer/src/features/canvas/storyboard/CanvasStoryboardContext.tsx';
import {StoryboardSourceWorkflowNode} from '/src/renderer/src/features/canvas/storyboard/StoryboardSourceWorkflowNode.tsx';
import {toFlowNodes,toFlowEdges} from '/src/renderer/src/workflow/workflowAdapter.ts';
import {createHistory} from '/src/renderer/src/workflow/history.ts';
import {auditBridge,auditCheckpoint,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,setAuditValue as setValue,clickAudit as click,auditButton as button} from '/src/test-support/rendererAuditClient.ts';
const defaults={columns:[],rowHeight:'compact',search:'',sort:'manual'},events=new Set(),pending=[],prefs=new Map();
let phase='cold',active=true,changeVisible,flow,changeDocument;const samples=[],phases=[];
const NativeResizeObserver=window.ResizeObserver;let resizeObserverLoops=0;
window.addEventListener('error',event=>{if(String(event.message).includes('ResizeObserver loop'))resizeObserverLoops++});
const book={book:{bookId:'geometry-book',title:'Restored storyboard',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{},globalContext:'',createdAt:'now',updatedAt:'now'},rows:[0,1,2].map(i=>({rowId:'row-'+i,bookId:'geometry-book',orderKey:i,title:'Shot '+i,shotNumber:String(i+1),revision:1})),columns:[{bookId:'geometry-book',columnId:'description',title:'Description',kind:'text',category:'visual_description',orderKey:0,binding:{purpose:'input'},revision:1},{bookId:'geometry-book',columnId:'picture',title:'Picture',kind:'image',category:'storyboard_frame',orderKey:1,binding:{purpose:'input',role:'reference'},revision:1}],cells:[{cellId:'picture',bookId:'geometry-book',rowId:'row-0',columnId:'picture',valueRevision:1,draftRevision:1,value:{kind:'media',slots:[]}}]};
const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="280" height="160"><rect width="280" height="160" fill="#187b72"/></svg>');
const later=(kind,value)=>new Promise(resolve=>pending.push({kind,resolve:()=>resolve(structuredClone(value))}));
const api={onStoryboardGenerationChanged:()=>()=>{},listStoryboardBookGenerations:async()=>[],getStoryboardBook:()=>later('book',book),onStoryboardChanged:callback=>{events.add(callback);return()=>events.delete(callback)},getStoryboardViewPreferences:({hostId})=>later('preferences',prefs.get(hostId)??defaults),saveStoryboardViewPreferences:async({hostId,preferences})=>prefs.set(hostId,structuredClone(preferences)),getStoryboardCellPreviews:()=>later('media',[{slotId:'slot',versionId:'version',source:{sourceId:'image',mediaKind:'image',name:'Late media',availability:'available',previewUrl:image}}])};
const graph={...createPrimaryWorkflow('geometry-canvas'),id:'geometry-workflow',revision:1,nodes:[{id:'source',type:'storyboard_source',position:{x:30,y:30},data:{bookId:'geometry-book',rowScope:{kind:'all'}}},...[0,1,2].map(i=>({id:'video-'+i,type:'video_generation',position:{x:720,y:120+i*200},data:{label:'Video '+i,prompt:'',modelConfigId:'fixture',generationMode:'reference',resolution:'720p',ratio:'16:9',duration:5,generateAudio:false,enableWebSearch:false,watermark:false,returnLastFrame:false}}))],edges:[0,1,2].map(i=>({id:'edge-'+i,sourceNodeId:'source',sourceHandle:'shot:row-'+i,targetNodeId:'video-'+i,targetHandle:'shotInput',order:0}))};
function Video({id}){return h('article',{style:{width:240,padding:20,background:'var(--surface-raised)',borderRadius:12}},h(Handle,{id:'context-in',type:'target',position:Position.Left}),h('strong',null,id))}
const nodeTypes={storyboard_source:StoryboardSourceWorkflowNode,video_generation:Video};
function Surface(){const [visible,setVisible]=useState(true),history=createHistory(graph),historyRef=useRef(history);changeVisible=setVisible;flow=useReactFlow();changeDocument=()=>{for(const listener of events)listener({bookId:'geometry-book'})};return h(CanvasStoryboardProvider,{props:{api,itemId:'geometry-canvas',onError:error=>{throw Error(error)}},foundation:{history,historyRef,language:'en',providerRuntimeCatalog:{schemaVersion:1,models:[],defaults:{},retiredModels:[]}},commit:()=>true,disabled:false},visible?h(ReactFlow,{nodes:toFlowNodes(graph.nodes),edges:toFlowEdges(graph.edges),nodeTypes,onlyRenderVisibleElements:true,defaultViewport:{x:0,y:0,zoom:1},minZoom:.1,maxZoom:2}):null)}
const root=document.createElement('main');root.className='canvas-workbench';root.style.cssText='height:100vh;width:100vw;position:relative;display:block';document.body.append(root);
function sample(){
 const source=document.querySelector('.storyboard-source-node');if(!source||getComputedStyle(source.closest('.react-flow__node')).visibility!=='visible')return;
 for(const row of source.querySelectorAll('[data-storyboard-preview-row]')){
  const rowId=row.dataset.rowId,handle=source.querySelector('.react-flow__handle[data-handleid="shot:'+rowId+'"]'),path=document.querySelector('.react-flow__edge[data-id="edge-'+rowId.slice(4)+'"] .react-flow__edge-path');
  if(!handle||!path||getComputedStyle(path).visibility==='hidden'||getComputedStyle(path).opacity==='0')continue;
  const rb=row.getBoundingClientRect(),hb=handle.getBoundingClientRect(),matrix=path.getScreenCTM();if(!matrix)continue;const point=path.getPointAtLength(0).matrixTransform(matrix);
  // XYFlow draws from the outer edge of a right-hand port, not its centre.
  const error=Math.hypot(point.x-hb.right,point.y-(rb.top+rb.height/2)),handleError=Math.abs(hb.top+hb.height/2-(rb.top+rb.height/2));
  samples.push({phase,rowId,error:Math.round(error*1000)/1000,handleError:Math.round(handleError*1000)/1000});
 }
}
function monitor(){if(!active)return;requestAnimationFrame(()=>{setTimeout(()=>{sample();monitor()},0)})}monitor();
createRoot(root).render(h(ReactFlowProvider,null,h(Surface)));
async function release(kind){const values=pending.filter(p=>p.kind===kind);pending.splice(0,pending.length,...pending.filter(p=>p.kind!==kind));flushSync(()=>values.forEach(p=>p.resolve()));await paint()}
async function observe(name){phase=name;phases.push(name);await paint();await paint();sample()}
async function ready(){await wait(()=>pending.some(p=>p.kind==='book'),'async book request');await release('book');await release('preferences');await release('media');await wait(()=>document.querySelectorAll('[data-storyboard-preview-row]:not([data-missing])').length===3,'loaded source rows');await paint()}
async function verifyNativeResizeScheduling(){
 auditCheckpoint('source-resize:begin');
 const source=document.querySelector('.storyboard-source-node'),row=source.querySelector('[data-storyboard-preview-row="row-1"]'),host=source.closest('.react-flow__node');
 const originalHeight=source.style.height,originalWidth=source.style.width;
 let rowReads=0,notify,initialDelivered=false;const restorations=[];
 for(const element of source.querySelectorAll('[data-storyboard-preview-row]'))for(const name of ['offsetTop','offsetHeight']){
  let prototype=element,descriptor;while(prototype&&!descriptor){descriptor=Object.getOwnPropertyDescriptor(prototype,name);prototype=Object.getPrototypeOf(prototype)}
  const own=Object.getOwnPropertyDescriptor(element,name),getter=descriptor.get;
  Object.defineProperty(element,name,{configurable:true,get(){rowReads++;return getter.call(this)}});
  restorations.push(()=>{if(own)Object.defineProperty(element,name,own);else delete element[name]});
 }
 // Observe the real row after the production source observer, without wrapping
 // RO. First deliver this observer's baseline and drain earlier viewport/layout
 // measurements so only the controlled row change lies in the measured period.
 const observer=new NativeResizeObserver(entries=>{if(entries.some(entry=>entry.target===row))initialDelivered=true;notify?.(entries)});observer.observe(row);observer.observe(host);
 try{
  await wait(()=>initialDelivered,'native row observer baseline');
  let idleFrames=0,lastReads=rowReads;
  await wait(()=>{idleFrames=lastReads===rowReads?idleFrames+1:0;lastReads=rowReads;return idleFrames>=4},'viewport and native source measurement settled');
  auditCheckpoint('source-resize:baseline-settled');
  // XYFlow publishes its outer-node measurement synchronously. That re-renders
  // the already loaded media children, whose layout effects must not bypass the
  // source scheduler and force another geometry publication in this delivery.
  const hostBefore=rowReads,hostWidth=host.getBoundingClientRect().width;let hostDeliveredReads;
  const hostDelivered=new Promise(resolve=>{notify=entries=>{if(!entries.some(entry=>entry.target===host&&entry.contentRect.width>hostWidth+10))return;notify=undefined;hostDeliveredReads=rowReads;resolve()}});
  source.style.width=(source.offsetWidth+24)+'px';await hostDelivered;
  check(hostDeliveredReads===hostBefore,'Media layout effect synchronously reread source rows during native host delivery: '+JSON.stringify({before:hostBefore,deliveredReads:hostDeliveredReads}));
  await wait(()=>rowReads>hostBefore,'deferred outer-node source geometry publication');await paint();
  source.style.width=originalWidth;await paint();await paint();
  idleFrames=0;lastReads=rowReads;await wait(()=>{idleFrames=lastReads===rowReads?idleFrames+1:0;lastReads=rowReads;return idleFrames>=4},'outer-node source geometry settled');
  // Isolate the following row-only resize from XYFlow's outer-node observer.
  source.style.height=getComputedStyle(source).height;
  const before=rowReads,height=row.getBoundingClientRect().height,hostBounds=source.getBoundingClientRect();let deliveredReads;
  const delivered=new Promise(resolve=>{notify=entries=>{if(!entries.some(entry=>entry.target===row&&entry.contentRect.height===height+24))return;notify=undefined;deliveredReads=rowReads;resolve()}});
  auditCheckpoint('source-resize:row-change');
  row.style.minHeight=(height+24)+'px';await delivered;
  auditCheckpoint('source-resize:row-delivered');
  const resizedHost=source.getBoundingClientRect();
  check(Math.abs(resizedHost.width-hostBounds.width)<.1&&Math.abs(resizedHost.height-hostBounds.height)<.1,'Controlled row resize also changed the XYFlow host size');
  check(deliveredReads===before,'Storyboard RO synchronously read row geometry during native delivery: '+JSON.stringify({before,deliveredReads}));
  await wait(()=>rowReads>before,'deferred source geometry publication');await paint();
  const handle=source.querySelector('.react-flow__handle[data-handleid="shot:row-1"]'),rb=row.getBoundingClientRect(),hb=handle.getBoundingClientRect();
  const path=document.querySelector('.react-flow__edge[data-id="edge-1"] .react-flow__edge-path'),point=path.getPointAtLength(0).matrixTransform(path.getScreenCTM());
  check(Math.abs(hb.top+hb.height/2-rb.top-rb.height/2)<=1.1,'Deferred source port did not follow native row resize');
  check(Math.hypot(point.x-hb.right,point.y-rb.top-rb.height/2)<=1.1,'Deferred edge bounds did not follow native row resize');
  auditCheckpoint('source-resize:geometry-aligned');
  const settled=rowReads;for(let i=0;i<4;i++)await paint();check(rowReads===settled,'Unchanged storyboard geometry did not settle');
  auditCheckpoint('source-resize:idle-after-resize');
  let unmountReads;
  const unmounted=new Promise((resolve,reject)=>{notify=entries=>{
   if(!entries.some(entry=>entry.target===row&&entry.contentRect.height===height+48))return;
   notify=undefined;observer.disconnect();const pendingReads=rowReads;
   auditCheckpoint('source-resize:unmount-notification');
   // Do not remove the ReactFlow tree inside a native broadcast. That artificial
   // layout mutation can itself create skipped ancestor observations. The next
   // task still has to beat the source measurement RAF, which is asserted here.
   setTimeout(()=>{try{
    check(rowReads===pendingReads,'Unmount task ran after the queued source measurement');
    auditCheckpoint('source-resize:unmount-task');
    flushSync(()=>changeVisible(false));unmountReads=rowReads;resolve();
   }catch(error){reject(error)}},0);
  }});
  row.style.minHeight=(height+48)+'px';await unmounted;for(let i=0;i<4;i++)await paint();
  auditCheckpoint('source-resize:unmount-settled');
  check(!document.querySelector('.storyboard-source-node'),'Source did not unmount during the real resize delivery');
  check(rowReads===unmountReads,'Unmount left pending storyboard row measurements');
  check(window.ResizeObserver===NativeResizeObserver,'Native ResizeObserver was replaced');
  check(resizeObserverLoops===0,'Native ResizeObserver loop during storyboard scheduling: '+resizeObserverLoops);
  return {hostDeferredDelivery:true,deferredDelivery:true,geometrySettled:true,cancelledOnUnmount:true,nativeObserverUnchanged:true,resizeObserverLoops};
 }finally{observer.disconnect();for(const restore of restorations)restore();source.style.height=originalHeight;source.style.width=originalWidth}
}
runRendererAudit(async()=>{
 await wait(()=>document.querySelectorAll('.react-flow__edge-path').length===3,'pre-existing edges');await observe('cold-placeholder');await auditBridge().capture('initial-placeholder');
 phase='book-load';await ready();await observe('loaded');await auditBridge().capture('loaded');
 phase='reload';changeDocument();await wait(()=>pending.some(p=>p.kind==='book'),'reload request');await release('book');await observe('reload');
 prefs.set('canvas:geometry-workflow:source',{...defaults,sort:'shot_descending'});
 phase='cull';await flow.setViewport({x:-3000,y:-3000,zoom:1});await wait(()=>!document.querySelector('.storyboard-source-node'),'culled source');await observe('culled');
 phase='uncull';await flow.setViewport({x:0,y:0,zoom:1});await ready();await observe('uncull');
 phase='reopen';flushSync(()=>changeVisible(false));await paint();flushSync(()=>changeVisible(true));await ready();await observe('reopen');
 phase='sort-ascending';await click(button('Storyboard actions'));await click(button('Sort'));await setValue(button('Shot order'),'shot_ascending');await click(button('Done'));await observe('sort-ascending');
 phase='sort-descending';await click(button('Storyboard actions'));await click(button('Sort'));await setValue(button('Shot order'),'shot_descending');await click(button('Done'));await observe('sort-descending');
 check([...document.querySelectorAll('[data-storyboard-preview-row]')].map(row=>row.dataset.rowId).join(',')==='row-2,row-1,row-0','sort changed identity');await auditBridge().capture('sorted-existing-edges');
 for(const zoom of [.75,1.25]){phase='zoom-'+zoom;await flow.setViewport({x:0,y:0,zoom});await observe(phase)}
 check(graph.edges.map(edge=>edge.sourceHandle).join(',')==='shot:row-0,shot:row-1,shot:row-2','existing row identities changed');active=false;sample();
 await flow.setViewport({x:0,y:0,zoom:1});await paint();const resizeScheduling=await verifyNativeResizeScheduling();
 return {samples,failures:samples.filter(s=>s.error>1.1||s.handleError>1.1),phases,resizeScheduling};
});
`,
  })
  expect(result.samples.length).toBeGreaterThan(30)
  expect(result.phases).toContain('reopen')
  expect(result.phases).toContain('uncull')
  expect(result.failures).toEqual([])
  expect(result.resizeScheduling).toEqual({ hostDeferredDelivery: true, deferredDelivery: true, geometrySettled: true, cancelledOnUnmount: true, nativeObserverUnchanged: true, resizeObserverLoops: 0 })
}, 90000)
