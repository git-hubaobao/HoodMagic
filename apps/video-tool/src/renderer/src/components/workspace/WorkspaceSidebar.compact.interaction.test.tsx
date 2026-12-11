import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {WorkbenchTaskPanel} from '/src/renderer/src/components/workspace/WorkbenchTaskPanel.tsx';
import {getCopy} from '/src/renderer/src/i18n/index.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,setAuditValue as fill,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/app/app-layout.css';
const date='2026-10-15T00:00:00.000Z';
const folder=(id,name,sortOrder)=>({id,name,sortOrder,createdAt:date,updatedAt:date});
const item=(id,kind,title,sortOrder,folderId='campaign')=>({id,kind,title,sortOrder,folderId,createdAt:date,updatedAt:date,...(kind==='chat'?{taskIds:[]}:{workflowOwnerId:'owner-'+id})});
const initial={projects:[],conversations:[],folders:[folder('campaign','Campaign launch — 完整分组名称',0),folder('archive','Archive',1)],
 workspaceItems:[item('canvas','canvas','Canvas shot list — a long real project title',2),item('chat','chat','Chat research — 带有较长中文名称的工作项目',1),item('short','chat','Short title',3)],
 activeWorkspaceItem:{id:'chat',kind:'chat'}};
let scene,currentSession,releaseSelection,holdSelection=false,rejectRename=false;
const calls={select:[],move:[],rename:[],create:[],remove:[]};
function Harness(){
 const [session,setSession]=useState(initial),[layout,setLayout]=useState({width:240,language:'en'}),opener=useRef(null);
 currentSession=session;scene=setLayout;
 const renameItem=async(id,title)=>{calls.rename.push([id,title]);if(rejectRename)throw Error('Owned rename failure');setSession(s=>({...s,workspaceItems:s.workspaceItems.map(i=>i.id===id?{...i,title}:i)}))};
 return h('main',{style:{display:'grid',gridTemplateColumns:layout.width+'px minmax(0,1fr)',height:'min(640px,100dvh)',width:'100%',minHeight:0}},
  h(WorkbenchTaskPanel,{id:'compact-panel',hidden:false,width:layout.width,language:layout.language,session,newTaskTriggerRef:opener,
   onNewTask:()=>{},onCollapse:()=>{},onResize:()=>{},onCommitResize:()=>{},saveFailed:false,onRetrySave:()=>{},
   onCreateFolder:async name=>{calls.create.push(name);setSession(s=>({...s,folders:[...s.folders,folder('created',name,2)]}))},
   onRenameFolder:async(id,name)=>setSession(s=>({...s,folders:s.folders.map(f=>f.id===id?{...f,name}:f)})),
   onDeleteFolder:async id=>calls.remove.push(id),
   onSelectItem:async id=>{calls.select.push(id);if(holdSelection)await new Promise(resolve=>releaseSelection=resolve);setSession(s=>({...s,activeWorkspaceItem:{id,kind:s.workspaceItems.find(i=>i.id===id).kind}}))},
   onRenameItem:renameItem,
   onMoveItem:async(id,folderId)=>{calls.move.push([id,folderId]);return {...currentSession,workspaceItems:currentSession.workspaceItems.map(i=>i.id===id?{...i,folderId,sortOrder:0}:i)}},
   onDeleteItem:async id=>calls.remove.push(id),onSessionChange:setSession,onMoveError:error=>{throw error}}),
  h('section',{id:'editor',style:{padding:24}},h('h1',null,'Workspace compact component audit'),h('p',null,'Real production task tree and menu components; fixture callbacks only.')));
}
const host=document.createElement('div');document.body.append(host);createRoot(host).render(h(Harness));
const group=id=>document.querySelector('.workspace-folder[data-folder-id="'+id+'"]');
const rows=()=>[...(group('campaign')?.querySelectorAll('.workspace-item-row')??[])];
const row=id=>[...document.querySelectorAll('.workspace-item-row')].find(r=>r.querySelector('.workspace-item-select')?.getAttribute('aria-label')===currentSession.workspaceItems.find(i=>i.id===id)?.title);
const key=async(keyCode,modifiers=[])=>{await auditBridge().input({type:'keyDown',keyCode,modifiers});await auditBridge().input({type:'keyUp',keyCode,modifiers});await paint()};
const native=async element=>{
 check(element instanceof HTMLElement,'Native target missing');
 element.scrollIntoView({block:'nearest'});await paint();
 const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
 await auditBridge().input({type:'mouseMove',x,y});await paint();
 check(element.contains(document.elementFromPoint(x,y)),'Native target occluded: '+element.outerHTML);
 for(const type of ['mouseDown','mouseUp'])await auditBridge().input({type,x,y,button:'left'});
 await paint();
};
const menuItem=text=>[...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent.trim()===text);
const menu=async target=>{await native(target.querySelector('.action-menu-trigger'));await wait(()=>document.querySelector('[role=menu]'),'real portal menu')};
runRendererAudit(async()=>{
 await wait(()=>rows().length===3,'production tree mount');await paint();
 const matrix=[];
 for(const theme of ['dark','light'])for(const language of ['zh','en'])for(const width of [200,240,320]){
  document.documentElement.dataset.theme=theme;document.documentElement.lang=language;flushSync(()=>scene({width,language}));await paint();
  const panel=document.querySelector('.workbench-task-panel'),tree=document.querySelector('.workspace-tree'),header=group('campaign').querySelector('.workspace-folder-row');
  check(Math.abs(panel.getBoundingClientRect().width-width)<1,'Panel width changed');
  check(!tree.querySelector('.workspace-item-meta'),'Type placeholder second line returned');
  const disclosure=header.querySelector('.workspace-folder-disclosure'),chevron=disclosure.querySelector('svg'),label=disclosure.querySelector('.workspace-folder-label');
  check(label&&label.getBoundingClientRect().left-chevron.getBoundingClientRect().right<=7,'Chevron detached from folder name');
  check(header.getBoundingClientRect().height===32,'Folder header must stay a single 32px row');
  check(disclosure.title===initial.folders[0].name,'Full folder title missing');
  check(tree.scrollWidth<=tree.clientWidth+1,'Tree horizontally overflows');
  const geometry=rows().map((r,index)=>{
   const b=r.querySelector('.workspace-item-select'),title=r.querySelector('.workspace-item-title'),rect=r.getBoundingClientRect(),t=title.getBoundingClientRect();
   check(rect.height===32,'Project row did not compact to 32px');
   check(t.height<=21&&t.width>=70,'Single title line lost useful width');
   check(getComputedStyle(title).textOverflow==='ellipsis'&&getComputedStyle(title).whiteSpace==='nowrap','Title truncation changed');
   check(b.getAttribute('aria-description')&&b.title.includes(' · '),'Task type or full title not accessible');
   check(r.draggable&&['chat','canvas'].includes(r.dataset.kind)&&r.dataset.dragging==='false','Shared row forwards the actual draggable kind and resting state');
   check(!r.querySelector('small,.workspace-item-meta')&&b.querySelector('.workspace-item-title').textContent===b.getAttribute('aria-label'),'Shared row keeps the actual title without a second type line');
   check(rect.right<=panel.getBoundingClientRect().right-10,'Action escapes panel');
   return {title:b.getAttribute('aria-label'),height:rect.height,titleWidth:t.width,top:rect.top};
  });
  check(geometry[0].title===initial.workspaceItems[1].title&&geometry[1].title===initial.workspaceItems[0].title,'Sort order changed');
  check(geometry[0].titleWidth<rows()[0].querySelector('.workspace-item-title').scrollWidth,'Long title is not actually ellipsized');
  check(tree.querySelectorAll('[aria-current=page]').length===1,'Selected identity changed');
  matrix.push({theme,language,width,rows:geometry,indent:getComputedStyle(group('campaign').querySelector('.workspace-item-list')).paddingLeft});
  if(width===240)await auditBridge().capture('compact-'+theme+'-'+language+'-240');
 }
 for(const zoom of [1.25,1.5]){
  await auditBridge().viewport({width:1280,height:820,zoom});await paint();
  check(rows().every(r=>r.getBoundingClientRect().height===32),'Application zoom changed CSS row geometry');
  await auditBridge().capture('compact-app-zoom-'+String(zoom).replace('.','-'));
 }
 await auditBridge().viewport({width:1120,height:780,zoom:1});document.documentElement.dataset.theme='dark';flushSync(()=>scene({width:240,language:'en'}));await paint();
 await auditBridge().input({type:'mouseMove',x:500,y:400});document.activeElement?.blur();await paint();
 const selected=row('chat'),trigger=selected.querySelector('.action-menu-trigger');
 // A Windows service session may have no hover-capable pointer. Production
 // intentionally keeps actions discoverable there, while hover devices stay quiet.
 const supportsHover=matchMedia('(hover: hover)').matches;
 check(!selected.matches(':hover')&&!selected.matches(':focus-within'),'Resting row still owns hover or focus');
 check(getComputedStyle(selected.querySelector('.workspace-actions')).opacity===(supportsHover?'0':'1'),supportsHover?'Resting hover action should be visually quiet':'Non-hover actions must remain discoverable');
 await native(selected.querySelector('.workspace-item-select'));
 await key('Tab');
 check(document.activeElement===trigger,'Hidden-at-rest action is not keyboard reachable');
 check(getComputedStyle(selected.querySelector('.workspace-actions')).opacity==='1','Keyboard focus did not reveal action');
 await key('Enter');await wait(()=>document.querySelector('[role=menu]'),'keyboard action menu');
 await auditBridge().input({type:'mouseMove',x:500,y:400});await paint();
 check(trigger.getAttribute('aria-expanded')==='true'&&getComputedStyle(selected.querySelector('.workspace-actions')).opacity==='1','Open portal menu lost its visible anchor');
 check(menuItem('Rename task')&&menuItem('Delete task')&&menuItem('Move to · Archive'),'Task management actions lost');
 await auditBridge().capture('compact-keyboard-menu');
 await key('Escape');check(document.activeElement===trigger,'Menu Escape did not return focus');
 holdSelection=true;await native(row('canvas').querySelector('.workspace-item-select'));
 check(calls.select.at(-1)==='canvas'&&currentSession.activeWorkspaceItem.id==='chat','Selection bypassed awaited navigation callback');
 releaseSelection();holdSelection=false;await wait(()=>currentSession.activeWorkspaceItem.id==='canvas','awaited selection');
 const disclosure=group('campaign').querySelector('.workspace-folder-disclosure');
 await native(disclosure);check(!group('campaign').querySelector('.workspace-item-list'),'Folder did not collapse');
 check(currentSession.activeWorkspaceItem.id==='canvas','Collapse changed active project');
 await native(disclosure);await wait(()=>rows().length===3,'expand preserves tasks');
 await menu(row('canvas'));await native(menuItem('Move to · Archive'));
 await wait(()=>group('archive').querySelector('.workspace-item-row'),'menu move');
 check(calls.move.length===1&&calls.move[0][0]==='canvas'&&currentSession.activeWorkspaceItem.id==='canvas','Move changed identity');
 check(rows().map(r=>r.querySelector('.workspace-item-title').textContent).join('|')===[initial.workspaceItems[1].title,initial.workspaceItems[2].title].join('|'),'Remaining order changed');
 await menu(row('chat'));await native(menuItem('Rename task'));
 const dialog=await wait(()=>document.querySelector('.text-input-dialog'),'rename dialog');
 rejectRename=true;await fill(dialog.querySelector('input'),'Preserved compact rename draft');
 await native(dialog.querySelector('button[type=submit]'));await wait(()=>dialog.querySelector('[role=alert]'),'rename failure');
 check(dialog.querySelector('input').value==='Preserved compact rename draft','Failed rename lost draft');
 rejectRename=false;await native(dialog.querySelector('button[type=submit]'));await wait(()=>!document.querySelector('.text-input-dialog'),'rename retry');
 check(currentSession.workspaceItems.find(i=>i.id==='chat').title==='Preserved compact rename draft','Rename did not commit');
 await native(document.querySelector('.workspace-tree-add'));
 const create=await wait(()=>document.querySelector('.text-input-dialog'),'create group');
 await fill(create.querySelector('input'),'New compact group');await native(create.querySelector('button[type=submit]'));
 await wait(()=>group('created'),'created group');check(calls.create.join()==='New compact group','Group create callback changed');
 await menu(group('created'));check(menuItem('Rename folder')&&menuItem('Delete folder'),'Folder edit actions missing');await key('Escape');
 await auditBridge().capture('compact-management-final');
 return {matrix,hoverCapability:supportsHover?'hover':'none',nativeKeyboard:true,portalAnchor:true,awaitedSelection:true,collapseKeepsIdentity:true,moveKeepsIdentity:true,renameFailureRetry:true,createGroup:true,applicationZoom:[1,1.25,1.5],nativeDpi:'Unrun',calls};
});
`

it('renders compact 200–320px task lists with native keyboard/menu management and stable project identity in Electron', async () => {
  const { result } = await runElectronRendererAudit<{
    matrix: unknown[]
    nativeKeyboard: boolean
    portalAnchor: boolean
    awaitedSelection: boolean
    collapseKeepsIdentity: boolean
    moveKeepsIdentity: boolean
    renameFailureRetry: boolean
    createGroup: boolean
  }>({ label: 'workspace-sidebar-compact', module, width: 1120, height: 780, graphics: 'warp', timeoutMs: 90_000 })
  expect(result.matrix).toHaveLength(12)
  expect(result).toMatchObject({
    nativeKeyboard: true,
    portalAnchor: true,
    awaitedSelection: true,
    collapseKeepsIdentity: true,
    moveKeepsIdentity: true,
    renameFailureRetry: true,
    createGroup: true,
  })
}, 110_000)
