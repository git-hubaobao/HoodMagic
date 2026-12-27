import { it, expect } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

it('routes the empty canvas controls independently and returns focus after browsing templates', async () => {
  const { result } = await runElectronRendererAudit({label:'canvas-start-actions',width:800,height:640,module:`
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import '/src/renderer/src/styles/renderer.css'
import {CanvasStartActions} from '/src/renderer/src/features/canvas/components/CanvasStartActions.tsx'
import {auditBridge, auditButton as button, assertAudit as check, clickAudit as click, runRendererAudit, waitForAudit as wait, escapeAudit} from '/src/test-support/rendererAuditClient.ts'
const host=document.body.appendChild(document.createElement('main'))
host.style.cssText='height:100vh;position:relative'
const events=[]
const api={onWorkbenchTemplatesChanged:()=>()=>{},queryWorkbenchTemplates:async()=>({items:[],folders:[],total:0}),listWorkbenchTemplateOperations:async()=>[]}
createRoot(host).render(h(CanvasStartActions,{api,language:'zh',disabled:false,onAdd:el=>events.push(el.textContent),onImport:()=>events.push('library'),onOpenCanvas:async id=>events.push(id)}))
runRendererAudit(async()=>{
 await wait(()=>host.querySelector('.canvas-start-actions'),'empty canvas')
 await auditBridge().capture('empty-canvas')
 await click(button('添加节点'));await click(button('从素材库导入'))
 const trigger=button('使用模板')
 await click(trigger)
 await wait(()=>document.querySelector('.canvas-start-templates'),'template modal')
 check(events.length===2,'browsing did not create a new canvas')
 await escapeAudit()
 await wait(()=>!document.querySelector('.canvas-start-templates')&&document.activeElement===trigger,'back to exact trigger')
 return events
})`})
  expect(result).toEqual(['添加节点','library'])
},60000)
