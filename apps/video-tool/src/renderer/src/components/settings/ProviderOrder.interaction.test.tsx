import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('sorts each provider group, preserves selection, disables filtered reorder and rolls back a failed save', async () => {
  const { result } = await runElectronRendererAudit({ label: 'provider-order-2026-10-29', graphics: 'warp', module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {ProviderInstallationEditor} from '/src/renderer/src/components/settings/ProviderInstallationEditor.tsx';
import {getMediaCatalogCopy} from '/src/renderer/src/components/settings/mediaCatalogSettingsCopy.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,clickAudit as click,setAuditValue as fill,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const definition=id=>({id,label:id,vendorGroupId:id,vendorGroupLabel:id,classification:'official',officialSetup:true,officialUrlPreset:'https://fixture.invalid',mediaKinds:['text'],fields:[]});
const instance=(id,providerDefinitionId,connectionKind='official')=>({id,label:id,providerLabel:providerDefinitionId,providerDefinitionId,connectionKind,vendorGroupId:providerDefinitionId,mediaKinds:['text'],modelCount:0,fieldStatuses:[],credentialState:'configured',enabled:true});
const definitions=[definition('openai'),definition('volcengine')],installations=[instance('oa1','openai'),instance('oa2','openai'),instance('third-a','openai','custom'),instance('third-b','openai','custom')];
let persisted,fail=false,writes=0,errors=[];const preferenceApi={getSettings:async()=>({providerOrderPreferences:persisted}),patchUserPreferences:async request=>{writes++;if(fail)throw Error('fixture write failure');persisted=structuredClone(request.patch.providerOrderPreferences);return {preferences:{providerOrderPreferences:persisted},revision:writes,operationId:request.operationId}}};
const api={getProviderInstallationEditorData:async()=>({editableValues:{}})};
const host=document.createElement('main');host.className='settings-modal';document.body.append(host);let root=createRoot(host);
const render=async()=>{flushSync(()=>root.render(h(ProviderInstallationEditor,{copy:getMediaCatalogCopy('zh'),language:'zh',publicApi:api,preferenceApi,onOrderError:message=>errors.push(message),settings:{definitions,installations,models:[],busy:false,clearOperationError(){}}})));await paint()};
const handle=id=>host.querySelector('[data-provider-order-handle="'+id+'"]');
const key=async(id,key)=>{handle(id).focus();flushSync(()=>handle(id).dispatchEvent(new KeyboardEvent('keydown',{key:key==='Up'?'ArrowUp':'ArrowDown',bubbles:true,cancelable:true})));await paint();};
const groups=()=>[...host.querySelectorAll('.settings-provider-group')].map(el=>el.dataset.providerOrderId);
const thirds=()=>[...host.querySelectorAll('nav>.settings-provider-sort-row')].map(el=>el.dataset.providerOrderId);
runRendererAudit(async()=>{
 await render();await wait(()=>handle('openai')&&!handle('openai').disabled,'order readiness');
 const initial=groups();await key('openai','Up');check(groups()[0]==='openai','official keyboard move');check(writes===1,'keyboard did not save exactly once');
 let selected;
 await click(host.querySelector('.settings-provider-group[data-provider-order-id=openai]>button:first-child'));selected=host.querySelector('.settings-provider-instance[aria-pressed=true]')?.title;await key('oa2','Up');await wait(()=>host.querySelector('.settings-provider-instance').title==='oa2','child keyboard move');check(host.querySelector('.settings-provider-instance[aria-pressed=true]').title===selected,'reorder changed selected connection');
 await key('third-b','Up');await wait(()=>thirds()[0]==='third-b','custom keyboard move');
 const before=JSON.stringify(persisted),beforeWrites=writes;const transfer=new DataTransfer();handle('oa1').dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:transfer}));host.querySelector('nav>.settings-provider-sort-row').dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:transfer}));handle('oa1').dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer:transfer}));await paint();check(writes===beforeWrites&&JSON.stringify(persisted)===before,'cross-group drop mutated order');
 await fill(host.querySelector('input[type=search]'),'third');check([...host.querySelectorAll('[data-provider-order-handle]')].every(button=>button.disabled),'search reorder remained enabled');check(host.textContent.includes('清空搜索后排序'),'missing filter guidance');await fill(host.querySelector('input[type=search]'),'');
 fail=true;await key('third-b','Down');await wait(()=>errors.length===1,'save error');check(thirds()[0]==='third-b'&&JSON.stringify(persisted)===before,'failed save did not roll back');fail=false;
 flushSync(()=>root.unmount());root=createRoot(host);await render();await wait(()=>handle('openai')&&!handle('openai').disabled,'reopen');check(groups()[0]==='openai'&&thirds()[0]==='third-b','reopen lost saved order');
 installations.splice(installations.findIndex(item=>item.id==='third-a'),1);installations.push(instance('third-c','openai','custom'));await render();check(JSON.stringify(thirds())===JSON.stringify(['third-b','third-c']),'add/delete order projection failed');
 await auditBridge().capture('provider-order-light');return {official:true,children:true,custom:true,crossGroup:true,search:true,rollback:true,reopen:true,addDelete:true};
});` })
  expect(result).toEqual({ official: true, children: true, custom: true, crossGroup: true, search: true, rollback: true, reopen: true, addDelete: true })
}, 90_000)
