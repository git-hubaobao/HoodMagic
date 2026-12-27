import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css'
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import {ProviderInstallationEditor} from '/src/renderer/src/components/settings/ProviderInstallationEditor.tsx'
import {getMediaCatalogCopy} from '/src/renderer/src/components/settings/mediaCatalogSettingsCopy.ts'
import {auditBridge,assertAudit as check,clickAudit as click,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts'
const host=document.body.appendChild(document.createElement('div'))
host.className='settings-modal'
host.style.cssText='width:100%;height:100dvh;overflow:auto;padding:16px;display:block'
const root=createRoot(host)
const label='Fixture Provider International'
const provider={id:'service',providerDefinitionId:'fixture',connectionKind:'official',vendorGroupId:'fixture',providerLabel:label,label,enabled:true,credentialState:'configured',fieldStatuses:[],mediaKinds:['text']}
let requests=0,defaults=0
const settings={
  definitions:[{id:'fixture',label,vendorGroupId:'fixture',officialSetup:true,fields:[]}],
  installations:[provider],models:[{id:'only',installationId:'service',label:'Demo',lifecycle:'managed',enabled:true,availability:'available',runtimeReadiness:'ready',upstreamModel:'demo',mediaKind:'text'}],
  busy:false,removingModelIds:new Set(),clearOperationError(){},run:async operation=>operation(),
}
const api={getProviderInstallationEditorData:async()=>({editableValues:{}}),
  testProviderInstallation:async ({installationId})=>{check(installationId==='service','wrong connection');requests++;return{state:'succeeded'}}}
const find=s=>document.querySelector(s)
const visible=s=>find(s)?.getClientRects().length
const esc=async()=>{for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Escape'});await paint()}
runRendererAudit(async()=>{
 for(const language of ['zh','en']){
   const copy=getMediaCatalogCopy(language)
   document.documentElement.dataset.theme=language==='zh'?'dark':'light'
   root.render(h('section',{className:'media-catalog-settings',style:{width:'min(100%,480px)'}},
     h(ProviderInstallationEditor,{key:language,copy,language,settings,publicApi:api,onChooseDefaults:()=>defaults++})))
   await wait(()=>visible('.settings-provider-sidebar')&&find('.settings-provider-sidebar input').placeholder===copy.searchProviders,'providers')
   check(!visible('.settings-provider-detail'),'narrow navigation must have one pane')
   await click(find('.settings-provider-group>button'))
   await wait(()=>visible('.provider-back'),'narrow provider detail')
   check(!visible('.settings-provider-sidebar'),'list still visible')
   check(host.scrollWidth<=host.clientWidth+1,'connection overflow')
   await document.fonts.ready
   await Promise.all(host.getAnimations({subtree:true}).filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{})))
   await paint()
   const button=find('.provider-back'),rect=button.getBoundingClientRect()
   check(button.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)),'back button obscured')
   await auditBridge().capture('guide-'+language)
   await click(find('.provider-readiness button'))
   const test=async()=>{
     await click(find('.settings-provider-menu-trigger button'))
     await wait(()=>visible('[role=menuitem]'),'actions')
     await click([...document.querySelectorAll('[role=menuitem]')].find(b=>b.textContent===copy.testConnection))
     await wait(()=>visible('[role=dialog]'),'cost notice')
     check(/费用|charges/.test(find('[role=dialog]').textContent),'missing charge disclosure')
   }
   const before=requests
   await test();await esc()
   check(requests===before,'cancel sent a request')
   await test();await click(find('[role=dialog] .primary-button'))
   await wait(()=>requests===before+1&&host.textContent.includes(copy.testSucceeded),'confirmed test')
   await click(find('.provider-back'))
   await wait(()=>visible('.settings-provider-sidebar'),'back to providers')
 }
 return {requests,defaults}
})`

it('keeps the narrow connection guide navigable and requires explicit consent for test requests', async () => {
  const audit = await runElectronRendererAudit({ label: 'connection-guide', module, width: 800, height: 640 })
  expect(audit.result).toEqual({ requests: 2, defaults: 2 })
}, 60000)
