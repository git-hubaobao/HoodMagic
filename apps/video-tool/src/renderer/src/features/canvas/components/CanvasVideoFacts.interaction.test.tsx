import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'
const module=`
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';import{createRoot}from'react-dom/client';
import{CanvasVideoOperationComposer}from'/src/renderer/src/features/canvas/components/CanvasVideoOperationComposer.tsx';
import{WorkflowNodeActionsProvider}from'/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import{auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit}from'/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');host.style.cssText='padding:100px 30px;max-width:760px';document.body.append(host);
const node={id:'target',type:'video_generation',position:{x:0,y:0},data:{label:'Extend',generationMode:'extend',modelConfigId:'model',duration:5,ratio:'adaptive',resolution:'720p',primarySource:{kind:'asset',assetId:'retained'}}};
const workflow={id:'w',projectId:'p',nodes:[node],edges:[],revision:1};let calls=0;
window.videoTool={listAssets:async()=>({items:[{id:'retained',name:'Retained video',assetType:'Video',status:'Active',url:'hoodmagic-media://artifact/fixture-video'}]}),getVideoGenerationNodeView:async()=>{calls++;return{runtimeV2Enabled:true,runs:[],artifacts:[],inputMediaFacts:{'asset:retained':calls===1?{state:'failed'}:{state:'ready',durationSeconds:8}}}}};
const actions={language:'en',workflow,mutationsDisabled:false,runsByNodeId:new Map(),videoGenerationViews:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),videoModelOptions:[{id:'model',label:'Model',model:'wan3.0-video',operations:{extend:'ready'},durationMin:2,durationMax:30,inputRules:{operationDurationPolicy:{extend:{min:2,max:30,inputOutputBudgetSeconds:30,supportsAuto:false}}}}],getMentionCandidates:()=>[],onUpdateVideo:()=>{throw Error('facts must not mutate saved parameters')}};
createRoot(host).render(h(WorkflowNodeActionsProvider,{value:actions},h(CanvasVideoOperationComposer,{node,disabled:false,onError:()=>{}})));
runRendererAudit(async()=>{
 const retry=await wait(()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Retry'&&calls===1),'terminal retry');check(calls===1,'single read');check(!host.textContent.includes('Reading source duration'),'no permanent loading');await auditBridge().capture('facts-failed-retry');retry.click();
 await wait(()=>calls===2&&!host.querySelector('[role=status]'),'facts recovered');const trigger=host.querySelector('.video-duration-trigger');check(trigger,'duration control');trigger.click();await paint();const number=document.querySelector('.video-duration-controls input[type=number]');check(number&&!number.disabled,'duration restored');check(number.value==='5','saved duration preserved');check(number.max==='22','authoritative source budget');await auditBridge().capture('facts-ready-duration-restored');for(const layout of [{width:980,height:640,zoom:1.25,theme:'light'},{width:1264,height:781,zoom:1.5,theme:'dark'}]){await auditBridge().viewport(layout);document.documentElement.dataset.theme=layout.theme;await paint();const panel=document.querySelector('.video-parameter-popover').getBoundingClientRect();check(panel.left>=0&&panel.right<=innerWidth&&panel.top>=0&&panel.bottom<=innerHeight,'facts panel fits viewport');await auditBridge().capture('facts-'+layout.width+'-'+layout.theme+'-'+Math.round(layout.zoom*100));}return{calls,savedDuration:node.data.duration,max:number.max};
});`
describe('Canvas retained video facts terminal recovery in Electron',()=>{
 it('shows failure and retry then restores the same saved duration with authoritative budget',async()=>{
  const audit=await runElectronRendererAudit<{calls:number;savedDuration:number;max:string}>({label:'retained-video-facts',module,width:1264,height:781,graphics:'warp'})
  expect(audit.result).toEqual({calls:2,savedDuration:5,max:'22'})
 },90000)
})
