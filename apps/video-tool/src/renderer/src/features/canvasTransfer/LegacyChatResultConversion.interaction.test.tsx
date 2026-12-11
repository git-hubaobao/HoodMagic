import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

// Actual React/Chromium and production Provider, node components and menus.
// The bridge is synthetic: this is not a production Main/package acceptance.
const module = `
import {createElement as h,StrictMode,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ReactFlowProvider} from '@xyflow/react';
import {createCanvasPrimaryWorkflow} from '@hoodmagic/video-core';
import {ImportedCanvasResultsProvider,useImportedCanvasResults} from '/src/renderer/src/features/projects/ImportedCanvasResultsContext.tsx';
import {ImageResultWorkflowNode} from '/src/renderer/src/components/workflow/ImageResultWorkflowNode.tsx';
import {ImportedResultWorkflowNode} from '/src/renderer/src/features/projects/ImportedResultWorkflowNode.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {CanvasContextMenu} from '/src/renderer/src/components/workflow/CanvasContextMenu.tsx';
import {LegacyChatResultConversionMenu} from '/src/renderer/src/features/canvasTransfer/LegacyChatResultConversionControls.tsx';
import {ChatResultCanvasTransferError} from '/src/shared/ipc/chatResultCanvasTransfer.ts';
import {legacyCanvasConversionCopy} from '/src/renderer/src/i18n/features/legacyCanvasConversion.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,visibleAuditElement as visible,auditButton as button,clickAudit as click,escapeAudit as escape,assertWithinViewport,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';

const host=document.createElement('main');
host.className='canvas-stage canvas-workbench';
host.style.cssText='padding:64px 16px;position:relative;min-height:100dvh';
document.body.append(host);
const root=createRoot(host);
const source={kind:'image_artifact',workspaceItemId:'accepted-chat',taskId:'accepted-task',artifactId:'accepted-image'};
const deferred=()=>{let resolve;const promise=new Promise(yes=>resolve=yes);return{promise,resolve}};
const key=async keyCode=>{await auditBridge().input({type:'keyDown',keyCode});await auditBridge().input({type:'keyUp',keyCode});await paint()};
let language='zh',workflow,controller,sourceWait,mode='unknown',lookupFails=false,flushes=0;
let conversions=[],lookups=[],globalLookups=0,closeMenu;
// A deliberately different global Canvas must never supply command identity.
window.videoTool={getWorkflowForCanvasItem(){globalLookups++;throw new Error('Global Canvas fallback forbidden')}};
const receipt=request=>({state:'published',conversion:true,...request,targetWorkspaceItemId:workflow.projectId,targetTitle:workflow.name,runId:'V1-run',artifactId:'V1-artifact',graphRevision:request.expectedGraphRevision+1});
const api={
  async listImportedCanvasResults(){return []},
  async previewImportedCanvasResult(){return {availability:'missing',mediaKind:'image',name:'Preserved imported original'}},
  async exportImportedCanvasResult(){throw new Error('No implicit original export')},
  async getWorkflowForCanvasItem(){globalLookups++;throw new Error('No imported/global lookup during conversion')},
  async getChatResultCanvasLegacySource(request){
    lookups.push(request);
    if(request.nodeId==='ordinary-result')return undefined;
    return sourceWait.promise;
  },
  async convertChatResultCanvasNode(request){
    conversions.push(structuredClone(request));
    if(mode==='rejected')throw new ChatResultCanvasTransferError('transfer_original_missing',false);
    if(mode==='unknown')throw new Error('PRIVATE_DIAGNOSTIC C:/private/secret-token');
    return receipt(request);
  },
  async getChatResultCanvasTransferReceipt(){
    if(lookupFails)throw new Error('Receipt query unavailable');
    return undefined;
  },
  onChatResultCanvasTransferred(){return()=>{}},
};
function Probe(){controller=useImportedCanvasResults().legacyConversion;return null}
function Nodes(){
  const [context,setContext]=useState(false);
  closeMenu=()=>setContext(false);
  return h('section',null,
    h('div',{style:{display:'flex',alignItems:'start',gap:12,flexWrap:'wrap'}},
      h('div',{'data-audit-node':'legacy-image',onContextMenu:event=>{event.preventDefault();setContext(true)}},
        h(ImageResultWorkflowNode,{id:'legacy-image',type:'image_result',data:workflow.nodes[0].data,selected:true})),
      h('div',{'data-audit-node':'legacy-imported'},
        h(ImportedResultWorkflowNode,{id:'legacy-imported',type:'imported_result',data:workflow.nodes[1].data,selected:false}))),
    h('div',{'data-audit-node':'ordinary-result'},'Ordinary result',h(LegacyChatResultConversionMenu,{nodeId:'ordinary-result'})),
    context?h(CanvasContextMenu,{language,mutationsDisabled:false,state:{
      target:{kind:'node',id:'legacy-image',nodeType:'image_result'},clientPoint:{x:30,y:65},flowPoint:{x:0,y:0},
    },stageElement:host,onCommand:()=>{},onClose:closeMenu}):null);
}
const mount=async()=>{
  const actions={language,workflow,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),
    getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,onRunNode:()=>{},getRunDisabledReason:()=>undefined};
  flushSync(()=>root.render(h(StrictMode,null,h(ReactFlowProvider,null,h(WorkflowNodeActionsProvider,{value:actions},
    h(ImportedCanvasResultsProvider,{api,workflow,language,readWorkflow:()=>workflow,
      flushWorkflow:async()=>{flushes++;return structuredClone(workflow)},adoptWorkflow:()=>{throw new Error('Renderer must not adopt conversion response')}},
      h(Probe),h(Nodes)))))));
  await paint();
};
const unmount=async()=>{flushSync(()=>root.render(null));await paint()};
const initialize=async suffix=>{
  await unmount();
  sourceWait=deferred();conversions=[];lookups=[];mode='unknown';lookupFails=false;flushes=0;
  const image={id:'legacy-image',type:'image_result',position:{x:0,y:0},data:{name:'Kept image name',source:{kind:'image_artifact',artifactId:'accepted-image'},
    snapshot:{id:'accepted-image',taskId:'accepted-task',outputId:'image-output',outputIndex:0,mimeType:'image/png',sizeBytes:42,source:'provider_url',promotions:[],createdAt:'2026-10-01T00:00:00.000Z'}}};
  const imported={id:'legacy-imported',type:'imported_result',position:{x:340,y:0},data:{name:'Kept imported name',mediaKind:'image',reference:{snapshotId:'snapshot',outputId:'output'}}};
  workflow={...createCanvasPrimaryWorkflow('owned-canvas-'+suffix),revision:7,nodes:[image,imported,{...image,id:'ordinary-result'}]};
  await mount();
};
const trigger=id=>visible('.legacy-chat-conversion-menu[data-legacy-conversion-node-id="'+id+'"] .action-menu-trigger');
const feedback=id=>visible('.legacy-chat-conversion-feedback[data-legacy-conversion-node-id="'+id+'"]');
const verifyReady=async()=>{
  check(!trigger('legacy-image')&&!trigger('legacy-imported'),'Loading provenance exposed conversion');
  sourceWait.resolve(source);
  await wait(()=>trigger('legacy-image')&&trigger('legacy-imported'),'child-before-parent and StrictMode verified menus');
  check(!trigger('ordinary-result'),'No-provenance ordinary node exposed conversion');
  check(lookups.every(row=>row.workflowId===workflow.id),'Source used the global current Canvas');
};
const feedbackFits=()=>{
  const box=feedback('legacy-image').getBoundingClientRect();
  const article=visible('[data-audit-node="legacy-image"] article').getBoundingClientRect();
  check(box.height>0&&box.top>=article.top-1&&box.bottom<=article.bottom+1&&box.right<=article.right+1,'Local recovery feedback clipped the result node');
};

runRendererAudit(async()=>{
  const cases=[];
  for(const lang of ['zh','en'])for(const zoom of [1,1.5]){
    language=lang;document.documentElement.lang=lang;document.documentElement.dataset.theme=lang==='zh'?'dark':'light';
    await auditBridge().viewport({width:1264,height:781,zoom});
    await initialize(lang+'-'+zoom);
    await verifyReady();
    const importedTrigger=trigger('legacy-imported'),importedBox=importedTrigger.getBoundingClientRect();
    check(getComputedStyle(importedTrigger).pointerEvents!=='none','Imported conversion menu inherits decorative header pointer-events:none');
    const pointer={x:Math.round(importedBox.left+importedBox.width/2),y:Math.round(importedBox.top+importedBox.height/2)};
    const hit=document.elementFromPoint(pointer.x,pointer.y);
    check(hit===importedTrigger||importedTrigger.contains(hit),'Imported conversion trigger is not a real pointer target');
    const nativePointer={x:Math.round(pointer.x*zoom),y:Math.round(pointer.y*zoom)};
    await auditBridge().input({type:'mouseMove',...nativePointer});
    await auditBridge().input({type:'mouseDown',...nativePointer,button:'left',clickCount:1});
    await auditBridge().input({type:'mouseUp',...nativePointer,button:'left',clickCount:1});
    await wait(()=>visible('[role="menuitem"]'),'native pointer opens imported conversion');
    await escape();
    const c=legacyCanvasConversionCopy(language),imageTrigger=trigger('legacy-image');
    imageTrigger.focus();await key('Space');
    const item=await wait(()=>visible('[role="menuitem"]'),'real node command menu');
    check(item.textContent.trim()===c.convert&&document.activeElement===item,'Bilingual command or menu focus incorrect');
    assertWithinViewport(visible('.action-menu-popover'),'Node conversion menu');
    await escape();check(document.activeElement===imageTrigger,'Escape did not restore the node trigger focus');
    check(conversions.length===0&&flushes===0,'Opening/cancelling a menu mutated the graph');

    visible('[data-audit-node="legacy-image"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
    await paint();
    const contextMenu=await wait(()=>visible('.canvas-context-menu'),'real context menu');
    check([...contextMenu.querySelectorAll('[role="menuitem"]')].some(item=>item.textContent.trim()===c.convert),'Context menu lost verified conversion');
    assertWithinViewport(contextMenu,'Context conversion menu');await escape();
    check(!visible('.canvas-context-menu')&&conversions.length===0,'Context cancel mutated or stayed open');

    await click(imageTrigger);await key('Enter');
    await wait(()=>feedback('legacy-image')?.dataset.legacyConversionStatus==='uncertain','unknown outcome feedback');
    const frozen=conversions[0];
    check(conversions.length===1&&flushes===1&&frozen.workflowId===workflow.id&&frozen.expectedGraphRevision===7,'Conversion used another Canvas or duplicate submission');
    check(!feedback('legacy-image').textContent.includes('PRIVATE_DIAGNOSTIC')&&!feedback('legacy-image').textContent.includes('secret-token'),'Raw diagnostics reached UI');
    feedbackFits();
    await click(trigger('legacy-imported'));
    const blocked=await wait(()=>visible('[role="menuitem"]'),'blocked second node menu');
    check(blocked.disabled,'An unresolved operation did not lock another node');await escape();

    // Persisted unknown outcome reconnect is query-only, including StrictMode.
    await unmount();await mount();await paint();
    check(conversions.length===1,'Reconnect automatically replayed a mutation');
    await wait(()=>feedback('legacy-image')?.dataset.legacyConversionStatus==='uncertain','remounted recovery feedback');
    feedbackFits();
    await auditBridge().capture('legacy-unknown-'+lang+'-'+String(zoom).replace('.',''));
    mode='success';await click(button(c.recover,feedback('legacy-image')));
    await wait(()=>feedback('legacy-image')?.dataset.legacyConversionStatus==='published','same operation recovery');
    check(conversions.length===2&&JSON.stringify(conversions[1])===JSON.stringify(frozen)&&flushes===1,'Recovery changed operationId/node/revision');
    check(!trigger('legacy-image')&&!controller.snapshot().pending,'Published conversion left a new conversion command/pending lock');
    const history=visible('[data-audit-node="legacy-imported"] .imported-history-control button');
    check(history,'Imported history/original control was removed');
    await click(history);await wait(()=>visible('[role="dialog"]'),'preserved imported original/history dialog');await escape();
    cases.push({language,zoom});
  }
  language='en';await auditBridge().viewport({width:1264,height:781,zoom:1});await initialize('terminal');
  await verifyReady();mode='rejected';lookupFails=true;
  await click(trigger('legacy-image'));await key('Enter');
  await wait(()=>feedback('legacy-image')?.dataset.legacyConversionStatus==='uncertain','failed terminal receipt lookup');
  check(button('Check result',feedback('legacy-image')),'Nonretryable outcome lacked query-only action');
  lookupFails=false;
  await unmount();await mount();
  await wait(()=>feedback('legacy-image')?.dataset.legacyConversionStatus==='failed','certified unpublished result released on reconnect');
  check(conversions.length===1&&!controller.snapshot().pending,'Known terminal rejection replayed or remained locked');
  await click(trigger('legacy-imported'));
  check(!visible('[role="menuitem"]').disabled,'Certified non-publication did not unlock another result');
  await escape();await auditBridge().capture('legacy-terminal-unpublished-unlocked');
  check(globalLookups===0,'Conversion used a global or imported Canvas fallback');
  await unmount();
  return {cases:cases.length,strictMode:true,contextMenu:true,unknownSameOperationRecovery:true,terminalUnpublishedRelease:true,globalLookups};
});
`

it('uses real Electron menus and StrictMode for provenance, local feedback, same-ID recovery and terminal release', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'legacy-chat-conversion',
    module,
    graphics: 'warp',
    timeoutMs: 90_000,
  })
  expect(result).toEqual({
    cases: 4,
    strictMode: true,
    contextMenu: true,
    unknownSameOperationRecovery: true,
    terminalUnpublishedRelease: true,
    globalLookups: 0,
  })
}, 120_000)
