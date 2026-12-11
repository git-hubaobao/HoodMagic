import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h,StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {useChatResultCanvasTransfer} from '/src/renderer/src/features/canvasTransfer/useChatResultCanvasTransfer.ts';
import {AddChatResultToCanvasDialog} from '/src/renderer/src/features/canvasTransfer/AddChatResultToCanvasDialog.tsx';
import {ChatResultCanvasTransferNotice} from '/src/renderer/src/features/canvasTransfer/ChatResultCanvasTransferNotice.tsx';
import {ChatResultCanvasTransferError} from '/src/shared/ipc/chatResultCanvasTransfer.ts';
import {realClick,viewport,key} from '/src/renderer/src/uiOptimizationAuditHelpers.ts';
import {auditBridge,assertAudit as check,waitForAudit as wait,auditButton as button,setAuditValue as setValue,nextPaint as paint,assertWithinViewport,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');host.style.cssText='padding:24px';document.body.append(host);const root=createRoot(host);
const calls=[],opened=[],receipts=new Map(),listeners=new Set(),layouts=[];
let options=[],loadFailure=false,holdLoad=false,releaseLoad,holdAdd=false,releaseAdd,addFailure=false,targetFailure=false,receiptFailure=false,openFailure=false,subscribed=0,unsubscribed=0,current,lang='en';
const target=(id,folder)=>({workspaceItemId:id,workflowId:'workflow-'+id,title:'Shared Canvas',folderTitle:folder,graphRevision:id==='canvas-A'?7:9});
const api={
 async listChatResultCanvasTargets(){if(holdLoad)await new Promise(resolve=>releaseLoad=resolve);if(loadFailure)throw new Error('secret/path?key=hidden');return structuredClone(options);},
 async addChatResultToCanvas(request){calls.push(structuredClone(request));if(holdAdd)await new Promise(resolve=>releaseAdd=resolve);if(addFailure)throw new ChatResultCanvasTransferError('transfer_operation_unknown');if(targetFailure)throw new ChatResultCanvasTransferError('transfer_target_changed');let receipt=receipts.get(request.operationId);if(!receipt){receipt={operationId:request.operationId,state:'published',targetWorkspaceItemId:request.target.kind==='new'?'created-canvas':request.target.workspaceItemId,targetTitle:request.target.kind==='new'?request.target.title:'Shared Canvas',workflowId:'permanent-workflow',nodeId:'permanent-node-'+calls.length,runId:'V1-run-'+calls.length,artifactId:'V1-artifact-'+calls.length,graphRevision:10};receipts.set(request.operationId,receipt);for(const listener of listeners)listener({receipt,beforeWorkflow:{},workflow:{}});}return receipt;},
 async getChatResultCanvasTransferReceipt(id){if(receiptFailure)throw new ChatResultCanvasTransferError('transfer_target_changed');return receipts.get(id);},
 onChatResultCanvasTransferred(fn){subscribed++;listeners.add(fn);return()=>{unsubscribed++;listeners.delete(fn);};},
};
const intents={
 image:{source:{kind:'image_artifact',workspaceItemId:'source-chat',taskId:'source-image-task',artifactId:'second-image'},mediaKind:'image',title:'Second image'},
 video:{source:{kind:'video_task',workspaceItemId:'source-chat',taskId:'source-video-task'},mediaKind:'video',title:'Video result'},
 audio:{source:{kind:'generation_artifact',workspaceItemId:'source-chat',messageId:'audio-message',runId:'historical-A',artifactId:'historical-audio-A'},mediaKind:'music',title:'Historical A'},
};
function Harness(){const transfer=useChatResultCanvasTransfer(api);current=transfer;return h('div',null,...Object.keys(intents).map(kind=>h('button',{key:kind,type:'button',className:'secondary-button',onClick:()=>transfer.open(intents[kind])},kind)),h(AddChatResultToCanvasDialog,{controller:transfer.controller,language:lang,openerRef:transfer.openerRef}),h(ChatResultCanvasTransferNotice,{controller:transfer.controller,language:lang,onOpenCanvas:async receipt=>{if(openFailure)throw new Error('private internal failure');opened.push(receipt);}}));}
const mount=()=>flushSync(()=>root.render(h(StrictMode,null,h(Harness))));
const dialog=()=>document.querySelector('.canvas-transfer-dialog'),notice=()=>document.querySelector('.canvas-transfer-notice');
const open=async kind=>{await realClick(button(kind,host));return wait(()=>dialog()&&current.state.targetsStatus!=='loading','loaded transfer dialog');};
const close=async()=>{await realClick(button(lang==='zh'?'取消':'Cancel',dialog()));await wait(()=>!dialog(),'cancel closes');};
runRendererAudit(async()=>{
 mount();await paint();options=[target('canvas-B','Folder B')];holdLoad=true;
 const imageButton=button('image',host);await realClick(imageButton);await wait(()=>dialog()?.textContent.includes('Loading Canvases'),'loading state');
 check(button('Add to Canvas',dialog()).disabled,'Loading opened a submit path');check(calls.length===0,'Opening publishes');
 holdLoad=false;releaseLoad();await wait(()=>current.state.targetsStatus==='ready','target result');
 check(current.state.selectedId==='canvas-B','Sole target not selected');await close();check(document.activeElement===imageButton,'Cancel did not return focus');check(calls.length===0,'Cancel wrote data');
 options=[target('canvas-A','Folder A'),target('canvas-B','Folder B')];await open('video');check(current.state.selectedId==='','Multiple targets chose an arbitrary first Canvas');
 await setValue(button('Target Canvas',dialog()),'canvas-B');const visibleOptions=[...document.querySelectorAll('[role=option]')].map(el=>el.textContent);
 check(visibleOptions.some(text=>text.includes('Folder A'))&&visibleOptions.some(text=>text.includes('Folder B')),'Same-name targets are ambiguous');check(!visibleOptions.some(text=>text.includes('canvas-A')||text.includes('workflow-')),'Internal IDs are shown');await key('Escape');check(dialog(),'Nested Escape closed the modal');await close();
 options=[];await open('audio');check(current.state.targetMode==='new','No target was not a new-name input');check(dialog().querySelector('input[placeholder="Enter a Canvas name"]'),'Missing inline new name');check(button('Add to Canvas',dialog()).disabled,'Empty name submits');
 const name=dialog().querySelector('input');await setValue(name,'  Music Canvas  ');holdAdd=true;const submit=button('Add to Canvas',dialog());submit.click();submit.click();await paint();
 check(calls.length===1&&submit.disabled&&button('Cancel',dialog()).disabled,'Double activation or busy cancellation not guarded');
 check(calls[0].source.runId==='historical-A'&&calls[0].source.artifactId==='historical-audio-A'&&calls[0].source.messageId==='audio-message','History source changed');check(calls[0].target.kind==='new'&&calls[0].target.title==='Music Canvas','New Canvas was not inline/trimmed');
 holdAdd=false;releaseAdd();await wait(()=>notice()?.textContent.includes('Added to'),'success notice');check(!dialog()&&opened.length===0,'Published result automatically navigated');
 openFailure=true;await realClick(button('Open Canvas',notice()));await wait(()=>notice()?.querySelector('[role=alert]'),'open failure');check(!document.body.innerText.includes('private internal'),'Internal error leaked');check(current.state.receipt?.nodeId,'Open failure lost permanent result');
 openFailure=false;await realClick(button('Open Canvas',notice()));await wait(()=>!notice(),'explicit open');check(opened.length===1&&opened[0].nodeId==='permanent-node-1','Open lost permanent node');
 loadFailure=true;await open('image');check(current.state.targetsStatus==='failed','Failed read became empty list');check(dialog().querySelector('[role=alert]')&&!dialog().querySelector('input'),'Read failure shows misleading new-name empty state');check(!document.body.innerText.includes('secret/path'),'Raw target error leaked');loadFailure=false;options=[target('canvas-B','Folder B')];await realClick(button('Retry',dialog()));await wait(()=>current.state.targetsStatus==='ready','target retry');await close();
 await open('video');addFailure=true;await realClick(button('Add to Canvas',dialog()));await wait(()=>current.state.status==='uncertain','unconfirmed publication');const frozen=structuredClone(calls.at(-1));check(button('Target Canvas',dialog()).disabled,'Unknown result allowed retargeting');await close();check(notice()?.textContent.includes('not confirmed'),'Unconfirmed operation disappeared');
 flushSync(()=>root.render(null));await paint();mount();await paint();check(current.state.request?.operationId===frozen.operationId&&calls.length===2,'Renderer restart lost or automatically resent the pending operation');
 await realClick(button('image',host));await wait(()=>dialog(),'pending recovery modal');check(current.state.intent.source.taskId==='source-video-task','Another menu retargeted uncertain source');addFailure=false;await realClick(button('Check and retry',dialog()));await wait(()=>notice()?.textContent.includes('Added to'),'recovered publication');check(JSON.stringify(calls.at(-1))===JSON.stringify(frozen),'Recovery changed operation/source/target');await realClick(button('Close',notice()));
 options=[target('canvas-A','Folder A'),target('canvas-B','Folder B')];await open('video');targetFailure=true;receiptFailure=true;
 await realClick(button('Add to Canvas',dialog()));await wait(()=>current.state.status==='uncertain','target recovery remains unresolved');
 const rejected=structuredClone(calls.at(-1));check(button('Target Canvas',dialog()).disabled,'Failed Main recovery unlocked the target');
 check(dialog().textContent.includes('Check this addition’s result first.')&&!dialog().textContent.includes('Choose it again.'),'Locked target tells user to make an impossible selection');
 await close();await realClick(button('image',host));await wait(()=>dialog(),'reopen rejected target');
 check(current.state.request.operationId===rejected.operationId&&current.state.intent.source.taskId==='source-video-task','Close or another result erased the rejected operation');
 receiptFailure=false;options=[target('canvas-A','Folder A')];await realClick(button('Check and retry',dialog()));
 await wait(()=>current.state.status==='failed'&&current.state.targetsStatus==='ready','Main confirms absent rejected operation');
 check(!current.state.request&&!button('Target Canvas',dialog()).disabled&&current.state.selectedId===''&&calls.length===4,'Confirmed absence did not allow explicit retargeting without resending');
 await auditBridge().capture('canvas-transfer-target-confirmed-absent');await setValue(button('Target Canvas',dialog()),'canvas-A');await key('Escape');targetFailure=false;
 const newSubmit=button('Add to Canvas',dialog());newSubmit.click();newSubmit.click();await wait(()=>notice()?.textContent.includes('Added to'),'new target publication');
 check(calls.length===5&&calls.at(-1).operationId!==rejected.operationId&&JSON.stringify(calls.at(-1).source)===JSON.stringify(rejected.source)&&calls.at(-1).target.workspaceItemId==='canvas-A','Retarget reused an old operation, changed source, or published twice');
 await realClick(button('Close',notice()));
 for(const [width,height,zoom,language,theme] of [[1264,781,1,'zh','dark'],[1264,781,1.25,'en','light'],[1264,781,1.5,'zh','light'],[1920,1080,1,'en','dark']]){
  lang=language;document.documentElement.dataset.theme=theme;await viewport(width,height,zoom);mount();options=[target('canvas-A','Folder A'),target('canvas-B','Folder B')];await open('image');
  await realClick(button(lang==='zh'?'新建画板':'New Canvas',dialog()));await setValue(dialog().querySelector('input'),'Long readable Canvas name '.repeat(4));assertWithinViewport(dialog(),'transfer modal');
  for(const element of dialog().querySelectorAll('header button,footer button,input'))assertWithinViewport(element,'reachable modal control');
  const bg=getComputedStyle(dialog()).backgroundColor;dialog().querySelector('input').focus();await paint();check(getComputedStyle(dialog()).backgroundColor===bg,'Focus recolors modal');
  check(getComputedStyle(dialog()).borderTopWidth==='0px'&&getComputedStyle(dialog()).outlineWidth==='0px','Modal has a visual outline');check(!dialog().textContent.includes('Captured revision')&&!dialog().textContent.includes('已捕获版本')&&!dialog().textContent.includes('只添加结果副本'),'Internal implementation hints remain');
  await auditBridge().capture('canvas-transfer-'+language+'-'+theme+'-'+String(zoom).replace('.','-'));layouts.push({width,height,zoom,language,theme,modalWidth:dialog().getBoundingClientRect().width});await close();
 }
 flushSync(()=>root.unmount());await paint();check(listeners.size===0&&subscribed===unsubscribed,'Transfer subscription leaked');
 return{calls,opened,layouts,subscribed,unsubscribed,providerCalls:0,evidence:'Production React components in isolated Electron; synthetic Main transfer/receipt bridge, no supplier call'};
});
`

describe('shared Add to Canvas dialog in Electron', () => {
  it('uses the shared modal/select and preserves exact identities, focus, busy state, error recovery and responsive controls', async () => {
    const { result } = await runElectronRendererAudit<{
      calls: Array<{ operationId: string; source: { kind: string }; target: { kind: string } }>
      opened: Array<{ nodeId: string }>
      layouts: Array<{ modalWidth: number }>
      subscribed: number; unsubscribed: number; providerCalls: number
    }>({ label: 'chat-result-canvas-dialog', module, width: 1264, height: 781, graphics: 'warp', evidenceDirectory: 'ui-optimization', timeoutMs: 100_000 })
    expect(result.calls).toHaveLength(5)
    expect(result.calls[1]).toEqual(result.calls[2])
    expect(result.calls[3]?.operationId).not.toBe(result.calls[4]?.operationId)
    expect(result.calls[3]?.source).toEqual(result.calls[4]?.source)
    expect(result.calls[4]?.target).toMatchObject({ kind: 'existing', workspaceItemId: 'canvas-A', expectedGraphRevision: 7 })
    expect(result.opened).toHaveLength(1)
    expect(result.layouts).toHaveLength(4)
    expect(result.layouts.every((layout) => layout.modalWidth <= 500.1)).toBe(true)
    expect(result.subscribed).toBe(result.unsubscribed)
    expect(result.providerCalls).toBe(0)
  }, 110_000)
})
