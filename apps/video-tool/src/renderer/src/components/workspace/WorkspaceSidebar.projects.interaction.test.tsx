import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps each native task under its real sidebar parent and moves only the confirmed task', async () => {
  const { result } = await runElectronRendererAudit<{ moves: number }>({
    label: 'workbench-sidebar-projects', width: 800, height: 640,
    module: `
import { createElement as h, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { WorkspaceSidebar } from '/src/renderer/src/components/workspace/WorkspaceSidebar.tsx';
import { auditBridge, assertAudit as check, auditButton as button, clickAudit as click, escapeAudit as escape, nextPaint as paint, waitForAudit as wait, setAuditValue as select, assertWithinViewport, runRendererAudit } from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const id='native-canvas', chat='native-chat', standalone='independent-chat';
const task=(id,kind,folderId,sortOrder)=>({id,kind,folderId,sortOrder,title:id,workflowOwnerId:'not-the-task-id'});
const projects=[{id:'first', value:{title:'Same project name',lifecycle:'active'}},{id:'second',value:{title:'Same project name',lifecycle:'active'}},{id:'empty',value:{title:'Empty project',lifecycle:'active'}}];
const local={id:'local',name:'Local folder',sortOrder:0};
const session={folders:[local],workspaceItems:[task(id,'canvas','local',0),task(chat,'chat',undefined,1),task(standalone,'chat','local',2)],activeWorkspaceItem:{id:chat,kind:'chat'}};
const membership=(item,kind,projectId,revision)=>({projectId,revision,value:{workspaceItemId:item,taskKind:kind,phase:'committed'}});
const moves=[], opened=[], selected=[], localMoves=[];
let pending, update;
function Fixture(){
 const [tasks,setTasks]=useState([membership(id,'canvas','first',7),membership(chat,'chat','second',3)]);update=setTasks;
 return h(WorkspaceSidebar,{session,language:'en',onSelectItem:async id=>selected.push(id),onMoveItem:async (...args)=>localMoves.push(args),
  projectContext:{snapshot:{projects,tasks},state:'ready',onRefresh:async()=>{},onOpenProject:id=>opened.push(id),onMove:async (...args)=>{
   moves.push(args);await new Promise((resolve,reject)=>{pending={resolve,reject}});
   setTasks(current=>current.map(row=>row.value.workspaceItemId===args[0]?{...row,projectId:args[2],revision:row.revision+1}:row));
  }}});
}
const root=createRoot(document.body.appendChild(document.createElement('main')));root.render(h(Fixture));
const group=key=>document.querySelector('[data-project-id="'+key+'"]');
const row=item=>document.querySelector('[data-workspace-item-id="'+item+'"]');
const disclosure=key=>group(key).querySelector('.workspace-folder-disclosure');
const actions=item=>row(item).parentElement.querySelector('.action-menu-trigger');
const dialog=()=>document.querySelector('[role=dialog]');
const openMove=async item=>{const opener=actions(item);await click(opener);await click(button('Change project membership…'));return opener};
runRendererAudit(async()=>{
 await auditBridge().viewport({width:800,height:640,zoom:1.25});document.documentElement.dataset.theme='dark';
 await wait(()=>row(id),'Canvas grouped');
 check(group('first').contains(row(id))&&group('second').contains(row(chat)), 'Same names collapsed real project identities');
 check(row(id).querySelector('.workspace-item-title').getBoundingClientRect().left>group('first').querySelector('.workspace-project-label > span').getBoundingClientRect().left,'Task label must be visibly indented beneath its project');
 check(!row(id).parentElement.draggable&&row(standalone).closest('[data-folder-id=local]'),'Project and local folder namespaces mixed');
 check(disclosure('empty').getAttribute('aria-expanded')==='false','Empty project should be compact');
 await click(disclosure('empty'));check(group('empty').textContent.includes('No Chat or Canvas tasks'),'Empty project lacks empty state');
 await click(disclosure('first'));check(!row(id)&&row(chat).getAttribute('aria-current')==='page','Collapse changed active task or kept a hidden child mounted');
 await click(disclosure('first'));await click(group('first').querySelector('.action-menu-trigger'));await click(button('Open in Creative Assistant'));
 check(opened.join()==='first'&&moves.length===0,'Opening or collapsing a group wrote data');
 let opener=await openMove(id);await click(button('Destination project',dialog()));
 await escape();check(dialog()&&!document.querySelector('[role=listbox]'),'First Escape should dismiss only the selector');
 await escape();check(!dialog()&&document.activeElement===opener&&moves.length===0,'Cancel did not restore the row menu focus');
 await openMove(id);await select(button('Destination project',dialog()),'project:empty');await escape();
 check(moves.length===0&&group('first').contains(row(id)),'Selecting destination changed membership');
 await click(button('Confirm change',dialog()));check(moves[0].join(':')===id+':7:empty'&&group('first').contains(row(id)),'Wrong write identity or optimistic update');
 pending.reject(new Error('Synthetic Main failure'));await wait(()=>dialog()?.querySelector('[role=alert]')?.textContent==='Synthetic Main failure','Main error');
 check(group('first').contains(row(id)),'Failure changed the parent');await click(button('Confirm change',dialog()));pending.resolve();
 await wait(()=>group('empty').contains(row(id))&&!dialog()&&document.activeElement===row(id),'Confirmed move regroups and restores new row focus');
 check(row(chat).getAttribute('aria-current')==='page'&&selected.length===0&&localMoves.length===0,'Moving inactive Canvas switched the editor or rewrote folders');
 document.documentElement.dataset.theme='light';await paint();assertWithinViewport(row(id),'Moved row');
 await openMove(id);await select(button('Destination project',dialog()),'independent');await escape();
 update(current=>current.map(row=>row.value.workspaceItemId===id?{...row,revision:99}:row));
 await wait(()=>button('Confirm change',dialog()).disabled,'Stale revision blocks submit');
 check(moves.length===2,'Stale revision reached Main');await escape();
 await openMove(id);await select(button('Destination project',dialog()),'independent');await escape();await click(button('Confirm change',dialog()));pending.resolve();
 await wait(()=>row(id)?.closest('[data-folder-id=local]')&&!dialog(),'Detached task returns to existing local folder');
 await auditBridge().capture('sidebar-after-detach');return {moves:moves.length};
});`,
  })
  expect(result.moves).toBe(3)
}, 90_000)
