import { cp, mkdir } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {MediaCatalogSettings} from '/src/renderer/src/components/settings/MediaCatalogSettings.tsx';
import {getMediaCatalogCopy} from '/src/renderer/src/components/settings/mediaCatalogSettingsCopy.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,visibleAuditElement as visible,assertWithinViewport,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const configuration=Object.fromEntries(new URLSearchParams(location.hash.slice(1))),language=configuration.language,zoom=Number(configuration.zoom);
document.documentElement.dataset.theme=configuration.theme;
const copy=getMediaCatalogCopy(language),requests=[],errors=[],fingerprint='defaults-polish-fixture';
const kinds=[{mediaKind:'text'},{mediaKind:'image'},{mediaKind:'video'},{mediaKind:'audio',audioIntent:'speech'},{mediaKind:'audio',audioIntent:'music'}];
const key=kind=>kind.audioIntent??kind.mediaKind;
const model=(kind,suffix,extra={})=>({id:key(kind)+'-'+suffix,providerInstallationId:'provider',displayName:'Long '+key(kind)+' model '+suffix+' with a readable provider name '+('catalog label beyond the widest single-column field '.repeat(2)),upstreamModel:key(kind)+'-'+suffix,...kind,enabled:true,runtimeReadiness:'ready',availability:'available',catalogSource:'manual',supportState:'supported',lifecycle:'managed',isDefault:suffix==='current',...extra});
let models=kinds.flatMap(kind=>[model(kind,'current'),model(kind,'next'),model(kind,'disabled',{enabled:false,availability:'disabled'}),model(kind,'candidate',{lifecycle:'candidate'}),model(kind,'not-ready',{runtimeReadiness:'unavailable'})]);
models.push(model({mediaKind:'audio',audioIntent:'sound'},'other-intent'));
let failNext=false,reads=0;
const readiness={runtime:{state:'ready'},model:{state:'ready'},run:{state:'idle'},queue:[],blockers:[],canSubmit:true,models:[
 {modelConfigId:'text-current',state:'untested'},{modelConfigId:'text-next',state:'ready'},
 {modelConfigId:'text-disabled',state:'ready'},{modelConfigId:'text-not-ready',state:'retest_required'},
 {modelConfigId:'image-current',state:'ready'}
]};
const api={
 creative:async request=>{check(request.type==='readiness','unexpected assistant request');reads++;return reads===1?{result:readiness}:{error:'unavailable'}},
 listProviderInstallationDefinitions:async()=>({registryFingerprint:fingerprint,definitions:[{id:'fixture',displayNameKey:'provider.openaiCompatible.label',vendorGroupId:'openai',vendorGroupLabelKey:'provider.openaiCompatible.label',classification:'custom',mediaKinds:['text','image','video','audio'],setupFields:[]}]}),
 listProviderInstallations:async()=>[{id:'provider',providerDefinitionId:'fixture',connectionKind:'custom',vendorGroupId:'openai',displayName:'Fixture provider with a long name',mediaKinds:['text','image','video','audio'],enabled:true,modelCount:models.length,fieldStatuses:[],configurationStatus:{state:'ready'}}],
 listManagedProviderModels:async()=>structuredClone(models),
 setDefaultManagedProviderModel:async request=>{
  requests.push(structuredClone(request));if(failNext){failNext=false;throw Error('fixture default rejected');}
  models=models.map(model=>model.mediaKind===request.mediaKind&&model.audioIntent===request.audioIntent?{...model,isDefault:model.id===request.modelConfigId}:model);
 },
};
const host=document.createElement('main');host.className='settings-modal';host.style.cssText='display:block;width:min(960px,calc(100vw - 48px));height:calc(100dvh - 48px);margin:24px auto;overflow:hidden';document.body.append(host);
const root=createRoot(host);
root.render(h('div',{className:'settings-content'},h('div',{className:'settings-retained-section'},h(MediaCatalogSettings,{api,language,section:'models',onError:message=>errors.push(message),onToast:()=>{throw Error('Unexpected settings success notice')}}))));
const rows=()=>[...host.querySelectorAll('.settings-default-row')],fields=()=>rows().map(row=>row.querySelector('.select-menu-button'));
const click=async element=>{
 element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
 check(element.contains(document.elementFromPoint(x,y)),'Default selector/action is occluded');
 for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:x*zoom,y:y*zoom,...(type==='mouseMove'?{}:{button:'left'})});
 await paint();
};
const closeMenu=async()=>{for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Escape'});await wait(()=>!visible('[role=listbox]'),'default menu closed');};
const choose=async(index,value)=>{
 await click(fields()[index]);const option=await wait(()=>visible('[role=option][data-value="'+value+'"]'),'default option '+value);await click(option);
 await wait(()=>host.querySelector('.media-catalog-settings').getAttribute('aria-busy')==='false','default write settled');check(!visible('[role=listbox]'),'select must close on commit');
};
const expectedLabels=language==='zh'?['文本','图片','视频','音频','音乐']:['Text','Image','Video','Audio','Music'];
runRendererAudit(async()=>{
 // Apply zoom after navigation; Chromium can reset the initial about:blank zoom.
 await auditBridge().viewport({width:Number(configuration.width),height:Number(configuration.height),zoom});await paint();
 check(Math.abs(innerWidth-Number(configuration.width)/zoom)<1,'Default audit did not enter its requested scaled viewport');
 await wait(()=>fields().length===5&&!fields().some(field=>field.disabled),'five default selectors');
 await Promise.all(host.getAnimations().map(animation=>animation.finished));await paint();
 const labels=rows().map(row=>row.querySelector('label').textContent);
 check(JSON.stringify(labels)===JSON.stringify(expectedLabels),'Default category labels/order include generation or Canvas suffixes');
 const boxes=rows().map(row=>{
  const label=row.querySelector('label'),field=row.querySelector('.select-menu-button'),r=row.getBoundingClientRect(),l=label.getBoundingClientRect(),f=field.getBoundingClientRect();
  check(document.getElementById(label.htmlFor)===field&&label.control===field,'Default label is not associated with its selector');
  check(field.getAttribute('aria-label')===copy.defaultModel+': '+label.textContent,'Accessible default name differs from the concise label');
  check(l.width<=36&&Math.abs(f.left-l.right-6)<1&&Math.abs((l.top+l.bottom)-(f.top+f.bottom))<1,'Default labels are not close to their aligned selectors');
  check(Math.abs(f.left-r.left-42)<1&&Math.abs(f.width-(r.width-42))<1&&f.width>=120,'Default selector does not fill its content width or lost a usable target');
  check(Math.abs(f.height-32)<1&&getComputedStyle(field).fontSize==='13px','Default field lost compact geometry');
  check(Math.abs(f.right-r.right)<1&&row.scrollWidth<=row.clientWidth+1,'Default selector does not fill its row or overflows');
  const value=field.querySelector('span'),style=getComputedStyle(value);
  check(style.textOverflow==='ellipsis'&&style.whiteSpace==='nowrap'&&style.overflow==='hidden'&&value.scrollWidth>value.clientWidth,'Long default name is not truncated to one line: '+JSON.stringify({kind:label.textContent,scrollWidth:value.scrollWidth,clientWidth:value.clientWidth,textOverflow:style.textOverflow,whiteSpace:style.whiteSpace,overflow:style.overflow}));
  check(field.title===value.textContent&&field.title.includes('with a readable provider name')&&!field.title.includes('…'),'Default name lost its complete accessible title');
  assertWithinViewport(field,'Default selector');return {left:r.left,top:r.top,fieldLeft:f.left,fieldRight:f.right,width:f.width};
 });
 const columns=[...new Set(boxes.map(box=>Math.round(box.left)))];
 for(const column of columns){const group=boxes.filter(box=>Math.round(box.left)===column);check(group.every(box=>Math.abs(box.fieldLeft-group[0].fieldLeft)<1&&Math.abs(box.width-group[0].width)<1),'Selectors in one column have inconsistent width/alignment');}
 check(host.scrollWidth<=host.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1,'Default model area widened the page');
 await auditBridge().capture('default-models-aligned-'+language+'-'+configuration.theme+'-'+Math.round(zoom*100));
 for(let index=0;index<kinds.length;index++){
  const kind=kinds[index];await click(fields()[index]);const list=await wait(()=>visible('[role=listbox]'),'default candidate list');
  const values=[...list.querySelectorAll('[role=option]')].map(option=>option.dataset.value);
  check(JSON.stringify(values)===JSON.stringify(['',key(kind)+'-current',key(kind)+'-next']),'Default eligibility or audio intent isolation changed for '+key(kind)+': '+JSON.stringify(values));
  await closeMenu();await choose(index,key(kind)+'-next');
  const expected={registryFingerprint:fingerprint,...kind,modelConfigId:key(kind)+'-next'};
  check(JSON.stringify(requests.at(-1))===JSON.stringify(expected),'Default request changed media/audio identity or registry fingerprint');
  check(fields()[index].dataset.value===key(kind)+'-next','Saved default did not refresh the actual selector');
 }
 await choose(3,'');check(JSON.stringify(requests.at(-1))===JSON.stringify({registryFingerprint:fingerprint,mediaKind:'audio',audioIntent:'speech'}),'Clearing Audio changed its speech intent or sent an empty ID');
 check(fields()[3].dataset.value===''&&fields()[4].dataset.value==='music-next','Clearing Audio changed the Music default');
 failNext=true;await choose(0,'text-current');await wait(()=>visible('[role=alert]',host),'visible default save failure');
 check(errors.length===1&&fields()[0].dataset.value==='text-next','Failed default write overwrote the last saved value or lost its error');
 await choose(0,'text-current');await wait(()=>!visible('[role=alert]',host),'default retry clears failure');
 check(fields()[0].dataset.value==='text-current','Default retry did not update the value');
 await auditBridge().capture('default-models-retried-'+language+'-'+Math.round(zoom*100));
 check(reads===0,'assistant status loaded without filter');
 await click(host.querySelector('.media-model-filter-toolbar > button[aria-expanded]'));
 const filter=await wait(()=>visible('.media-model-filter-advanced input[type=checkbox]',host),'tool calling filter');
 const results=()=>[...host.querySelectorAll('.settings-model-management-body .media-model-list .media-model-row')];
 const total=results().length;
 await click(filter);await wait(()=>results().length===1,'verified model only');
 check(results()[0].textContent.includes('text-next')&&reads===1,'unverified model shown');
 check(host.scrollWidth<=host.clientWidth+1,'assistant tool filter overflow');
 await auditBridge().capture('tool-calling-filter-'+language+'-'+Math.round(zoom*100));
 await click(filter);await wait(()=>results().length===total,'clear filter');
 await click(filter);await wait(()=>visible('.media-model-empty-state [role=alert]'),'verification unavailable');
 check(results().length===0,'stale verified model after failure');
 await click(host.querySelector('.media-model-empty-state button'));await wait(()=>results().length===models.length&&!filter.checked,'recover list');
 check(models.every(model=>results().some(row=>row.querySelector('summary').textContent.trim()===model.displayName.trim() && row.querySelector('code')?.textContent===model.upstreamModel)),'clear filters lost model identities');
 root.unmount();return {labels,columns:columns.length,aligned:true,compactFields:true,fullTitles:true,nativeClicks:true,defaultWrites:requests.length,ipcUnchanged:true,eligibleModelsOnly:true,audioMusicIsolated:true,failureRetry:true,realProviderCalls:0};
});
`

it.each([
  { width: 1280, height: 820, zoom: 1, language: 'zh', theme: 'dark' },
  { width: 1440, height: 900, zoom: 1, language: 'en', theme: 'light' },
  { width: 1000, height: 800, zoom: 1.25, language: 'zh', theme: 'light' },
  { width: 1100, height: 900, zoom: 1.5, language: 'en', theme: 'dark' },
] as const)('aligns five concise defaults and preserves Main requests: $language / $theme / $zoom', async (configuration) => {
  const { result, directory } = await runElectronRendererAudit<{
    labels: string[]
    columns: number
    aligned: boolean
    compactFields: boolean
    fullTitles: boolean
    nativeClicks: boolean
    defaultWrites: number
    ipcUnchanged: boolean
    eligibleModelsOnly: boolean
    audioMusicIsolated: boolean
    failureRetry: boolean
    realProviderCalls: number
  }>({
    label: `settings-defaults-${configuration.language}-${configuration.theme}-${Math.round(configuration.zoom * 100)}`,
    ...configuration,
    graphics: 'warp',
    module: `location.hash=${JSON.stringify(new URLSearchParams(Object.entries(configuration).map(([key, value]) => [key, String(value)])).toString())};${module}`,
  })
  const destination = resolve('../../output/settings-layout-refinement-2026-10-16', basename(directory))
  await mkdir(destination, { recursive: true })
  await cp(resolve('../..', directory), destination, { recursive: true })
  expect(result.labels).toEqual(configuration.language === 'zh'
    ? ['文本', '图片', '视频', '音频', '音乐']
    : ['Text', 'Image', 'Video', 'Audio', 'Music'])
  expect(result.columns).toBe(configuration.width / configuration.zoom <= 760 ? 1 : 2)
  expect(result).toMatchObject({
    aligned: true, compactFields: true, fullTitles: true, nativeClicks: true, defaultWrites: 8, ipcUnchanged: true,
    eligibleModelsOnly: true, audioMusicIsolated: true, failureRetry: true, realProviderCalls: 0,
  })
}, 90_000)
