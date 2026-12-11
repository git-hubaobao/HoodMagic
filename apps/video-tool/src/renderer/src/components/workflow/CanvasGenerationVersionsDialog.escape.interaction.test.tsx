import { expect, it } from 'vitest'

import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/canvas.css';
import {createElement as h,useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {CanvasGenerationVersionsDialog} from '/src/renderer/src/components/workflow/CanvasGenerationVersionsDialog.tsx';
import {auditBridge,clickAudit,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');document.body.append(host);
const root=createRoot(host);
let ready=false,revision=0,siblingEscapes=0,closeCalls=0;
const nativeEscapes=[],callbackIdentities=new Set();
function App(){
 const [open,setOpen]=useState(false),[renderRevision,setRenderRevision]=useState(0);
 revision=renderRevision;
 useEffect(()=>{
  // Registered before history opens, like the selected-group toolbar. Do not
  // prevent/stop Escape: only synchronously rerender its shared parent.
  const sibling=event=>{
   if(event.key!=='Escape')return;
   siblingEscapes++;
   flushSync(()=>setRenderRevision(current=>current+1));
  };
  const record=event=>{
   if(event.key==='Escape')nativeEscapes.push({trusted:event.isTrusted,target:event.target.className});
  };
  document.addEventListener('keydown',record,true);
  document.addEventListener('keydown',sibling);
  ready=true;
  return()=>{document.removeEventListener('keydown',record,true);document.removeEventListener('keydown',sibling)};
 },[]);
 const onClose=()=>{closeCalls++;setOpen(false)};
 callbackIdentities.add(onClose);
 return h('section',{className:'canvas-workbench',style:{height:'100vh'}},
  h('button',{id:'history-trigger',onClick:()=>setOpen(true)},'History'),
  open?h(CanvasGenerationVersionsDialog,{artifacts:[],disabled:false,language:'en',mediaKind:'text',nodeLabel:'Synthetic group member',onClose,onPin:()=>{},runs:[]}):null);
}
root.render(h(App));
runRendererAudit(async()=>{
 await wait(()=>ready&&document.querySelector('#history-trigger'),'fixture ready');
 await clickAudit(document.querySelector('#history-trigger'));
 const dialog=await wait(()=>document.querySelector('[data-generation-versions-dialog]'),'history dialog');
 dialog.focus();
 await auditBridge().input({type:'keyDown',keyCode:'Escape'});
 await auditBridge().input({type:'keyUp',keyCode:'Escape'});
 await paint();
 const result={modalClosed:!document.querySelector('[data-generation-versions-dialog]'),closeCalls,siblingEscapes,revision,callbackIdentities:callbackIdentities.size,nativeEscapes,focusReturned:document.activeElement===document.querySelector('#history-trigger')};
 await auditBridge().capture('after-native-escape');
 flushSync(()=>root.unmount());
 return result;
});
`

it('closes history on native Escape when an earlier document sibling synchronously replaces onClose', async () => {
  const { result } = await runElectronRendererAudit<{
    modalClosed: boolean
    closeCalls: number
    siblingEscapes: number
    revision: number
    callbackIdentities: number
    nativeEscapes: { trusted: boolean; target: string }[]
    focusReturned: boolean
  }>({
    label: 'canvas-versions-native-escape',
    module,
    width: 1264,
    height: 780,
    evidenceDirectory: 'ui-optimization',
  })
  expect(result.nativeEscapes).toEqual([{ trusted: true, target: 'canvas-generation-versions-dialog' }])
  expect(result.callbackIdentities).toBeGreaterThan(1)
  expect(result.modalClosed, JSON.stringify(result)).toBe(true)
  expect(result.closeCalls).toBe(1)
  expect(result.siblingEscapes).toBe(0)
  expect(result.focusReturned).toBe(true)
}, 90_000)

const focusModule = `
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/canvas.css';
import {createElement as h,useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {CanvasGenerationVersionsDialog} from '/src/renderer/src/components/workflow/CanvasGenerationVersionsDialog.tsx';
import {auditBridge,assertAudit as check,clickAudit,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const artifacts=['a','b'].map(id=>({id,runId:'run-'+id,workflowId:'fixture',nodeId:'member',mediaKind:'text',origin:'provider_generation',role:'primary',outputIndex:0,availability:'available',createdAt:'2026-10-04T00:00:00.000Z',metadata:{},locator:{kind:'inline_text',text:'Synthetic version '+id}}));
const runs=artifacts.map(artifact=>({id:artifact.runId,status:'succeeded'}));
const host=document.createElement('main');document.body.append(host);
const root=createRoot(host),nativeEscapes=[],closedRevisions=[],pins=[];
let api,ready=false,phase='none',resumeCalls=0,captureRenders=0,bubbleRenders=0;
function App(){
 const [open,setOpen]=useState(false),[revision,setRevision]=useState(0),[disabled,setDisabled]=useState(false),[empty,setEmpty]=useState(false);
 api={revision,bump:()=>setRevision(value=>value+1),disable:setDisabled,empty:setEmpty};
 useEffect(()=>{
  const capture=event=>{
   if(event.key!=='Escape')return;
   nativeEscapes.push({trusted:event.isTrusted,target:event.target.tagName});
   if(phase==='capture'){captureRenders++;flushSync(()=>setRevision(value=>value+1))}
  };
  const sibling=event=>{
   if(event.key==='Escape'&&phase==='bubble'){bubbleRenders++;flushSync(()=>setRevision(value=>value+1))}
  };
  document.addEventListener('keydown',capture,true);
  document.addEventListener('keydown',sibling);
  ready=true;
  return()=>{document.removeEventListener('keydown',capture,true);document.removeEventListener('keydown',sibling)};
 },[]);
 return h('section',{className:'canvas-workbench',style:{height:'100vh'}},
  h('nav',null,h('button',{id:'history-trigger',onClick:()=>setOpen(true)},'History'),h('button',{id:'background-control'},'Background')),
  open?h(CanvasGenerationVersionsDialog,{artifacts:empty?[]:artifacts,disabled,language:'en',mediaKind:'text',nodeLabel:'Synthetic member',onClose:()=>{closedRevisions.push(revision);setOpen(false)},onPin:(runId,artifactId)=>pins.push([runId,artifactId]),onResumeAuto:()=>{resumeCalls++},runs,selectionArtifactId:'a',selectionPolicy:empty?'auto_latest_success':'pinned'}):null);
}
root.render(h(App));
const dialog=()=>document.querySelector('[data-generation-versions-dialog]');
const trigger=()=>document.querySelector('#history-trigger');
const key=async(keyCode,modifiers=[])=>{
 await auditBridge().input({type:'keyDown',keyCode,modifiers});
 await auditBridge().input({type:'keyUp',keyCode,modifiers});
 await paint();
};
const open=async()=>{await clickAudit(trigger());return wait(dialog,'open history')};
const returned=()=>!dialog()&&document.activeElement===trigger()&&!document.querySelector('#background-control').closest('[inert]');
runRendererAudit(async()=>{
 await wait(()=>ready&&api,'fixture ready');
 const audit={};
 let modal=await open();
 const resume=modal.querySelector('.canvas-generation-versions-dialog__resume');
 const close=modal.querySelector('.canvas-generation-versions-dialog__close');
 const select=modal.querySelector('[data-artifact-id="b"] footer button');
 audit.initialFocusAndBackgroundLock=document.activeElement===resume&&!!document.querySelector('#background-control').closest('[inert]');
 select.focus();flushSync(()=>api.bump());await paint();
 audit.unstableCallbackRerenderKeepsFocus=document.activeElement===select;
 await key('Tab');audit.tabWrapsToFirst=document.activeElement===resume;
 await key('Tab',['shift']);audit.shiftTabWrapsToLast=document.activeElement===select;
 await clickAudit(select);audit.explicitPinOnly=pins.length===1&&pins[0][0]==='run-b'&&pins[0][1]==='b'&&!!dialog();
 await clickAudit(resume);audit.resumeKeepsDialog=resumeCalls===1&&!!dialog();
 // Capture-phase parent refresh runs before the root key handler. It must use
 // the latest onClose, without resetting focus or replacing its subscription.
 phase='capture';const beforeCapture=api.revision;modal.focus();await key('Escape');
 audit.captureRerenderUsesLatestClose=captureRenders===1&&closedRevisions.length===1&&closedRevisions[0]===beforeCapture+1;
 audit.escapeReturnsFocusAndUnlocks=returned();
 phase='none';modal=await open();
 modal.querySelector('[data-artifact-id="b"] footer button').focus();
 flushSync(()=>api.disable(true));await paint();
 audit.disablingFocusedActionMovesFocusOutside=document.activeElement===document.body;
 // This intentionally exercises the document fallback: the earlier sibling
 // now rerenders during the same document dispatch, but onCloseRef stays live.
 phase='bubble';const beforeBubble=api.revision;await key('Escape');
 audit.outsideEscapeSurvivesSiblingRerender=bubbleRenders===1&&closedRevisions.length===2&&closedRevisions[1]===beforeBubble+1&&returned();
 phase='none';modal=await open();
 const onlyClose=modal.querySelector('.canvas-generation-versions-dialog__close');
 const previews=[...modal.querySelectorAll('.canvas-generation-version-card__text')];
 audit.disabledDialogFocusesClose=document.activeElement===onlyClose;
 await key('Tab');audit.disabledActionsStillAllowTextPreview=document.activeElement===previews[0];
 await key('Tab',['shift']);audit.disabledTabReturnsToClose=document.activeElement===onlyClose;
 await clickAudit(onlyClose);audit.closeButtonReturnsFocus=closedRevisions.length===3&&returned();
 flushSync(()=>{api.disable(false);api.empty(true)});await paint();
 modal=await open();await key('Tab');await key('Tab',['shift']);
 audit.emptyDialogTabContained=document.activeElement===modal.querySelector('.canvas-generation-versions-dialog__close');
 await auditBridge().capture('empty-history-focused');
 const backdrop=modal.parentElement.getBoundingClientRect();
 const point={x:Math.round(backdrop.left+4),y:Math.round(backdrop.top+4),button:'left'};
 await auditBridge().input({type:'mouseDown',...point});
 await auditBridge().input({type:'mouseUp',...point});await paint();
 audit.backdropReturnsFocus=closedRevisions.length===4&&returned();
 audit.nativeEscapesTrusted=nativeEscapes.length===2&&nativeEscapes.every(event=>event.trusted)&&nativeEscapes[1].target==='BODY';
 flushSync(()=>root.unmount());await paint();
 audit.unmountLeavesNoBackgroundLock=document.querySelectorAll('[inert]').length===0;
 return {audit,nativeEscapes,closedRevisions,pins,resumeCalls,captureRenders,bubbleRenders};
});
`

it('uses the latest callback, traps native Tab and restores focus for every history dismissal path', async () => {
  const { result } = await runElectronRendererAudit<{
    audit: Record<string, boolean>
    nativeEscapes: { trusted: boolean; target: string }[]
    closedRevisions: number[]
  }>({
    label: 'canvas-versions-focus-lifecycle',
    module: focusModule,
    width: 1264,
    height: 780,
    evidenceDirectory: 'ui-optimization',
  })
  for (const [scenario, passed] of Object.entries(result.audit)) expect(passed, scenario).toBe(true)
  expect(Object.keys(result.audit)).toHaveLength(18)
  expect(result.closedRevisions).toHaveLength(4)
}, 90_000)
