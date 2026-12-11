import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {TextInputDialog} from '/src/renderer/src/components/TextInputDialog.tsx';
import {WorkspaceSidebarDialog} from '/src/renderer/src/components/workspace/WorkspaceSidebarDialog.tsx';
import {NewTaskDialog} from '/src/renderer/src/components/workspace/NewTaskDialog.tsx';
import {ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx';
import {SelectMenu} from '/src/renderer/src/components/SelectMenu.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,clickAudit as click,setAuditValue as fill,escapeAudit as escape,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
let submits=0,rejectSubmit=true,release,held=false;
function App(){
 const opener=useRef(null),[kind,setKind]=useState(''),[child,setChild]=useState(false);
 const close=()=>setKind('');
 const submit=async()=>{submits++;if(held)await new Promise(resolve=>release=resolve);if(rejectSubmit)throw Error('Fixture rejection')};
 return h('main',null,
  h('button',{ref:opener,id:'opener',onClick:()=>setKind('text')},'Rename'),
  h('button',{id:'workspace',onClick:()=>setKind('workspace')},'Folder'),
  h('button',{id:'new',onClick:()=>setKind('new')},'New'),
  h('button',{id:'layers',onClick:()=>setKind('layers')},'Layers'),
  h(TextInputDialog,{open:kind==='text',title:'Rename',label:'Name',initialValue:'Original',submitLabel:'Save',cancelLabel:'Cancel',closeLabel:'Close',errorMessage:'Could not save',onSubmit:submit,onClose:close,openerRef:opener}),
  kind==='workspace'?h(WorkspaceSidebarDialog,{request:{kind:'create-folder'},language:'zh',openerRef:opener,onClose:close,onCreateFolder:submit,onRenameFolder:submit,onRenameItem:submit}):null,
  h(NewTaskDialog,{open:kind==='new',language:'en',folders:[{id:'a',name:'Folder A',sortOrder:0}],onClose:close,onCreate:submit}),
  h(ModalSurface,{open:kind==='layers',portal:true,labelledBy:'parent',backdropClassName:'test-backdrop',surfaceClassName:'project-transfer-panel',onClose:close},
   h('h2',{id:'parent'},'Parent'),h(SelectMenu,{ariaLabel:'Choice',value:'a',options:[{value:'a',label:'Alpha'},{value:'b',label:'Beta'}],onChange:()=>{}}),h('button',{id:'child-opener',onClick:()=>setChild(true)},'Child'),
   h(ModalSurface,{open:child,portal:true,labelledBy:'child',backdropClassName:'test-backdrop',surfaceClassName:'project-transfer-panel',onClose:()=>setChild(false)},h('h2',{id:'child'},'Child'),h('button',{onClick:()=>setChild(false)},'Close child'))));
}
const host=document.createElement('div');document.body.append(host);createRoot(host).render(h(App));
const backdrop=async()=>{for(const type of ['mouseDown','mouseUp'])await auditBridge().input({type,x:4,y:4,button:'left'});await paint()};
const dialog=()=>document.querySelector('.text-input-dialog');
runRendererAudit(async()=>{
 await wait(()=>document.querySelector('#opener'),'mount');await click(document.querySelector('#opener'));await wait(dialog,'rename');
 const input=dialog().querySelector('input');await fill(input,'Draft');
 await backdrop();check(dialog()&&input.value==='Draft','Backdrop discarded rename input');
 const box=input.getBoundingClientRect();await auditBridge().input({type:'mouseDown',x:box.x+8,y:box.y+12,button:'left'});await auditBridge().input({type:'mouseMove',x:4,y:4,modifiers:['leftButtonDown']});await auditBridge().input({type:'mouseUp',x:4,y:4,button:'left'});await paint();
 check(dialog()&&input.value==='Draft','Drag selection dismissed modal');
 const closeButton=dialog().querySelector('header button');check(closeButton&&closeButton.querySelector('svg'),'Rename has no X');
 input.focus();flushSync(()=>input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true})));
 input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));await paint();check(dialog(),'IME Escape dismissed rename');
 dialog().querySelector('form').requestSubmit();await paint();check(submits===0,'IME confirmation submitted rename');
 flushSync(()=>input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true})));
 dialog().querySelector('form').requestSubmit();await wait(()=>dialog()?.querySelector('[role=alert]'),'failed rename');
 check(input.value==='Draft'&&document.activeElement===input,'Failure lost draft or input focus');
 held=true;dialog().querySelector('form').requestSubmit();await wait(()=>release,'busy submit');
 await escape();await backdrop();check(dialog()&&closeButton.disabled&&dialog().querySelector('footer button').disabled,'Busy dismissal protection lost');
 release();await wait(()=>!closeButton.disabled,'released failure');check(input.value==='Draft','Busy failure lost draft');
 await click(closeButton);await wait(()=>!dialog(),'X close');check(document.activeElement===document.querySelector('#opener'),'X did not return focus');
 await click(document.querySelector('#opener'));await click(dialog().querySelector('footer button'));check(!dialog(),'Cancel failed');
 await click(document.querySelector('#workspace'));const workspace=await wait(()=>document.querySelector('.text-input-dialog'),'folder dialog');
 await fill(workspace.querySelector('input'),'文件夹草稿');await backdrop();check(workspace.isConnected,'Folder backdrop closed');await escape();check(!workspace.isConnected,'Folder Escape failed');
 await click(document.querySelector('#new'));const task=await wait(()=>document.querySelector('.new-task-dialog'),'new task');await backdrop();check(task.isConnected,'New task backdrop closed');
 await click(task.querySelector('[aria-haspopup=listbox]'));await wait(()=>document.querySelector('.select-menu-popover'),'folder select');await escape();check(task.isConnected&&!document.querySelector('.select-menu-popover'),'Select Escape closed new task');await escape();check(!task.isConnected,'Second Escape did not close new task');
 await click(document.querySelector('#layers'));await click(document.querySelector('[aria-label=Choice]'));await escape();check(document.querySelector('#parent'),'Nested Select closed parent');
 await click(document.querySelector('#child-opener'));await wait(()=>document.querySelector('#child'),'nested modal');await escape();check(!document.querySelector('#child')&&document.querySelector('#parent'),'Escape closed more than top modal');await escape();check(!document.querySelector('#parent'),'Parent Escape failed');
 return {backdrop:true,drag:true,ime:true,failure:true,busy:true,focus:true,layers:true};
});
`

it('preserves operation drafts, IME, busy/failure recovery, layered Escape and focus return in Electron', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'operation-modal-repair',
    module,
    graphics: 'warp',
    width: 1024,
    height: 768,
  })
  expect(result).toEqual({ backdrop: true, drag: true, ime: true, failure: true, busy: true, focus: true, layers: true })
}, 90_000)
