import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {frameFixture} from '@hoodmagic/video-core/src/test-support/frameInputsFixture';
import {CanvasFrameSlots} from '/src/renderer/src/features/canvas/components/CanvasFrameSlots.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
let api,mutations=0,pick;const calls=[],lists=[];
const snapshot=(workflowId,id='snapshot-A')=>({id,workflowId,workspaceItemId:'project',sourceNodeId:'A',mediaKind:'image',name:'Imported A',
 outputs:[{id:'one',index:0,mediaKind:'image',role:'image',name:'One'},{id:'two',index:1,mediaKind:'image',role:'image',name:'Two'}],
 sourceSummary:{label:'Imported'},createdAt:'2026-10-06T00:00:00Z'});
let currentSnapshot='snapshot-A';
window.videoTool={
 listImportedCanvasResults:async workflowId=>{lists.push(workflowId);return [snapshot(workflowId,currentSnapshot)]},
 previewImportedCanvasResult:(workflowId,reference)=>new Promise((resolve,reject)=>calls.push({workflowId,reference,resolve,reject})),
};
const initial=frameFixture();initial.nodes.find(n=>n.id==='video').data.frameInputs={version:1,slots:[{role:'first_frame',edgeId:'edge-A',sourceNodeId:'A',source:{kind:'imported',snapshotId:'snapshot-A',outputId:'two'}}]};
initial.nodes.find(n=>n.id==='A').importedSelection={mode:'pinned',snapshotId:'snapshot-A',outputId:'two'};
function App(){
 const [workflow,setWorkflow]=useState(initial);
 const update=(id,patch)=>{mutations++;setWorkflow(value=>({...value,nodes:value.nodes.map(n=>n.id===id?{...n,data:{...n.data,...patch}}:n)}))};
 api={get workflow(){return workflow},editPrompt:()=>setWorkflow(value=>({...value,nodes:value.nodes.map(n=>n.id==='video'?{...n,data:{...n.data,prompt:'Unrelated prompt change'}}:n)})),
  switchProject:projectId=>setWorkflow(value=>({...value,projectId,nodes:value.nodes.map(n=>n.id==='video'?{...n,data:{...n.data,frameInputs:{version:1,slots:[{role:'first_frame',edgeId:'edge-A',sourceNodeId:'A',source:{kind:'imported',snapshotId:currentSnapshot,outputId:'two'}}]}}}:n)})),
  switchNode:()=>setWorkflow(value=>({...value,nodes:value.nodes.map(n=>n.id==='video'?{...n,id:'video-next'}:n),edges:value.edges.map(e=>({...e,targetNodeId:'video-next'}))})),
  switchCandidate:()=>{currentSnapshot='snapshot-B';setWorkflow(value=>({...value,nodes:value.nodes.map(n=>n.id==='A'?{...n,importedSelection:{mode:'pinned',snapshotId:'snapshot-B',outputId:'two'}}:n)}))}};
 const noop=()=>{};
 const value={workflow,language:'en',mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),imageGenerationViews:new Map(),
  onOpenContextPicker:(id,handle,type,anchor,role)=>{pick={id,handle,type,anchor,role}},getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:noop,onPromptMentionSelect:()=>false,onRunNode:noop,getRunDisabledReason:()=>undefined,onUpdateVideo:update};
 return h(WorkflowNodeActionsProvider,{value},h('main',{style:{padding:'24px',color:'var(--text-primary)'}},h(CanvasFrameSlots,{node:workflow.nodes.find(n=>n.type==='video_generation')})));
}
const root=document.createElement('div');document.body.append(root);createRoot(root).render(h(App));
const button=label=>[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===label||b.textContent.trim()===label);
const click=async el=>{check(el&&!el.disabled,'Click target unavailable');el.focus();el.click();await paint()};
const resolve=(call,image=0,availability='available')=>call.resolve({reference:call.reference,name:'Imported image',mediaKind:'image',availability,sourceLabel:'Imported',
 ...(availability==='available'?{mediaUrl:'hoodmagic-image://artifact/ui-image-'+image}:{})});
runRendererAudit(async()=>{
 await wait(()=>calls.length===2,'initial imported preview requests');
 const img=()=>document.querySelector('[data-frame-role=first_frame] img');
 await click(button('First frame: Replace'));check(pick.role==='first_frame'&&pick.id==='video'&&!document.querySelector('[role=dialog]'),'replacement must open direct canvas selection');
 resolve(calls[0],0);await paint();check(!img(),'other output must not substitute pinned two while loading');
 calls[1].reject(Error('Fixture projection failure'));await paint();check(document.body.textContent.includes('Preview failed'),'failed preview must remain distinct');check(!document.body.textContent.includes('Original unavailable'),'preview failure must not claim missing original');
 await click(button('Retry preview'));await wait(()=>calls.length===3,'exact retry');check(calls[2].reference.outputId==='two','retry wrong output');resolve(calls[2],1);await wait(()=>img()?.naturalWidth>0,'retried selected output');
 check(mutations===0,'preview failure must not change slot identity');
 const before=calls.length,listed=lists.length;api.editPrompt();await paint();check(calls.length===before&&lists.length===listed,'unrelated edits requery previews');
 api.switchProject('project-two');await wait(()=>calls.length===5,'second owner requests');api.switchProject('project-three');await wait(()=>calls.length===7,'third owner requests');
 resolve(calls[5],2);resolve(calls[6],2);await wait(()=>img()?.naturalWidth>0,'current pinned preview');resolve(calls[3],0);resolve(calls[4],0);await paint();check(img().getAttribute('src')==='hoodmagic-image://artifact/ui-image-2','late old-project preview replaced pinned current image');
 api.switchNode();await wait(()=>calls.length===9,'new node requests');api.switchCandidate();await wait(()=>calls.length===11,'new candidate requests');resolve(calls[9],1);resolve(calls[10],1);await paint();resolve(calls[7],0);resolve(calls[8],0);await paint();
 await click(button('First frame: Replace'));check(pick.id==='video-next'&&pick.role==='first_frame'&&!document.querySelector('[role=dialog]'),'late candidate context reopened an old target');
 check(api.workflow.nodes.find(n=>n.type==='video_generation').data.frameInputs.slots[0].source.snapshotId==='snapshot-A','source candidate change must not rewrite fixed imported slot');
 await auditBridge().capture('imported-pinned-frame');
 return {incrementalPreview:true,previewNotOriginalMissing:true,exactRetry:true,cachedUnrelatedEdit:true,lateProjectIgnored:true,lateNodeCandidateIgnored:true,exactImportedSelection:true,mutations};

});
`

it('captures imported project, target and output identities; ignores late previews and retries without mislabeling originals', async () => {
  const audit = await runElectronRendererAudit<{
    incrementalPreview: boolean
    previewNotOriginalMissing: boolean
    exactRetry: boolean
    cachedUnrelatedEdit: boolean
    lateProjectIgnored: boolean
    lateNodeCandidateIgnored: boolean
    exactImportedSelection: boolean
    mutations: number
  }>({ label: 'frames-imported-preview-isolation', module, width: 1264, height: 781, timeoutMs: 60_000 })
  expect(audit.result).toMatchObject({
    incrementalPreview: true,
    previewNotOriginalMissing: true,
    exactRetry: true,
    cachedUnrelatedEdit: true,
    lateProjectIgnored: true,
    lateNodeCandidateIgnored: true,
    exactImportedSelection: true,
    mutations: 0,
  })
}, 70_000)
