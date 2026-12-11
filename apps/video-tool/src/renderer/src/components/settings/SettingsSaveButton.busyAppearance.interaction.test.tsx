import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps production storage saving feedback paired and suppresses duplicate native activation in every conflict host', async () => {
  const audit = await runElectronRendererAudit<{ samples: unknown[]; supplierCalls: number; mainCalls: number }>({
    label: 'settings-production-saving-appearance-20261029',
    evidenceDirectory: 'generation-interaction-2026-10-29',
    width: 1180, height: 820, graphics: 'warp', timeoutMs: 90_000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/storyboard/storyboard.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {ObjectStorageSettings} from '/src/renderer/src/components/settings/ObjectStorageSettings.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const hosts=['canvas-workbench','storyboard-dialog','storyboard-confirm','settings-modal','director-dialog','chat-audio-dialog','asset-upload-actions'],samples=[];
const config={connectionId:'busy-local',name:'Local busy fixture',enabled:true,vendor:'aliyun-oss',authMode:'long_term_key',region:'oss-cn-beijing',endpoint:'oss-cn-beijing.aliyuncs.com',bucket:'local-fixture',keyPrefix:'hoodmagic',generatePublicUrl:true,credentialRefreshBeforeExpireSeconds:300,autoCreateSeedanceAsset:false,autoPollAssetActive:false};
const mount=document.body.appendChild(document.createElement('main')),root=createRoot(mount),copy=value=>structuredClone(value);
const input=value=>auditBridge().input(value);const settle=async()=>{await new Promise(resolve=>setTimeout(resolve,180));await paint()};
async function away(){await input({type:'mouseMove',x:1150,y:790});await settle()}
async function nativeClick(button,label){button.scrollIntoView({block:'nearest',inline:'nearest'});await paint();const r=button.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;check(button.contains(document.elementFromPoint(x,y)),label+' native hit target covered');check(!button.closest('[inert]'),label+' native target inert');await input({type:'mouseMove',x,y});await input({type:'mouseDown',x,y,button:'left'});await input({type:'mouseUp',x,y,button:'left'});await paint();return{x,y}}
function palette(button,theme,host,state){const s=getComputedStyle(button),label=button.querySelector('.action-label'),icon=button.querySelector('svg'),probe=document.createElement('i'),busy=state==='saving';probe.style.color='var(--'+(busy?'state-disabled-text':'brand-on-solid')+')';probe.style.backgroundColor='var(--'+(busy?'state-disabled-bg':'brand-solid')+')';button.append(probe);const tokens=getComputedStyle(probe),value={theme,host,state,disabled:button.disabled,busy:button.getAttribute('aria-busy'),color:s.color,background:s.backgroundColor,opacity:s.opacity,label:label?getComputedStyle(label).color:null,icon:icon?getComputedStyle(icon).color:null,iconClass:icon?.getAttribute('class'),expectedColor:tokens.color,expectedBackground:tokens.backgroundColor};probe.remove();check(value.color===value.expectedColor&&value.background===value.expectedBackground,host+' '+theme+' '+state+' paired button palette: '+JSON.stringify(value));check(value.label===value.expectedColor&&value.icon===value.expectedColor,host+' '+theme+' '+state+' label and icon use paired foreground');check(value.opacity==='1',host+' disabled foreground retains full opacity');if(busy){check(value.disabled&&value.busy==='true',host+' real production saving state');check(value.iconClass?.includes('lucide-loader-circle'),host+' production saving spinner');}else{check(!value.disabled&&value.busy==='false',host+' recovered enabled state');check(value.color===(theme==='light'?'rgb(255, 255, 255)':'rgb(7, 27, 13)'),theme+' brand foreground');}return value}
runRendererAudit(async()=>{
 for(const theme of ['light','dark']){document.documentElement.dataset.theme=theme;await paint();
  for(const host of hosts){
   let release,saveCalls=0;const saved=[],errors=[],submissions=[],unexpected=[],events=[];
   const api={listObjectStorageConnections:async()=>{events.push('list');return[copy(config)]},getObjectStorageConfig:async()=>{events.push('default');return copy(config)},saveObjectStorageConnection:value=>{saveCalls++;submissions.push(copy(value));events.push('save-start');return new Promise(resolve=>{release=()=>{events.push('save-resolved');resolve(copy(value))}})},testObjectStorageConnection:async()=>{unexpected.push('connection-test');throw Error('External tests forbidden')},testObjectStorageSts:async()=>{unexpected.push('sts-test');throw Error('External tests forbidden')},testObjectStorageUploadFile:async()=>{unexpected.push('upload');throw Error('Uploads forbidden')}};
   flushSync(()=>root.render(h('div',{key:theme+'-'+host,className:host,style:{position:'fixed',inset:'20px',width:920,height:700,maxWidth:'calc(100vw - 40px)',maxHeight:'calc(100vh - 40px)',overflow:'auto',padding:16,background:'var(--surface-1)',display:'block'}},h(ObjectStorageSettings,{api,initialConfig:copy(config),language:'en',onSaved:value=>saved.push(copy(value)),onToast:()=>{},onError:message=>errors.push(message)}))));
   const button=await wait(()=>document.querySelector('.settings-save-button'),'production storage save button');await wait(()=>events.includes('list'),'initial connections read');await away();const before=palette(button,theme,host,'default'),fieldsBefore=[...mount.querySelectorAll('input')].map(element=>({type:element.type,value:element.value,checked:element.checked}));
   const point=await nativeClick(button,host+' save');await wait(()=>button.getAttribute('aria-busy')==='true'&&button.disabled&&saveCalls===1,host+' production deferred save in flight');await settle();const saving=palette(button,theme,host,'saving');
   check(submissions.length===1&&JSON.stringify(submissions[0])===JSON.stringify(config),host+' real production save captures current draft');
   await nativeClick(button,host+' disabled repeated save');await settle();check(saveCalls===1,host+' disabled native repeat does not submit again');check(button.getAttribute('aria-busy')==='true'&&button.disabled,host+' remains saving until actual deferred receipt');
   const savingAfterNativeRepeat=palette(button,theme,host,'saving');if(host==='settings-modal')await auditBridge().capture(theme+'-actual-production-saving');
   release();await wait(()=>button.getAttribute('aria-busy')==='false'&&!button.disabled&&saved.length===1,host+' accepted save restores usable production control');await away();const recovered=palette(button,theme,host,'recovered'),fieldsAfter=[...mount.querySelectorAll('input')].map(element=>({type:element.type,value:element.value,checked:element.checked}));
   check(JSON.stringify(fieldsAfter)===JSON.stringify(fieldsBefore),host+' save preserves editable draft fields');check(JSON.stringify(saved[0])===JSON.stringify(config),host+' accepted receipt reaches onSaved');check(errors.length===0&&unexpected.length===0,host+' no hidden external action or error');check(events.filter(event=>event==='save-start').length===1&&events.includes('save-resolved')&&events.includes('default'),host+' production save and refresh settle once');
   samples.push({theme,host,before,saving,savingAfterNativeRepeat,recovered,nativePoint:point,saveCalls,submissions,receipt:saved[0],draftFieldsPreserved:true,events,savingPalette:'Production saving is disabled and uses state-disabled-bg/state-disabled-text, with matching spinner and label foreground',unexpected});
   flushSync(()=>root.render(null));await paint();
  }
 }
 root.unmount();return{samples,supplierCalls:0,mainCalls:0,classification:'Real Electron production ObjectStorageSettings → SettingsSaveButton, native mouse input, deferred save API fixture; no Main persistence or supplier request'};
});`,
  })
  expect(audit.result.samples).toHaveLength(14)
  expect(audit.result.supplierCalls).toBe(0)
  expect(audit.result.mainCalls).toBe(0)
}, 110_000)
