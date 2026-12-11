import { cp, mkdir } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const projectRoot = fileURLToPath(new URL('../../../../../../../', import.meta.url))
const evidenceRoot = resolve(projectRoot, 'output/model-management-shell-polish-2026-10-19/voice-layout')
const cases = (['dark', 'light'] as const).flatMap((theme) =>
  ([1, 1.25, 1.5] as const).map((zoom) => ({ theme, zoom })),
)

function browserModule(theme: 'dark' | 'light', zoom: 1 | 1.25 | 1.5): string {
  return `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx';
import {VoiceResourceSettings} from '/src/renderer/src/components/settings/VoiceResourceSettings.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,setAuditValue as fill,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';

const theme=${JSON.stringify(theme)}, zoom=${zoom}, modelId='voice-model-a';
document.documentElement.dataset.theme=theme;
// Duplicate labels deliberately make identity depend on voiceId, not display text or row position.
let voices=Array.from({length:40},(_,i)=>({
  providerConnectionId:'voice-account-a',voiceId:'voice-'+String(i+1).padStart(3,'0'),
  label:i>=38?'同名旁白':i%2===0
    ?'中文超长旁白名称用于验证窄窗口自动换行与停用按钮保持独立且不会重叠 '+i
    :'EnglishNarratorWithAnExtremelyLongUnbrokenResourceNameForNarrowWindowLayout '+i,
  kind:'system',state:'ready',enabled:true,
}));
const requests=[], reads=[];
let changed=0;
const api={
  getVoiceCloneRequirements:async()=>({acceptedMimeTypes:['audio/wav'],minDurationSeconds:10,maxDurationSeconds:300,maxBytes:20000000,consentText:'我有权使用此声音',requiresPrepaidSpeakerId:false,requiresPreviewText:false,notes:[]}),
 getVoiceResourceScope:async()=> 'fixture-account-scope',
  listVoiceResources:async request=>{reads.push(request);return voices;},
  setVoiceResourceEnabled:async request=>{
    requests.push(request);
    voices=voices.map(voice=>voice.voiceId===request.voiceId?{...voice,enabled:request.enabled}:voice);
    return voices;
  },
  syncVoiceResources:async()=>{throw new Error('Layout audit must not synchronize providers');},
  cloneVoiceResource:async()=>{throw new Error('Layout audit must not upload audio');},
};
const host=document.createElement('div');document.body.append(host);
createRoot(host).render(h(ModalSurface,{
  open:true,labelledBy:'settings-title',backdropClassName:'settings-modal-backdrop',
  surfaceClassName:'settings-modal',onClose:()=>{},
},
  h('header',{className:'settings-modal-header'},h('h2',{id:'settings-title'},'设置')),
  h('div',{className:'settings-modal-body'},
    h('div',{className:'settings-layout settings-hub'},
      h('aside',{className:'settings-nav'},
        ...['通用','供应商','模型管理','对象存储','网络','任务'].map(label=>
          h('button',{key:label,type:'button','aria-pressed':label==='模型管理'},label))),
      h('div',{className:'settings-content'},
        h('div',{className:'settings-retained-section'},
          h('section',{className:'panel settings-panel media-catalog-settings'},
            h('header',{className:'settings-panel-heading'},h('h2',null,'模型管理')),
            h('div',{className:'settings-model-management-body'},
              h(VoiceResourceSettings,{api,models:[{id:modelId,label:'本地夹具 · Speech 2.8 HD',supportsVoiceClone:true}],
                onChanged:()=>{changed++;}})))))))));

const section=()=>document.querySelector('.voice-resource-settings');
const list=()=>section().querySelector('.voice-resource-list');
const rows=()=>[...(list()?.children??[])];
const button=row=>row.querySelector('button');
const rect=element=>element.getBoundingClientRect();
const bounds=element=>rect(element).toJSON();
const tolerance=1;

function assertLayout(){
  const owner=section(), voicesList=list(), ownerBox=rect(owner), listBox=rect(voicesList);
  check(owner.closest('[role="dialog"][aria-modal="true"]'),'Voice library lost settings-modal ownership');
  const body=owner.closest('.settings-model-management-body'),bodyBox=rect(body),ownerStyle=getComputedStyle(owner);
  const availableWidth=body.clientWidth-parseFloat(getComputedStyle(body).paddingRight);
  const innerWidth=ownerBox.width-parseFloat(ownerStyle.paddingLeft)-parseFloat(ownerStyle.paddingRight);
  check(ownerBox.width>0&&Math.abs(ownerBox.width-availableWidth)<=tolerance&&Math.abs(ownerBox.left-bodyBox.left)<=tolerance,'Voice section must align to the shared model content edges: '+JSON.stringify(bounds(owner)));
  check(listBox.width>0&&Math.abs(listBox.width-innerWidth)<=tolerance,'Voice list must fill its section content: '+JSON.stringify(bounds(voicesList)));
  const library=owner.querySelector('.voice-resource-library'),create=owner.querySelector('.voice-resource-create');
  check(Boolean(library.querySelector('[aria-label="查找音色"]'))&&Boolean(create.querySelector('[aria-label="新音色名称"]')),'Voice controls lost their labeled section');
  check(rect(create).top>=rect(library).bottom+16-tolerance,'Create voice must follow the library with clear spacing');
  check(getComputedStyle(owner).backgroundColor!==getComputedStyle(owner.closest('.settings-content')).backgroundColor,'Voice management must be visually separate from model settings');
  const heading=owner.querySelector('.voice-resource-heading');
  check(getComputedStyle(heading).position==='static'&&getComputedStyle(heading).backgroundColor==='rgba(0, 0, 0, 0)','Voice heading must keep the section surface without an inherited sticky plate');
  for(const element of [document.documentElement,document.body,document.querySelector('.settings-content'),owner,voicesList]){
    check(element.scrollWidth<=element.clientWidth+tolerance,'Horizontal overflow at '+element.className+': '+element.scrollWidth+'/'+element.clientWidth);
  }
  for(const element of owner.querySelectorAll('input, .select-menu-button, button')){
    const box=rect(element);
    check(box.left>=ownerBox.left-tolerance&&box.right<=ownerBox.right+tolerance,
      'Service, clone, search or action escapes compact form: '+JSON.stringify(bounds(element)));
    check(element.type==='checkbox'||box.height>=32-tolerance,'Control is smaller than 32px: '+JSON.stringify(bounds(element)));
  }
  const gaps=rows().map(row=>{
    const name=row.querySelector('span'), nameBox=rect(name), actionBox=rect(button(row));
    check(nameBox.width>0&&nameBox.right<=actionBox.left-12+tolerance,
      'Long name overlaps action or loses 12px separation: '+JSON.stringify({name:bounds(name),action:bounds(button(row))}));
    check(name.scrollWidth<=name.clientWidth+tolerance,'Long resource name does not wrap within its column');
    check(actionBox.right<=voicesList.getBoundingClientRect().left+voicesList.clientWidth-8+tolerance,
      'Action invades the reserved scrollbar gutter');
    return actionBox.left-nameBox.right;
  });
  return {formWidth:ownerBox.width,listWidth:listBox.width,availableWidth,innerWidth,minGap:Math.min(...gaps),
    clientWidth:voicesList.clientWidth,actionRight:rect(button(rows()[0])).right};
}

async function nativeClick(element){
  element.scrollIntoView({block:'nearest'});await paint();
  const box=rect(element),x=box.x+box.width/2,y=box.y+box.height/2;
  check(element.contains(document.elementFromPoint(x,y)),'Action is clipped or occluded');
  for(const type of ['mouseMove','mouseDown','mouseUp'])
    await auditBridge().input({type,x:x*zoom,y:y*zoom,...(type==='mouseMove'?{}:{button:'left'})});
  await paint();
}

async function reachLastRow(){
  const content=document.querySelector('.settings-content'),voicesList=list();
  voicesList.scrollTop=0;voicesList.scrollIntoView({block:'end'});await paint();
  check(voicesList.scrollHeight>voicesList.clientHeight,'40 voices must exercise an inner scrollbar');
  const outerScrollTop=content.scrollTop,box=rect(voicesList);
  const x=box.left+box.width/2,y=Math.max(box.top,rect(content).top)+
    (Math.min(box.bottom,rect(content).bottom)-Math.max(box.top,rect(content).top))/2;
  check(voicesList.contains(document.elementFromPoint(x,y)),'Inner list cannot receive wheel input');
  for(let attempt=0;attempt<8&&voicesList.scrollTop+voicesList.clientHeight<voicesList.scrollHeight-tolerance;attempt++){
    await auditBridge().input({type:'mouseWheel',x:x*zoom,y:y*zoom,deltaY:-2000});
    await paint();
  }
  check(voicesList.scrollTop>0&&voicesList.scrollTop+voicesList.clientHeight>=voicesList.scrollHeight-tolerance,
    'Native wheel cannot reach the final inner-list row: '+JSON.stringify({top:voicesList.scrollTop,height:voicesList.clientHeight,total:voicesList.scrollHeight}));
  const last=button(rows().at(-1)),lastBox=rect(last),listBox=rect(voicesList);
  check(lastBox.top>=listBox.top-tolerance&&lastBox.bottom<=listBox.bottom+tolerance,
    'Last action is clipped by the inner list: '+JSON.stringify(bounds(last)));
  check(Math.abs(content.scrollTop-outerScrollTop)<=tolerance,'Inner wheel unexpectedly scrolled the settings page');
  check(last.contains(document.elementFromPoint(lastBox.x+lastBox.width/2,lastBox.y+lastBox.height/2)),
    'Last action is not reachable by pointer');
  return {scrollTop:voicesList.scrollTop,scrollHeight:voicesList.scrollHeight,clientHeight:voicesList.clientHeight};
}

runRendererAudit(async()=>{
  await wait(()=>section()?.getAttribute('aria-busy')==='false'&&rows().length===40,'40 fixture voices');
  const viewports=[];
  for(const viewport of [{name:'regular',width:1440,height:1000},{name:'narrow',width:960,height:900}]){
    // Navigation may reset an initial Electron zoom; apply and verify it on the loaded document.
    await auditBridge().viewport({width:viewport.width,height:viewport.height,zoom});await paint();
    check(Math.abs(innerWidth-viewport.width/zoom)<=tolerance,'Requested zoom did not apply');
    document.querySelector('.settings-content').scrollTop=0;list().scrollTop=0;await paint();
    const geometry=assertLayout();
    await auditBridge().capture(viewport.name+'-top');
    const scroll=await reachLastRow();
    await auditBridge().capture(viewport.name+'-last-row');
    viewports.push({name:viewport.name,cssViewport:[innerWidth,innerHeight],...geometry,...scroll});
  }
  const search=section().querySelector('[aria-label="查找音色"]');
  await fill(search,'中文超长旁白');
  check(rows().length===19&&rows().every(row=>row.textContent.includes('中文超长旁白')),'Chinese label filter changed resource identity');
  await fill(search,'eNgLiShNaRrAtOr');
  check(rows().length===19&&rows().every(row=>row.textContent.includes('EnglishNarrator')),'English filter lost case-insensitive matching');
  await fill(search,'同名旁白');
  check(rows().length===2,'Fixture must retain both resources with duplicate labels');
  await fill(search,'VOICE-040');
  check(rows().length===1,'Exact voice ID filter must select only the final resource');
  const filtered=assertLayout(),narrow=viewports[1];
  check(Math.abs(filtered.clientWidth-narrow.clientWidth)<=tolerance&&Math.abs(filtered.actionRight-narrow.actionRight)<=tolerance,
    'Filtering removed the stable gutter or shifted the action column');
  await nativeClick(button(rows()[0]));
  await wait(()=>section().getAttribute('aria-busy')==='false'&&button(rows()[0]).textContent==='启用','local disable completion');
  check(JSON.stringify(requests)==='[{"modelConfigId":"voice-model-a","voiceId":"voice-040","enabled":false}]',
    'Disable used a row position or duplicate label instead of the selected resource identity: '+JSON.stringify(requests));
  check(voices.filter(voice=>!voice.enabled).length===1&&!voices[39].enabled&&voices[38].enabled,
    'Disabling one duplicate name changed another resource');
  check(changed===1&&reads.length===1&&reads[0].modelConfigId===modelId,'Unexpected resource reload or change callback');
  await auditBridge().capture('filtered-disabled-resource');
  await fill(search,'');
  check(rows().length===40&&rows().filter(row=>button(row).textContent==='启用').length===1&&
    button(rows()[39]).textContent==='启用'&&button(rows()[38]).textContent==='停用',
    'Clearing the filter lost the local disabled resource identity');
  assertLayout();
  return {theme,zoom,voices:voices.length,viewports,filterIdentity:true,disabledIdentity:true,requests};
});
`
}

