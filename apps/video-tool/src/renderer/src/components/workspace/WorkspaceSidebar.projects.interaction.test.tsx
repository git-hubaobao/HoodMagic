import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps each native task under its real sidebar parent and never offers project transfers', async () => {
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
function Fixture(){
 const tasks=[membership(id,'canvas','first',7),membership(chat,'chat','second',3)];
 return h(WorkspaceSidebar,{session,language:'en',onSelectItem:async id=>selected.push(id),onMoveItem:async (...args)=>localMoves.push(args),
  projectContext:{snapshot:{projects,tasks},state:'ready',onRefresh:async()=>{},onOpenProject:id=>opened.push(id),onMove:async (...args)=>moves.push(args)}});
}
const root=createRoot(document.body.appendChild(document.createElement('main')));root.render(h(Fixture));
const group=key=>document.querySelector('[data-project-id="'+key+'"]');
const row=item=>document.querySelector('[data-workspace-item-id="'+item+'"]');
const disclosure=key=>group(key).querySelector('.workspace-folder-disclosure');
const actions=item=>row(item).parentElement.querySelector('.action-menu-trigger');
runRendererAudit(async()=>{
 await auditBridge().viewport({width:800,height:640,zoom:1.25});document.documentElement.dataset.theme='dark';
 await wait(()=>row(id),'Canvas grouped');
 check(group('first').contains(row(id))&&group('second').contains(row(chat)), 'Same names collapsed real project identities');
 check(row(id).querySelector('.workspace-item-title').getBoundingClientRect().left>group('first').querySelector('.workspace-project-label > span').getBoundingClientRect().left,'Task label must be visibly indented beneath its project');
 check(!row(id).parentElement.draggable&&row(standalone).closest('[data-folder-id=local]'),'Project and local folder namespaces mixed');
 check(disclosure('empty').getAttribute('aria-expanded')==='false','Empty project should be compact');
 await click(disclosure('empty'));check(group('empty').textContent.includes('No boards'),'Empty project lacks empty state');
 await click(disclosure('first'));check(!row(id)&&row(chat).getAttribute('aria-current')==='page','Collapse changed active task or kept a hidden child mounted');
 await click(disclosure('first'));await click(group('first').querySelector('.action-menu-trigger'));await click(button('Open in Creative Assistant'));
 check(opened.join()==='first'&&moves.length===0,'Opening or collapsing a group wrote data');
 await click(actions(id));check(!document.body.textContent.includes('Change project membership'),'Canvas offered a project transfer');await escape();
 check(group('first').contains(row(id))&&moves.length===0&&localMoves.length===0,'Opening menu mutated ownership');
 document.documentElement.dataset.theme='light';await paint();assertWithinViewport(row(id),'Canvas row');
 await auditBridge().capture('sidebar-fixed-parent');return {moves:moves.length};
});`,
  })
  expect(result.moves).toBe(0)
}, 90_000)
