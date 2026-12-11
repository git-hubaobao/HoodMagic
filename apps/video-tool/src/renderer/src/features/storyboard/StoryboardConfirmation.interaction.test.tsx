import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps storyboard confirmation actions compact, distinct and reachable in both themes and narrow windows', async () => {
  const { result } = await runElectronRendererAudit<{ checked: number; mutations: number }>({
    label: 'storyboard-compact-confirmation', width: 1280, height: 820, graphics: 'warp',
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';
import {StoryboardWorkspace} from '/src/renderer/src/features/storyboard/StoryboardWorkspace.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,clickAudit as click,auditButton as button,assertWithinViewport,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const book={bookId:'book',title:'新分镜本',revision:1,rowCount:2,createdAt:'2026-10-20T00:00:00Z',updatedAt:'2026-10-20T00:00:00Z'};
let mutations=0,checked=0;
const api={onStoryboardGenerationChanged:()=>()=>{},listStoryboardBookGenerations:async()=>[],listStoryboardBooks:async query=>({items:[{...book,deletedAt:query.trash?'2026-10-21T00:00:00Z':undefined}],total:1}),onStoryboardChanged:()=>()=>{},trashStoryboardBook:async()=>{mutations++},purgeStoryboardBook:async()=>{mutations++}};
const host=document.createElement('main');host.style.cssText='width:100vw;height:100vh';document.body.append(host);const root=createRoot(host);
root.render(h(StoryboardWorkspace,{api,language:'zh',catalog:{schemaVersion:1,models:[],defaults:{},retiredModels:[]}}));
const dialog=()=>document.querySelector('.storyboard-confirm');
async function verify(action,theme,narrow){
 await click(button(book.title+' · 更多'));await click(button(action));await wait(dialog,'confirmation');
 const surface=dialog(),cancel=button('取消',surface),confirm=button(action,surface);
 const box=surface.getBoundingClientRect(),a=cancel.getBoundingClientRect(),b=confirm.getBoundingClientRect();
 check(box.width<=440&&(!narrow?box.height<280:true),'Confirmation wastes space');
 check(Math.abs(a.top-b.top)<1&&a.right<=b.left&&b.right<=box.right-19,'Actions are not aligned at the bottom right');
 check(a.height>=40&&b.height>=40,'Confirmation actions are too small');
 check(getComputedStyle(confirm).backgroundColor!=='rgba(0, 0, 0, 0)'&&getComputedStyle(confirm).backgroundColor!==getComputedStyle(cancel).backgroundColor,'Primary action has no distinct fill');
 assertWithinViewport(surface,'Confirmation');assertWithinViewport(cancel,'Cancel');assertWithinViewport(confirm,'Confirm');
 check(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)?.closest('button')===confirm,'Primary action is obstructed');
 if(narrow)check(surface.querySelector('.storyboard-confirm-body').scrollHeight>surface.querySelector('.storyboard-confirm-body').clientHeight,'Long confirmation text must scroll independently');
 await auditBridge().capture('confirmation-'+theme+'-'+(narrow?'narrow':'desktop')+'-'+(action==='恢复'?'restore':action==='彻底删除'?'purge':'recycle'));
 await click(cancel);await wait(()=>!dialog(),'cancel closes confirmation');checked++;
}
runRendererAudit(async()=>{
 await wait(()=>document.querySelector('.storyboard-book'),'catalog');
 for(const theme of ['light','dark']){
  document.documentElement.dataset.theme=theme;
  for(const narrow of [false,true]){
   await auditBridge().viewport({width:narrow?680:1280,height:narrow?520:820,zoom:narrow?1.25:1});
   book.title=narrow?'非常长的分镜本名称 Long storyboard title '.repeat(30):'新分镜本';
   await click(button('回收站'));await click(button('全部分镜本'));await paint();
   await verify('移入回收站',theme,narrow);
   await click(button('回收站'));await paint();
   await verify('恢复',theme,narrow);await verify('彻底删除',theme,narrow);
  }
 }
 root.unmount();check(mutations===0,'Inspecting and cancelling confirmations must not mutate the book');return{checked,mutations};
});
`,
  })
  expect(result).toEqual({ checked: 12, mutations: 0 })
}, 90_000)