type LayoutResult = {
  theme: string
  zoom: number
  voices: number
  viewports: { name: string; formWidth: number; listWidth: number; availableWidth: number; innerWidth: number; minGap: number }[]
  filterIdentity: boolean
  disabledIdentity: boolean
  requests: { modelConfigId: string; voiceId: string; enabled: boolean }[]
}

async function keepEvidence(directory: string): Promise<void> {
  await mkdir(evidenceRoot, { recursive: true })
  await cp(resolve(projectRoot, directory), resolve(evidenceRoot, basename(directory)), { recursive: true })
}

it.each(cases)('keeps the settings voice library compact and reachable in $theme at zoom $zoom', async ({ theme, zoom }) => {
  try {
    const { result, directory } = await runElectronRendererAudit<LayoutResult>({
      label: `voice-library-compact-${theme}-${Math.round(zoom * 100)}`,
      module: browserModule(theme, zoom),
      width: 1440,
      height: 1000,
      zoom,
      graphics: 'warp',
      timeoutMs: 60_000,
    })
    await keepEvidence(directory)
    expect(result).toMatchObject({
      theme, zoom, voices: 40, filterIdentity: true, disabledIdentity: true,
      requests: [{ modelConfigId: 'voice-model-a', voiceId: 'voice-040', enabled: false }],
    })
    expect(result.viewports.map((viewport) => viewport.name)).toEqual(['regular', 'narrow'])
    for (const viewport of result.viewports) {
      expect(Math.abs(viewport.formWidth - viewport.availableWidth)).toBeLessThanOrEqual(1)
      expect(Math.abs(viewport.listWidth - viewport.innerWidth)).toBeLessThanOrEqual(1)
      expect(viewport.minGap).toBeGreaterThanOrEqual(11)
    }
  } catch (error) {
    const directory = error instanceof Error
      ? /Renderer audit (?:failed|did not report completion): (output[^\r\n]+)/u.exec(error.message)?.[1]
      : undefined
    if (directory) await keepEvidence(directory)
    throw error
  }
}, 90_000)
