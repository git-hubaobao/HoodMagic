import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('records and dispatches shortcuts, folds notifications and keeps large model lists within settings', async () => {
  const {result} = await runElectronRendererAudit({
    label:'settings-workflow',width:1280,height:820,graphics:'warp',
    module:`
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import '/src/renderer/src/styles/renderer.css'
import '/src/renderer/src/app/app-layout.css'
import '/src/renderer/src/views/workspace-settings.css'
import {GeneralSettings} from '/src/renderer/src/components/settings/GeneralSettings.tsx'
import {ProviderModelPreviewDialog} from '/src/renderer/src/components/settings/ProviderModelDialogs.tsx'
import {getMediaCatalogCopy} from '/src/renderer/src/components/settings/mediaCatalogSettingsCopy.ts'
import {CreativeSettingsPanel} from '/src/renderer/src/features/creative/CreativeSettingsPanel.tsx'
import {ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx'
import {useDesktopCommands} from '/src/renderer/src/app/useDesktopCommands.ts'
import {auditBridge, auditButton as button, assertAudit as check, clickAudit as click, runRendererAudit, waitForAudit as wait, nextPaint as paint, escapeAudit, assertWithinViewport} from '/src/test-support/rendererAuditClient.ts'
document.documentElement.dataset.theme='light'
const host=document.body.appendChild(document.createElement('main')), root=createRoot(host)
let settings={appearanceTheme:'light'},group='shortcuts',closed=false
const visited=[], actions={openSettings:s=>visited.push(s),selectNavigationView:view=>visited.push(view)}
function Test(){
  useDesktopCommands({language:'zh',settings,tasks:[],imageTasks:[],settingsOpen:!closed},actions)
  if(closed)return h('input')
  return h(ModalSurface,{open:true,surfaceClassName:'settings-modal',backdropClassName:'settings-modal-backdrop',onClose:()=>{closed=true;render()}},
    h('div',{className:'settings-modal-header'},'设置'),
    h('div',{className:'settings-hub',style:{padding:'0 32px',overflow:'auto'}},
      h(GeneralSettings,{settings,group,language:'zh',onChange:patch=>{settings={...settings,...patch};render()}})))
}
const render=()=>root.render(h(Test))
const key=(key,init={},target=document.body)=>target.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key,ctrlKey:true,...init}))
runRendererAudit(async()=>{
  flushSync(render);await paint()
  check(host.querySelectorAll('.shortcut-row').length===10,'shortcut count')
  await Promise.all(document.getAnimations().map(a=>a.finished));await paint()
  await auditBridge().capture('shortcuts')
  const models=button('模型管理')
  await click(models);await escapeAudit()
  check(!closed&&models.getAttribute('aria-pressed')==='false','Escape should only cancel recording')
  await click(models);key('1',{},models);await paint()
  check(host.querySelector('[role=alert]')&&!settings.desktopPreferences,'duplicate rejected')
  key('m',{altKey:true,ctrlKey:false},models);await paint()
  check(settings.desktopPreferences.modelsKey==='Alt+M','recorded model shortcut')
  await click(button('解除绑定 · 模板库'))
  group='general';flushSync(render);await paint()
  const details=host.querySelector('.notification-preferences')
  check(!details.open && !details.querySelector('input').checkVisibility(),'collapsed by default')
  await click(details.querySelector('summary'))
  check(details.querySelectorAll('[role=switch]').length===4,'four switches')
  await click(details.querySelector('input'));await click(details.querySelector('summary'))
  check(!details.open && settings.desktopPreferences.notifyComplete,'collapse preserves switch')
  await click(button('恢复本组默认值'))
  check(settings.desktopPreferences.modelsKey==='Alt+M' && settings.desktopPreferences.templatesKey==='None','general reset preserves shortcuts')
  await auditBridge().capture('notifications')
  closed=true;flushSync(render);await paint()
  key('1',{isComposing:true});key('1',{repeat:true});key('1',{},host.querySelector('input'));key('4');key('M',{shiftKey:true})
  check(!visited.length,'typing, repeat, IME and unbound combinations ignored')
  for(const k of ['1','2','3',','])key(k)
  for(const k of ['T','J','P','K'])key(k,{shiftKey:true})
  key('m',{ctrlKey:false,altKey:true})
  check(visited.join(',')==='assistant,workspace,assets,general,toolbox,tasks,api,shortcuts,models','dispatch: '+visited)
  const items=Array.from({length:100},(_,i)=>({id:'item-'+i,upstreamModel:'model-'+i,displayName:'studio-model-'+String(i+1).padStart(3,'0')+' · Chat Completions',protocolLabel:'Chat Completions',mediaKind:'text',supportState:'supported',catalogSource:'remote',alreadyAdded:false}))
  const preview={previewProviderModels:async()=>({items,state:'succeeded',reasonCodes:[]}),cancelProviderModelPreview:async()=>{}}
  flushSync(()=>root.render(h(ProviderModelPreviewDialog,{copy:getMediaCatalogCopy('zh'),publicApi:preview,settings:{definitions:[],installations:[{id:'p',label:'本地测试'}]},installationId:'p',language:'zh',onClose(){}})))
  const list=await wait(()=>document.querySelector('.settings-preview-list'),'preview list')
  await paint();await Promise.all(document.getAnimations().map(a=>a.finished));await paint()
  const dialog=list.closest('[role=dialog]'),footer=dialog.querySelector('footer')
  await click(list.querySelector('strong'))
  check(list.querySelector('input').checked&&list.querySelector('label').textContent==='studio-model-001','single name and row click')
  for(const [width,height,zoom] of [[1280,820,1],[800,640,1],[1000,800,1.5]]){
    await auditBridge().viewport({width,height,zoom});await paint()
    const box=dialog.getBoundingClientRect()
    check(box.width>box.height && box.height<=700 && box.width<=1080,'landscape bounds')
    check(list.scrollHeight>list.clientHeight && dialog.scrollWidth<=dialog.clientWidth+1 && list.scrollWidth<=list.clientWidth+1,'list overflow')
    check(list.children[1].offsetLeft>list.children[0].offsetLeft === (width===1280),'responsive columns')
    const top=footer.getBoundingClientRect().top
    list.scrollTop=list.scrollHeight;await paint()
    check(Math.abs(top-footer.getBoundingClientRect().top)<1,'footer stays put')
    assertWithinViewport(footer,'preview footer')
    list.scrollTop=0;await paint();await auditBridge().capture('preview-'+width)
  }
  await auditBridge().viewport({width:1280,height:820,zoom:1})
  let selected='a'
  const api={creative:async r=>{
    if(r.type==='settings')return{result:{revision:0,settings:{modelId:'',inferenceConcurrency:2,generationBudget:20,renderConcurrency:1}}}
    if(r.type!=='readiness')throw Error('Unexpected call '+r.type)
    return{result:{runtime:{state:'ready',source:'bundled'},effectiveModel:{modelConfigId:selected,label:'Model '+selected,source:'settings'},model:{state:'untested'},models:['a','b'].map(id=>({modelConfigId:id,label:'Model '+id+' · Responses',providerLabel:'Fixture',state:'untested'})),canSubmit:true,blockers:[],queue:[],run:{state:'idle'}}}
  }}
  flushSync(()=>root.render(h(CreativeSettingsPanel,{api,language:'zh',section:'assistant',onError:m=>{throw Error(m)}})))
  const selector=()=>button('默认文本模型')
  await wait(()=>selector().textContent.trim()==='Model a','inherited model')
  check(button('保存').disabled&&!button('测试模型工具能力').disabled,'automatic needs no save or probe')
  selected='b';window.dispatchEvent(new Event('hoodmagic:provider-models-changed'))
  await wait(()=>selector().textContent.trim()==='Model b','updated provider model')
  await click(selector())
  check(!document.body.innerText.includes('未测试') && !document.body.innerText.includes('未验证') && !document.body.innerText.includes('Fixture'),'no model suffix')
  root.unmount()
  return {ok:true}
})`,
  })
  expect(result).toEqual({ok:true})
},90_000)
