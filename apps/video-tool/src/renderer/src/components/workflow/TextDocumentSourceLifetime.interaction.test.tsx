import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps resident node editors and newer drafts untouched after their source picker closes or changes target', async () => {
  const { result } = await runElectronRendererAudit<{
    residentImporters: number
    closedPickerRejected: boolean
    switchedPickerRejected: boolean
    staleSourceDidNotBlockRetry: boolean
    newerDraftPreserved: boolean
    adoptedSources: number
  }>({
    label: 'text-document-source-lifetime',
    evidenceDirectory: 'node-upload-refinement-2026-10-19',
    width: 1100,
    height: 760,
    graphics: 'warp',
    timeoutMs: 65000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ReactFlowProvider} from '@xyflow/react';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {TextGenerationWorkflowNode} from '/src/renderer/src/components/workflow/TextGenerationWorkflowNode.tsx';
import {TextGenerationAttachmentControls} from '/src/renderer/src/components/workflow/TextGenerationAttachmentControls.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,clickAudit,setAuditValue,auditButton} from '/src/test-support/rendererAuditClient.ts';
const nodes=['a','b'].map(letter=>({id:'text-'+letter,type:'text_generation',position:{x:0,y:0},data:{label:'Text '+letter.toUpperCase(),prompt:'Keep prompt '+letter,providerId:'fixture',model:'fixture',temperature:0.5,maxTokens:512,documentText:'Saved body '+letter,attachments:[]}}));
const workflow={...createPrimaryWorkflow('source-lifetime'),nodes,edges:[]};
const entry={entry:{id:'library-text',title:'Library source',revision:1,contentKind:'text',availability:'available',mimeType:'text/plain'},placement:{id:'local-text',scope:{kind:'local'}}};
const pending=[],closedComposers=[],updates=[];let controls;
window.videoTool={
 listWorkbenchLibrary:async()=>({items:[entry],total:1}),
 previewWorkbenchLibrary:async()=>({entry:entry.entry,kind:'text',text:'Imported source body'}),
 importTextGenerationInput:request=>new Promise(resolve=>pending.push({request,resolve}))
};
const actions={language:'en',workflow,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),textModelOptions:[],getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,onRunNode:()=>{},getRunDisabledReason:()=>undefined,onCloseNodeComposer:options=>closedComposers.push(options),onUpdateText:(id,patch)=>updates.push({id,patch})};
function Surface(){
 const [selected,setSelected]=useState('text-a'),[visible,setVisible]=useState(true);controls={setSelected,setVisible};
 const node=nodes.find(candidate=>candidate.id===selected);
 return h(WorkflowNodeActionsProvider,{value:actions},
  h('main',{className:'canvas-workbench',style:{height:'100%',padding:20}},
   h('div',{id:'resident-nodes',style:{display:'flex',gap:20}},...nodes.map(item=>h(TextGenerationWorkflowNode,{key:item.id,id:item.id,data:item.data,selected:item.id===selected}))),
   visible?h('div',{id:'top-tools',className:'canvas-node-top-tools',style:{position:'fixed',top:30,right:30}},h(TextGenerationAttachmentControls,{node,disabled:false,uploadOnly:true})):null));
}
const host=document.createElement('div');document.body.append(host);createRoot(host).render(h(ReactFlowProvider,null,h(Surface)));
const editor=id=>document.querySelector('dialog[open] textarea[data-text-document-node-id="'+id+'"]');
const dialog=id=>editor(id)?.closest('dialog');
async function openBody(id){await clickAudit(host.querySelector('[data-resident-id="'+id+'"] .workflow-node-keyboard-activation'));await wait(()=>editor(id),'resident editor '+id)}
async function closeBody(id){await clickAudit(auditButton('Cancel',dialog(id)));await wait(()=>!editor(id),'closed resident editor '+id)}
async function beginSource(){
 await paint();const before=pending.length;await clickAudit(host.querySelector('#top-tools .node-upload-trigger'));
 await wait(()=>document.querySelector('.node-upload-menu'),'upload menu');
 await clickAudit(auditButton('Library',document.querySelector('.node-upload-menu')));
 await wait(()=>document.querySelector('.asset-selection-drawer [data-selection-id="local-text"]'),'library source');
 await clickAudit(document.querySelector('.asset-selection-drawer [data-selection-id="local-text"]'));
 await wait(()=>pending.length===before+1,'pending Main original');return pending.at(-1);
}
function settle(source){const hash='b'.repeat(64);source.resolve({kind:'markdown',inputId:hash,contentHash:hash,contentIdentity:'sha256:'+hash,name:source.request.name,sizeBytes:source.request.bytes.length,characterCount:new TextDecoder().decode(source.request.bytes).length})}
async function markNodes(){await wait(()=>host.querySelectorAll('.workflow-node-text-generator').length===2,'two resident nodes');[...host.querySelectorAll('.workflow-node-text-generator')].forEach((node,index)=>node.dataset.residentId=nodes[index].id)}
runRendererAudit(async()=>{
 await markNodes();const residentInputs=[...host.querySelectorAll('input[accept=".md,text/markdown"]')];check(residentInputs.length===2,'Both node importers must stay mounted');
 const closed=await beginSource();flushSync(()=>controls.setVisible(false));await wait(()=>!document.querySelector('.asset-selection-drawer'),'picker host closed');
 await openBody('text-b');setAuditValue(editor('text-b'),'Unsaved B draft 中文');await paint();settle(closed);await paint();await paint();
 check(!editor('text-a')&&editor('text-b')?.value==='Unsaved B draft 中文'&&closedComposers.length===0,'Closed source picker reopened its old editor or changed the newer draft');
 check(residentInputs.every(input=>input.isConnected),'Closing picker also unmounted a resident importer');await auditBridge().capture('closed-picker-keeps-newer-editor');await closeBody('text-b');
 flushSync(()=>controls.setVisible(true));await paint();const switched=await beginSource();flushSync(()=>controls.setSelected('text-b'));await wait(()=>!document.querySelector('.asset-selection-drawer'),'picker target switched');
 await openBody('text-b');setAuditValue(editor('text-b'),'Newer B draft after target switch');await paint();settle(switched);await paint();await paint();
 check(!editor('text-a')&&editor('text-b')?.value==='Newer B draft after target switch'&&closedComposers.length===0,'Switched source picker adopted into its old resident editor');
 check(residentInputs.every(input=>input.isConnected),'Target switch remounted importer and masked stale-source behavior');await auditBridge().capture('switched-picker-keeps-newer-editor');await closeBody('text-b');
 flushSync(()=>controls.setSelected('text-a'));await paint();const abandoned=await beginSource();flushSync(()=>controls.setVisible(false));await paint();flushSync(()=>controls.setVisible(true));await paint();
 const retry=await beginSource();check(retry!==abandoned,'Stale source blocked fresh import in the same resident node');settle(retry);await wait(()=>editor('text-a'),'explicit retry staged');
 check(editor('text-a').value==='Imported source body'&&closedComposers.length===1,'Explicit current source did not stage one document');setAuditValue(editor('text-a'),'New local A draft 中文输入');await paint();settle(abandoned);await paint();await paint();
 check(editor('text-a')?.value==='New local A draft 中文输入'&&closedComposers.length===1,'Older source replaced the newer imported/editing draft');
 check(nodes.every((node,index)=>node.data.prompt==='Keep prompt '+['a','b'][index]&&node.data.attachments.length===0)&&updates.length===0,'Source imports changed prompt or generation attachments');
 await auditBridge().capture('retry-keeps-current-editing-draft');
 return{residentImporters:residentInputs.length,closedPickerRejected:true,switchedPickerRejected:true,staleSourceDidNotBlockRetry:true,newerDraftPreserved:true,adoptedSources:closedComposers.length};
});
`,
  })
  expect(result).toEqual({
    residentImporters: 2,
    closedPickerRejected: true,
    switchedPickerRejected: true,
    staleSourceDidNotBlockRetry: true,
    newerDraftPreserved: true,
    adoptedSources: 1,
  })
}, 85000)
