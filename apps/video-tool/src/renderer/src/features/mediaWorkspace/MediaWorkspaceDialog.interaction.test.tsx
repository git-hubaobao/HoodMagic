import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps one in-App modal, isolates keys, owns parameters and protects dirty close with real Electron input', async () => {
  const module = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import '/src/renderer/src/styles/renderer.css';
import {MediaWorkspaceDialog} from '/src/renderer/src/features/mediaWorkspace/MediaWorkspaceDialog.tsx';
import {mediaWorkspace,withMediaWorkspace} from '/src/renderer/src/features/mediaWorkspace/MediaWorkspaceCoordinator.ts';
import {auditBridge,nextPaint,waitForAudit,assertAudit,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const bridge=auditBridge(),checks={},calls={opens:0,close:0,saves:[],submits:[],keys:0},callbacks=new Set();
const model={modelConfigId:'editor',mediaKind:'image',display:{groupLabel:'Fixture provider',modelLabel:'Fixture image edit'},readiness:'ready',surfaces:{canvas:'ready'},capabilities:{maskedEdit:true,textToImage:true,referenceImage:true,maxReferenceImages:1,supportedSizes:['auto','1024x1024'],supportedQualities:['auto','high'],supportedFormats:['png'],maxOutputCount:1}};
const canvas=document.createElement('canvas');canvas.width=400;canvas.height=300;canvas.getContext('2d').fillRect(0,0,400,300);
let current,dirty=false;
const scoped={readSession:async id=>structuredClone(current),onSessionChanged:cb=>{callbacks.add(cb);return()=>callbacks.delete(cb)},onPlaybackChanged:()=>()=>{},notifyPlayback:async()=>{},listAssets:async()=>[],markDraftChanged:async(id,value)=>{dirty=value.dirty},download:async()=>({cancelled:true}),setMode:async(id,{mode})=>{current={...current,mode};callbacks.forEach(cb=>cb(structuredClone(current)));return structuredClone(current)},saveDraft:async(id,{draft})=>{calls.saves.push({id,draft});current={...current,draft};return structuredClone(current)},submit:async(id,value)=>{calls.submits.push(value);return{status:'accepted'}},close:async id=>{assertAudit(!dirty,'Main refused dirty close');calls.close++}};
const raw={canvasMediaSessions:scoped,openCanvasMediaWindow:async value=>{calls.opens++;current={...value,sessionId:'main-owned-'+calls.opens,kind:'image',title:'Clicked second image',mediaUrl:canvas.toDataURL(),mode:value.initialMode,theme:'dark',language:'en',models:[model],originalModelConfigId:'editor',availability:'available',workflowRevision:1,draftRevision:0,submission:{status:'idle'},draft:{kind:'image',modelConfigId:'editor',prompt:'Original prompt',size:'auto',quality:'auto',outputFormat:'png'}};return{sessionId:current.sessionId}}};
Object.freeze(raw);const api=withMediaWorkspace(raw),host=document.createElement('main');document.body.append(host);const root=createRoot(host);
const intent={workspaceItemId:'canvas',workflowId:'workflow-1',nodeId:'node-1',target:{kind:'derived'},source:{kind:'image_artifact',artifactId:'second-image'},initialMode:'preview'};
flushSync(()=>root.render(h('div',null,h('button',{id:'opener',onClick:()=>api.openCanvasMediaWindow(intent).catch(console.error)},'Open second image'),h('button',{id:'background'},'Background canvas'),h(MediaWorkspaceDialog))));
window.addEventListener('keydown',()=>calls.keys++);
const button=label=>[...document.querySelectorAll('button')].find(el=>el.textContent.trim()===label||el.getAttribute('aria-label')===label);
async function click(element){assertAudit(element,'Missing action');element.scrollIntoView({block:'nearest'});const r=element.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;assertAudit(element.contains(document.elementFromPoint(x,y)),'Covered action '+element.textContent);await bridge.input({type:'mouseDown',x,y,button:'left'});await bridge.input({type:'mouseUp',x,y,button:'left'});await nextPaint()}
async function key(keyCode,modifiers=[]){await bridge.input({type:'keyDown',keyCode,modifiers});await bridge.input({type:'keyUp',keyCode,modifiers});await nextPaint()}
const check=(id,value)=>{checks[id]=!!value;assertAudit(value,id)};
runRendererAudit(async()=>{
 await click(document.getElementById('opener'));await waitForAudit(()=>document.querySelector('.media-preview'),'preview');
 check('oneModal',document.querySelectorAll('[role=dialog][aria-modal=true]').length===1&&calls.opens===1);
 check('backgroundInert',document.getElementById('background').closest('[inert]'));
 await bridge.capture('01-in-app-preview');
 const opened=mediaWorkspace.getSnapshot().session.sessionId;await api.openCanvasMediaWindow(intent);check('repeatReusesSession',calls.opens===1&&mediaWorkspace.getSnapshot().session.sessionId===opened);
 await click(button('Edit image'));await waitForAudit(()=>document.querySelector('.image-mask-editor--embedded'),'image editor');
 check('editSameModal',document.querySelectorAll('[role=dialog][aria-modal=true]').length===1&&mediaWorkspace.getSnapshot().session.sessionId===opened);
 const tools=document.querySelector('.image-mask-editor__control-row'),composer=document.querySelector('[data-image-edit-composer]');
 check('realDomToolsBeforeComposer',tools&&composer&&!!(tools.compareDocumentPosition(composer)&Node.DOCUMENT_POSITION_FOLLOWING));
 const parameters=button('Image size');await click(parameters);await waitForAudit(()=>document.querySelector('[role=listbox]'),'parameter menu');
 const dialog=document.querySelector('.media-workspace-dialog').getBoundingClientRect(),menu=document.querySelector('[role=listbox]').getBoundingClientRect();
 check('parameterOwnedAndBounded',!document.querySelector('[role=listbox]').closest('[inert]')&&menu.left>=dialog.left-1&&menu.right<=dialog.right+1&&menu.top>=dialog.top-1&&menu.bottom<=dialog.bottom+1);
 await key('Escape');check('escapeOnlyParameter',!document.querySelector('[role=listbox]')&&!!document.querySelector('.image-mask-editor--embedded'));
 const prompt=document.querySelector('[data-image-edit-composer] textarea');prompt.focus();prompt.select();await key('Backspace');
 check('nativeDeleteDirty',prompt.value===''&&dirty);
 const before=calls.keys;
 await key('Z',['control']);check('nativePromptUndo',prompt.value==='Original prompt'&&document.activeElement===prompt);
 await key('Z',['control','shift']);check('nativePromptRedo',prompt.value===''&&dirty);
 check('undoStaysInEditor',calls.keys===before&&calls.submits.length===0&&calls.saves.length===0);
 await key('Space');check('textKeysDoNotReachBackground',calls.keys===before);
 await bridge.capture('02-in-app-image-editor');
 const backdrop=document.querySelector('.media-workspace-backdrop');await bridge.input({type:'mouseDown',x:2,y:2,button:'left'});await bridge.input({type:'mouseUp',x:2,y:2,button:'left'});await nextPaint();
 check('editBackdropDoesNotClose',calls.close===0&&!!document.querySelector('.image-mask-editor'));
 await key('Escape');await waitForAudit(()=>document.querySelector('.media-window__leave'),'leave confirmation');check('dirtyEscapeProtected',calls.close===0);
 await key('Escape');check('escapeOnlyConfirmation',!document.querySelector('.media-window__leave')&&!!document.querySelector('.image-mask-editor'));
 await click(button('Close media'));await waitForAudit(()=>document.querySelector('.media-window__leave'),'close confirmation');await click(button('Discard unsaved edits'));await waitForAudit(()=>!document.querySelector('.media-workspace-dialog'),'session closed');await nextPaint();
 check('closeNotAppExit',calls.close===1&&document.getElementById('background').isConnected&&calls.submits.length===0);
 check('focusReturned',document.activeElement===document.getElementById('opener')&&!document.getElementById('background').closest('[inert]'));
 root.unmount();return{checks,calls,classification:'component in real Electron; synthetic Main bridge',realWindowsIme:'Unrun',nativeWindowsDpi:'Unrun'};
});
`
  const audit = await runElectronRendererAudit<{ checks: Record<string, boolean> }>({
    label: 'media-workspace-dialog', module, graphics: 'warp', width: 1266, height: 813, timeoutMs: 90_000,
  })
  expect(Object.entries(audit.result.checks).filter(([, passed]) => !passed)).toEqual([])
}, 120_000)
