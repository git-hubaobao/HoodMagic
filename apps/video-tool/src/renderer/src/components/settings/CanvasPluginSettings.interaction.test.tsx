import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css'
import '/src/renderer/src/views/workspace-settings.css'
import '/src/renderer/src/features/creative/creative.css'
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import {CanvasPluginSettings} from '/src/renderer/src/components/settings/CanvasPluginSettings.tsx'
import {auditBridge,assertAudit as check,clickAudit as click,nextPaint as paint,waitForAudit as wait,runRendererAudit,auditButton as button,escapeAudit,assertWithinViewport} from '/src/test-support/rendererAuditClient.ts'
const host=document.body.appendChild(document.createElement('div'))
host.className='settings-modal'
host.style.cssText='width:100%;height:100dvh;overflow:auto;padding:16px;display:block'
const root=createRoot(host)
const pkg={id:'studio.note',name:'镜头便签',description:'为镜头添加说明。',permissions:['node.edit','asset.text.create'],nodes:['便签'],version:'1.0.0'}
let statuses=[],preview,changes=0,reads=0,invalid=false
const writes=[]
window.addEventListener('hoodmagic:canvas-plugins-changed',()=>changes++)
const api={
 listCanvasPlugins:async()=>{reads++;return {statuses,plugins:[]}},
 inspectCanvasPlugin:async()=>{if(invalid) throw Error('canvas_plugin_invalid');return preview},
 manageCanvasPlugin:async req=>{
   writes.push(req)
   if(req.action==='install') statuses=[{...pkg,status:'enabled'}]
   if(req.action==='update') statuses=[{...pkg,status:'enabled',version:'2.0.0',canRollback:true}]
   if(req.action==='rollback') statuses=[{...pkg,status:'enabled'}]
   if(req.action==='disable'||req.action==='enable') statuses=[{...pkg,status:req.action+'d'}]
   if(req.action==='uninstall') statuses=[]
 },
}
const render=(language,width)=>root.render(h('div',{className:'settings-hub'},h('div',{className:'creative-settings',style:{width}},h(CanvasPluginSettings,{api,language}))))
const find=s=>document.querySelector(s)
const hit=async text=>click(button(text))
runRendererAudit(async()=>{
 document.documentElement.dataset.theme='dark'
 render('zh',720)
 await wait(()=>find('.canvas-plugin-heading button:enabled'),'initial read')
 check(document.querySelectorAll('[data-built-in]').length===5 && find('[data-built-in=photocraft]').textContent.includes('图片编辑') && find('[data-built-in=director]').textContent.includes('3D 导演台'),'native tools missing')
 await hit('从本地导入')
 check(!find('.canvas-plugin-confirm') && !writes.length,'cancelled picker mutated registry')
 invalid=true;await hit('从本地导入');check(find('[role=alert]')?.textContent.includes('检查文件'),'invalid package explanation')
 invalid=false;preview={...pkg,action:'install',token:'one'};await hit('从本地导入')
 check(find('.canvas-plugin-confirm')?.textContent.includes('创建文本素材')&&!writes.length,'missing review before install')
 await auditBridge().capture('preview');await escapeAudit();check(!find('.canvas-plugin-confirm')&&!writes.length,'escape should dismiss preview')
 await hit('从本地导入');await hit('安装并启用')
 await wait(()=>find('[role=switch][aria-checked=true]'),'installed and enabled')
 check(writes[0].token==='one'&&Object.keys(writes[0]).length===2,'installation only accepts preview token')
 await auditBridge().capture('installed')
 await hit('已启用');check(find('[role=switch]').getAttribute('aria-checked')==='false','not disabled');await hit('已停用')
 preview={...pkg,id:'another.note',token:'other',action:'update'};await hit('更新');check(!find('.canvas-plugin-confirm')&&!!find('[role=alert]'),'wrong update package accepted')
 preview={...pkg,version:'2.0.0',token:'two',action:'update'};await hit('更新');await hit('确认更新')
 check(writes.at(-1).token==='two'&&host.innerText.includes('2.0.0'),'wrong update token')
 await hit('回退');await hit('确认回退');check(host.innerText.includes('1.0.0'),'rollback not visible')
 document.documentElement.dataset.theme='light';render('en',350);await paint()
 const section=find('.canvas-plugin-settings');check(section.scrollWidth<=section.clientWidth+1,'narrow layout overflow')
 await hit('Uninstall');await hit('Cancel');check(statuses.length===1,'cancel uninstalled package')
 await hit('Uninstall');assertWithinViewport(button('Confirm uninstall'),'uninstall');await hit('Confirm uninstall')
 check(statuses.length===0&&!find('[role=switch]'),'uninstall did not refresh')
 check(changes===writes.length,'missing canvas refresh event')
 await hit('Refresh plugins');check(reads===writes.length+2,'catalog read count')
 return writes.map(w=>w.action)
})`

it('previews local plugins, manages versions and reloads the board without exposing plugin files', async () => {
  const audit = await runElectronRendererAudit({ label: 'canvas-plugin-settings', module, width: 840, height: 760 })
  expect(audit.result).toEqual(['install', 'disable', 'enable', 'update', 'rollback', 'uninstall'])
}, 60000)
