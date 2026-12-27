import { cp, mkdir } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

async function preserveEvidence(directory: string): Promise<void> {
  const destination = resolve('../../output/settings-director-polish-2026-10-16', basename(directory))
  await mkdir(destination, { recursive: true })
  await cp(resolve('../..', directory), destination, { recursive: true })
}

const module = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ProviderInstallationEditor} from '/src/renderer/src/components/settings/ProviderInstallationEditor.tsx';
import {getMediaCatalogCopy} from '/src/renderer/src/components/settings/mediaCatalogSettingsCopy.ts';
import {SettingsDraftContext} from '/src/renderer/src/components/settings/SettingsDraftContext.tsx';
import {SettingsDraftSession} from '/src/renderer/src/components/settings/SettingsDraftSession.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,clickAudit as click,setAuditValue as fill,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const definition={id:'fixture',label:'Fixture',vendorGroupId:'fixture',vendorGroupLabel:'Fixture',classification:'official',officialSetup:true,officialUrlPreset:'https://fixture.invalid',mediaKinds:['text'],fields:[{key:'baseUrl',label:'URL',control:'text',required:true},{key:'apiKey',label:'Key',control:'secret',required:true}]};
const instance=(id,label)=>({id,label,providerLabel:'Fixture',providerDefinitionId:'fixture',connectionKind:'official',vendorGroupId:'fixture',mediaKinds:['text'],modelCount:0,fieldStatuses:[{key:'baseUrl',configured:true},{key:'apiKey',configured:true}],credentialState:'configured',enabled:true});
let installations=[instance('b','First stable'),instance('a','Second stable')],writes=0,reads=0;
const api=new Proxy({getProviderInstallationEditorData:async()=>{reads++;return{editableValues:{baseUrl:'https://fixture.invalid'}}}}, {get(target,key){return target[key]??(()=>{writes++;throw Error('Unexpected mutation/network '+String(key))})}});
const session=new SettingsDraftSession();const host=document.createElement('main');host.className='settings-modal';host.style.width='100%';document.body.append(host);const root=createRoot(host);
const render=async(language='en')=>{flushSync(()=>root.render(h(SettingsDraftContext.Provider,{value:session},h(ProviderInstallationEditor,{copy:getMediaCatalogCopy(language),language,publicApi:api,settings:{definitions:[definition],installations,models:[],busy:false,clearOperationError(){},run:async callback=>callback()}}))));await paint()};
const parent=()=>document.querySelector('.settings-provider-group>button');
const name=()=>document.querySelector('.settings-provider-detail input');
const selected=()=>document.querySelector('.settings-provider-instance[aria-pressed=true]');
runRendererAudit(async()=>{
 await render();await click(parent());await wait(()=>name()?.value==='First stable','first stable child');
 check(selected()?.textContent.includes('First stable')&&!document.querySelector('.settings-provider-overview'),'Parent showed overview');
 await fill(name(),'First draft');await fill(document.querySelector('input[name=apiKey]'),'private-fixture-draft');
 await click([...document.querySelectorAll('.settings-provider-instance')].find(item=>item.textContent.includes('Second stable')));await wait(()=>name()?.value==='Second stable','second child');await fill(name(),'Second draft');
 await click(parent());await wait(()=>name()?.value==='First draft','first draft');check(document.querySelector('input[name=apiKey]').value==='private-fixture-draft','Credential draft lost');
 await fill(document.querySelector('input[type=search]'),'Second');await click(parent());await wait(()=>name()?.value==='Second draft','first visible filtered child');
 await fill(document.querySelector('input[type=search]'),'');await click(parent());await wait(()=>name()?.value==='First draft','before first removal');await auditBridge().viewport({width:1440,height:900,zoom:1});await auditBridge().capture('provider-multiple-en-dark-100');installations=installations.slice(1);await render();check(name().value==='Second draft','Deleted first child did not fall back automatically');
 installations=[{...installations[0],enabled:false}];await render();check(name().value==='Second draft','Disabled child lost editable draft');
 const add=document.querySelector('.settings-provider-group button[title="'+getMediaCatalogCopy('en').newConfiguration+'"]');check(add,'Parent has no add configuration entry');await click(add);await fill(name(),'New draft');await click(parent());await click(add);check(name().value==='New draft','New configuration draft lost');
 installations=[];await render();await click(parent());check(name()&&!selected()&&!document.querySelector('.settings-provider-overview'),'Empty provider did not enter create form');
 check(writes===0,'Navigation mutated defaults/configuration or requested models');
 await auditBridge().viewport({width:1024,height:768,zoom:1.25});document.documentElement.dataset.theme='light';await render('zh');await auditBridge().capture('provider-empty-zh-light-125');
 root.render(null);await paint();await render('en');check(name().value==='New draft','Returning to settings discarded draft');
 return {stable:true,filtered:true,deleted:true,disabled:true,drafts:true,empty:true,mutations:writes,editorReads:reads>0};
});
`

it('navigates to the first visible provider configuration and retains every draft without mutations', async () => {
  const { result, directory } = await runElectronRendererAudit({ label: 'provider-navigation-repair', module, graphics: 'warp' })
  await preserveEvidence(directory)
  expect(result).toEqual({
    stable: true, filtered: true, deleted: true, disabled: true, drafts: true, empty: true, mutations: 0, editorReads: true,
  })
}, 90_000)

it('orders the official catalog with local brand logos while preserving IDs, child order and third-party order', async () => {
  const { result, directory } = await runElectronRendererAudit({
    label: 'provider-official-catalog-order',
    graphics: 'warp',
    module: `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ProviderInstallationEditor} from '/src/renderer/src/components/settings/ProviderInstallationEditor.tsx';
