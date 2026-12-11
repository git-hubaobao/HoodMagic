import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { TemplateActionDialog } from '/src/renderer/src/features/templates/TemplateActionDialog.tsx';
import { TemplateQueryController } from '/src/renderer/src/features/templates/TemplateQueryController.ts';
import { WorkbenchTemplatesView } from '/src/renderer/src/features/templates/WorkbenchTemplatesView.tsx';
import { auditBridge,assertAudit as check,waitForAudit as wait,auditButton as button,visibleAuditElement as visible,nextPaint as paint,runRendererAudit } from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
const render=async component=>{flushSync(()=>root.render(component));await paint();};
const click=async element=>{element.click();await paint();};
const error=code=>({name:'WorkbenchTemplateClientError',code,message:'safe'});
let revision=2,exists=true,trash=true,readFailed=false,writes=0,mode='busy',viewCalls=0,closed=0;const requests=[];
const template=()=>({id:'T',kind:'canvas',title:'Purge target',description:'',tags:[],favorite:false,folderId:null,revision,version:1,createdAt:'2026-10-03T00:00:00Z',updatedAt:'2026-10-03T00:00:00Z',legacyCompatibility:false,...(trash?{deletedAt:'2026-10-03T00:00:00Z'}:{})});
const api={
 onWorkbenchTemplatesChanged(){return()=>{};},
 async listWorkbenchTemplateOperations(){return[];},
 async queryWorkbenchTemplates(q){if(readFailed)throw Error('read failed');const items=exists&&q.kind==='canvas'&&Boolean(q.trash)===trash?[template()]:[];return {revision,items,folders:[],total:items.length};},
 async getWorkbenchTemplate(id){if(!exists)throw error('template_missing');return {template:template(),versions:[]};},
 async mutateWorkbenchTemplates(request){requests.push(structuredClone(request));if(mode==='busy')throw error('template_operation_in_progress');if(mode==='revision'){revision=3;throw error('template_revision_conflict');}if(mode==='restored'){trash=false;revision=3;throw error('template_not_in_trash');}if(mode==='missing'){exists=false;throw error('template_missing');}if(mode==='lost'){mode='receipt';exists=false;writes++;throw error('template_response_unknown');}if(mode==='receipt')return {operationId:request.operationId,revision:4,templateIds:['T']};exists=false;writes++;if(mode==='refresh')readFailed=true;return {operationId:request.operationId,revision:4,templateIds:['T']};}
};
const controller=new TemplateQueryController(api,'canvas');const off=controller.connect();
const action=()=>({key:crypto.randomUUID(),type:'purge',templates:[template()]});
const dialog=()=>visible('.template-action-dialog');
const show=async(language='zh')=>{closed=0;const next=action();await render(h(TemplateActionDialog,{key:next.key,action:next,api,controller,folders:[],language,onClose:()=>closed++,onViewOperations:()=>viewCalls++}));};
runRendererAudit(async()=>{
 await controller.settled();await show();await click(button('彻底删除',dialog()));await wait(()=>dialog()?.textContent.includes('未完成操作'),'busy explanation');
 check(!dialog().textContent.includes('查回并重试本次操作'),'Known busy rejection was treated as a lost reply');await click(button('查看相关操作记录',dialog()));check(viewCalls===1,'Operations recovery missing');
 mode='revision';await show();await click(button('彻底删除',dialog()));await wait(()=>dialog()?.textContent.includes('版本已变化'),'conflict');const before=requests.length;await click(button('重新读取并确认',dialog()));check(requests.length===before,'Reload silently deleted a newer revision');mode='success';await click(button('彻底删除',dialog()));check(requests.at(-1).expectedRevisions[0]===3,'New confirmation did not use reloaded revision');check(requests.at(-1).operationId!==requests.at(-2).operationId,'Known rejected request identity reused with changed payload');
 exists=true;trash=true;revision=2;mode='lost';await show();await click(button('彻底删除',dialog()));await wait(()=>dialog()?.textContent.includes('查回并重试本次操作'),'unknown reply frozen');const frozen=JSON.stringify(requests.at(-1));revision=9;await click(button('查回并重试本次操作',dialog()));check(JSON.stringify(requests.at(-1))===frozen,'Unknown result retry changed identity or frozen revision');
 for(const rejected of ['restored','missing']){exists=true;trash=true;revision=2;mode=rejected;await show();await click(button('彻底删除',dialog()));const n=requests.length;await click(button('重新读取并确认',dialog()));check(requests.length===n,'Reconciliation silently mutated restored/missing object');check(dialog().textContent.includes('未将它们视为本次删除成功'),'Missing was claimed as this purge success');check(button('彻底删除',dialog()).disabled,'No trash target still deletable');}
 await render(null);exists=true;trash=true;revision=2;mode='refresh';readFailed=false;
 await render(h(WorkbenchTemplatesView,{api,language:'en'}));await click(button('Canvases'));await click(button('Trash'));await wait(()=>visible('.template-card'),'trash card');await click(document.querySelector('.templates-selection input[type=checkbox]'));await click(button('Delete permanently'));await wait(dialog,'purge dialog');await click(button('Delete permanently',dialog()));await wait(()=>document.body.textContent.includes('Deleted, but refreshing the list failed'),'successful delete refresh failure');
 check(!visible('.template-card'),'Confirmed purged card reappeared after refresh failure');const count=requests.length;readFailed=false;await click(button('Retry'));await wait(()=>!document.body.textContent.includes('refreshing the list failed'),'refresh retry');check(requests.length===count,'Refresh retry repeated deletion');
 await auditBridge().capture('purge-refresh-only-recovery');off();root.unmount();return {checks:['busy-business-rejection','revision-explicit-confirmation','unknown-frozen-retry','restored-and-missing-not-success','purge-success-refresh-only'],writes};
});
`
describe('template purge actual Renderer recovery', () => {
  it('distinguishes rejection, unknown outcome and success with failed refresh', async () => {
    const result = await runElectronRendererAudit<{ checks: string[] }>({ label: 'template-purge-recovery', module, width: 980, height: 640, timeoutMs: 45000 })
    expect(result.result.checks).toHaveLength(5)
  }, 60000)
})
