import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('retains media references without parsing controls and preserves capability preflight across model changes', async () => {
  const { result } = await runElectronRendererAudit<{ preserved: boolean; calls: number; parserControls: number }>({
    label: 'ui-simplification-2026-10-23-text-media-references', width: 1100, height: 760, graphics: 'warp', timeoutMs: 60_000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';
import {createPrimaryWorkflow,resolveWorkflowTextInputPolicy} from '@hoodmagic/video-core';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {TextGenerationAttachmentControls} from '/src/renderer/src/components/workflow/TextGenerationAttachmentControls.tsx';
import {textInputRunDisabledReason} from '/src/renderer/src/components/workflow/textInputPresentation.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,clickAudit} from '/src/test-support/rendererAuditClient.ts';
let snapshot, calls=0;
const identity=letter=>({inputId:letter.repeat(64),contentHash:letter.repeat(64),contentIdentity:'sha256:'+letter.repeat(64)});
const initial={id:'text',type:'text_generation',position:{x:0,y:0},data:{label:'Text',prompt:'Describe',modelConfigId:'m',providerId:'p',model:'exact',temperature:0.5,maxTokens:200,attachments:[
{kind:'video',...identity('a'),name:'source.mp4',mimeType:'video/mp4',sizeBytes:100,durationSeconds:10,processing:{mode:'native',startSeconds:0,endSeconds:10,maxFrames:1}},
{kind:'audio',...identity('b'),name:'voice.wav',mimeType:'audio/wav',sizeBytes:100,durationSeconds:10,processing:{mode:'native'}}
]}};
const base=resolveWorkflowTextInputPolicy({supportsImageInput:true});
function Harness(){
 const [node,setNode]=useState(initial),[supported,setSupported]=useState(true),[open,setOpen]=useState(true);
 snapshot=node;
 const policy={...base,video:{...base.video,nativeSupported:supported,nativeMaxBytes:1024},audio:{...base.audio,mode:supported?'native':'transcription-required',maxBytes:1024,maxReferences:1}};
 const workflow={...createPrimaryWorkflow('media-reference-ui'),nodes:[node]},models=[{id:'m',providerId:'p',model:'exact',label:'Exact fixture',inputPolicy:policy}];
 const actions={language:'en',workflow,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),textModelOptions:models,getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,onRunNode:()=>{calls++},getRunDisabledReason:()=>undefined,onUpdateText:(_,patch)=>setNode(current=>({...current,data:{...current.data,...patch}}))};
 return h(WorkflowNodeActionsProvider,{value:actions},h('button',{id:'switch',onClick:()=>setSupported(v=>!v)},'Switch model'),h('button',{id:'toggle',onClick:()=>setOpen(v=>!v)},open?'Close controls':'Open controls'),h('output',{'data-fixture-reason':true},textInputRunDisabledReason(workflow,node,models,'en')??'ready'),open?h(TextGenerationAttachmentControls,{node,disabled:false}):null);
}
const host=document.createElement('div');host.style.padding='24px';document.body.append(host);createRoot(host).render(h(Harness));
const parserControls=()=>document.querySelectorAll('.canvas-text-video-sampling,.canvas-text-audio-processing,[aria-label="Video processing"],[aria-label="Audio processing"]').length;
runRendererAudit(async()=>{
 await wait(()=>document.body.textContent.includes('source.mp4')&&document.body.textContent.includes('voice.wav'),'saved reference chips');
 const saved=JSON.stringify(snapshot);
 check(parserControls()===0,'Media introduced parsing settings');
 check(!document.querySelector('.canvas-text-attachments__error'),'Panel rendered technical validation output');
 check(document.querySelector('[data-fixture-reason]').textContent==='ready','existing supported native draft blocked');
 await clickAudit(document.getElementById('switch'));
 check(document.querySelector('[data-fixture-reason]').textContent.includes('native video'),'unsupported native draft bypassed preflight');
 check(parserControls()===0&&JSON.stringify(snapshot)===saved,'model change mutated saved processing or added settings');
 await clickAudit(document.getElementById('toggle'));await clickAudit(document.getElementById('toggle'));
 check(JSON.stringify(snapshot)===saved&&parserControls()===0,'reopening changed references or settings');
 await clickAudit(document.getElementById('switch'));
 check(document.querySelector('[data-fixture-reason]').textContent==='ready','restored compatible model not ready');
 check(calls===0,'UI or model changes generated a request');
 await paint();await auditBridge().capture('media-references-without-parser-settings');
 return {preserved:JSON.stringify(snapshot)===saved,calls,parserControls:parserControls()};
});`,
  })
  expect(result).toEqual({ preserved: true, calls: 0, parserControls: 0 })
}, 90_000)