import {getMediaCatalogCopy} from '/src/renderer/src/components/settings/mediaCatalogSettingsCopy.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,clickAudit as click,setAuditValue as fill,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const definition=(id,label,vendorGroupId=id,officialSetup=true)=>({id,label,vendorGroupId,vendorGroupLabel:label,classification:officialSetup?'official':'custom',officialSetup,officialUrlPreset:'https://fixture.invalid',mediaKinds:['text'],fields:[{key:'baseUrl',label:'URL',control:'text',required:true},{key:'apiKey',label:'Key',control:'secret',required:true}]});
const definitions=[definition('google','Gemini'),definition('future-b','Future B'),definition('openai-compatible','OpenAI','openai'),definition('deepseek','DeepSeek'),definition('minimax','MiniMax'),definition('future-a','Future A'),definition('bailian','阿里云百炼'),definition('volcengine','火山引擎'),definition('third-party-compatible','Compatible','openai',false)];
const instance=(id,label,providerDefinitionId,connectionKind)=>({id,label,providerLabel:label,providerDefinitionId,connectionKind,vendorGroupId:definitions.find(d=>d.id===providerDefinitionId).vendorGroupId,mediaKinds:['text'],modelCount:0,fieldStatuses:[],credentialState:'missing',enabled:true});
const installations=[instance('third-z','Third first','third-party-compatible','custom'),instance('openai-z','OpenAI first','openai-compatible','official'),instance('third-a','Third second','third-party-compatible','custom'),instance('openai-a','OpenAI second','openai-compatible','official')];
Object.assign(installations[0],{modelCount:7,credentialState:'unavailable',enabled:false});
const original=JSON.stringify({definitions,installations});let writes=0,reads=0;
const api=new Proxy({getProviderInstallationEditorData:async({providerInstallationId})=>{reads++;if(providerInstallationId==='third-z')throw Error('fixture read failure');return{editableValues:{baseUrl:'https://fixture.invalid'}}}}, {get(target,key){return target[key]??(()=>{writes++;throw Error('Unexpected mutation/network '+String(key))})}});
const host=document.createElement('main');host.className='settings-modal';host.style.width='100%';document.body.append(host);const root=createRoot(host);
const render=async(language='zh')=>{flushSync(()=>root.render(h(ProviderInstallationEditor,{copy:getMediaCatalogCopy(language),language,publicApi:api,settings:{definitions,installations,models:[],busy:false,clearOperationError(){},run:async callback=>callback()}})));await paint();await Promise.all(host.getAnimations({subtree:true}).filter(animation=>animation.effect?.getTiming().iterations!==Infinity).map(animation=>animation.finished));};
const groups=()=>[...host.querySelectorAll('.settings-provider-group > button:first-child')];
const labels=()=>groups().map(button=>button.querySelector('strong').textContent);
const thirds=()=>[...host.querySelectorAll('.settings-provider-sidebar nav > .settings-provider-sort-row > button:not(.settings-provider-order-handle) strong')].map(el=>el.textContent);
const nameOnly=()=>{
 check(!host.querySelector('.settings-provider-sidebar nav button small'),'Provider names retained status subtitles');
 for(const button of [...groups(),...host.querySelectorAll('.settings-provider-sidebar nav > .settings-provider-sort-row > button:not(.settings-provider-order-handle)')]){
  check(button.textContent.trim()===button.querySelector('strong').textContent.trim(),'Provider entry includes non-name status text');
 }
 for(const button of host.querySelectorAll('.settings-provider-instance'))check(button.textContent.trim()===button.title,'Child connection retained service/status text');
};
runRendererAudit(async()=>{
 await render();check(JSON.stringify(labels())===JSON.stringify(['火山引擎','阿里云百炼','MiniMax','DeepSeek','OpenAI','Gemini','Future B','Future A']),'Official catalog order or future-vendor stability changed');
 check(JSON.stringify(thirds())===JSON.stringify(['Third first','Third second']),'Third-party order changed');
 nameOnly();check(host.querySelector('.settings-provider-detail .settings-field-help'),'Configuration guidance was removed with navigation subtitles');
 const nav=host.querySelector('.settings-provider-sidebar nav')
 const add=host.querySelector('.settings-provider-sidebar > button')
 check(add.getBoundingClientRect().top - nav.lastElementChild.getBoundingClientRect().bottom <= 16, 'Add provider detached from list')
 const themeColors=[];
 for(const theme of ['dark','light']){
  document.documentElement.dataset.theme=theme;await paint();
  await Promise.all(host.getAnimations({subtree:true}).filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})));await paint();
  const known=groups().slice(0,6);check(known.every(button=>button.querySelectorAll('.official-provider-logo').length===1),'Known official vendor must have one logo');
  check(groups().slice(6).every(button=>!button.querySelector('.official-provider-logo')),'Unknown vendor must not inherit another brand logo');
  check(!host.querySelector('.settings-provider-sidebar nav > .settings-provider-sort-row > button:not(.settings-provider-order-handle) .official-provider-logo'),'Third-party connection inherited an official logo');
  for(const button of known){
   const logo=button.querySelector('.official-provider-logo'),name=button.querySelector('strong > span:last-child'),r=logo.getBoundingClientRect(),n=name.getBoundingClientRect();
   check(logo.getAttribute('aria-hidden')==='true'&&Math.abs(r.width-18)<0.01&&Math.abs(r.height-18)<0.01,'Logo must be decorative and fixed at 18px: '+JSON.stringify({name:name.textContent,width:r.width,height:r.height}));
   check(r.right<=n.left&&Math.abs((r.top+r.bottom)-(n.top+n.bottom))<1,'Logo must share the provider name row');
   check(button.getAttribute('aria-pressed')!==null&&button.type==='button','Logo changed provider button semantics');
   if(logo instanceof HTMLImageElement){await logo.decode();check(logo.alt===''&&logo.naturalWidth>0&&(new URL(logo.src).origin===location.origin||logo.src.startsWith('data:image/svg+xml')),'Color logo must decode from a bundled local SVG without an accessible duplicate label: '+JSON.stringify({alt:logo.alt,width:logo.naturalWidth,source:logo.src.slice(0,90)}));}
  }
  const openai=known[4].querySelector('.official-provider-logo'),style=getComputedStyle(openai);
  check(style.maskImage!=='none'&&(style.maskImage.includes('openai.svg')||style.maskImage.includes('data:image/svg+xml'))&&style.backgroundColor===style.color&&style.color!=='rgba(0, 0, 0, 0)','OpenAI must use a local mask with a visible inherited theme color');themeColors.push(style.color);
  await auditBridge().capture('providers-brands-'+theme);
 }
 check(themeColors[0]!==themeColors[1],'OpenAI logo did not adapt to dark/light text contrast');
 check(host.querySelector('.settings-provider-detail h3 .official-provider-logo'),'Official detail heading lost the provider logo');
 await click(groups().find(button=>button.querySelector('strong').textContent==='OpenAI'));
 const children=[...host.querySelectorAll('.settings-provider-instance')];check(children.length===2&&children[0].title==='OpenAI first'&&children[1].title==='OpenAI second','Official configuration order changed');
 nameOnly();check(host.querySelectorAll('.settings-provider-header small').length===2,'Official detail credential/service information was removed');
 check(children[0].getAttribute('aria-pressed')==='true'&&groups().every(button=>button.getAttribute('aria-pressed')==='false'),'Catalog and child selection semantics changed');
 await click([...host.querySelectorAll('.settings-provider-sidebar nav > .settings-provider-sort-row > button:not(.settings-provider-order-handle)')].find(button=>button.querySelector('strong')?.textContent==='Third first'));check(!host.querySelector('.settings-provider-detail h3 .official-provider-logo'),'Custom connection header must not claim an official logo');
 await wait(()=>host.querySelector('.settings-provider-detail [role=alert]'),'detail read error');nameOnly();check(host.querySelector('.settings-provider-header small')?.textContent===getMediaCatalogCopy('zh').credentialStates.unavailable,'Third-party detail credential state was removed');
 await auditBridge().capture('provider-name-only-detail-error');
 await fill(host.querySelector('input[type=search]'),'Third');check(!groups().length&&thirds().join('|')==='Third first|Third second','Search changed third-party sequence');
 await fill(host.querySelector('input[type=search]'),'');await render('en');check(labels()[0]==='火山引擎'&&thirds().join('|')==='Third first|Third second','Locale changed identity-based sorting');
 nameOnly();
 check(JSON.stringify({definitions,installations})===original&&writes===0,'Display sorting mutated IDs/catalog/configuration or invoked a network action');
 await auditBridge().capture('providers-official-order');
 return{officialOrder:true,futureOrderStable:true,thirdPartyOrder:true,configurationOrder:true,idsUnchanged:true,localLogos:true,themeAware:true,nameOnly:true,detailErrorsRetained:true,detailGuidanceRetained:true,mutations:writes};
});`,
  })
  await preserveEvidence(directory)
  expect(result).toEqual({
    officialOrder: true,
    futureOrderStable: true,
    thirdPartyOrder: true,
    configurationOrder: true,
    idsUnchanged: true,
    localLogos: true,
    themeAware: true,
    nameOnly: true,
    detailErrorsRetained: true,
    detailGuidanceRetained: true,
    mutations: 0,
  })
}, 90_000)
