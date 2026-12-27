import { expect, it } from 'vitest'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { create } from '../../../../../../../../packages/canvas-plugin-sdk/cli.mjs'
import { pack, registry } from '../../../../../../../../packages/canvas-plugin-sdk/registry.mjs'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'
it('C06-C07 creates a third-party note, edits, publishes and restores its inspector after disable', async () => {
  const root = fileURLToPath(new URL('../../../../../../../../output/', import.meta.url))
  mkdirSync(root, { recursive: true })
  const home = mkdtempSync(join(root, 'plugin-ui-'))
  registry(home, 'install', pack(create('third.note', join(home, 'note'))))
  const catalog = registry(home)
  const { result } = await runElectronRendererAudit({
    label: 'canvas-plugin',
    width: 800,
    height: 640,
    module: `
 import {createElement as h,useState} from 'react'
 import {createRoot} from 'react-dom/client'
 import {ReactFlowProvider} from '@xyflow/react'
 import {createPrimaryWorkflow} from '@hoodmagic/video-core'
 import '/src/renderer/src/styles/renderer.css'
 import {CanvasPluginSurface,CanvasPluginPicker,PluginCard} from '/src/renderer/src/features/canvas/plugins/CanvasPluginSurface.tsx'
 import {auditBridge,assertAudit as check,clickAudit as click,runRendererAudit,waitForAudit as wait} from '/src/test-support/rendererAuditClient.ts'
 const host=document.body.appendChild(document.createElement('main'))
 host.className='canvas-workbench'
 host.style.cssText='display:block;padding:30px;height:100vh'
 let catalog=${JSON.stringify(catalog)},doc=createPrimaryWorkflow('demo'),original=catalog
 const api={listCanvasPlugins:async()=>catalog,publishCanvasPluginText:async()=>({contentId:'a'.repeat(64)+'.txt',sha256:'a'.repeat(64),version:1})}
 let acknowledge
 function App(){
  const [node,setNode]=useState(null)
  acknowledge=()=>{
    const saved={...doc.nodes.at(-1),id:'node-1'}
    doc={...doc,nodes:[saved]}
    setNode(saved)
  }
  return h(ReactFlowProvider,null,h(CanvasPluginSurface,{api,language:'zh',disabled:false,read:()=>doc,flush:async()=>doc,commit:next=>{doc=next;setNode(doc.nodes.at(-1));return true},error:msg=>{throw Error(msg)},notify:()=>{}},h(CanvasPluginPicker),node&&h(PluginCard,{...node,selected:true,language:'zh'})))
 }
 createRoot(host).render(h(App))
 runRendererAudit(async()=>{
  await wait(()=>host.querySelector('select'),'picker')
  const picker=host.querySelector('select')
  picker.value='third.note/note'
  picker.dispatchEvent(new Event('change',{bubbles:true}))
  await wait(()=>host.textContent.includes('正在创建节点'),'waiting for permanent id')
  check(!host.querySelector('textarea'),'draft must not accept input before remount')
  acknowledge()
  await wait(()=>host.querySelector('textarea'),'inspector')
  const input=host.querySelector('textarea')
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Hello')
  input.dispatchEvent(new Event('input',{bubbles:true}))
  await wait(()=>doc.nodes.at(-1).data.text==='Hello','edit')
  await click(host.querySelector('button[aria-label="存入素材库"]'))
  await wait(()=>doc.nodes.at(-1).data.plugin.assets.length===1,'linked')
  check(input.getBoundingClientRect().bottom<=host.querySelector('button').getBoundingClientRect().top,'toolbar is separate from editor')
  await auditBridge().capture('installed')
  catalog={plugins:[],statuses:[{id:'third.note',status:'disabled'}]}
  window.dispatchEvent(new Event('focus'))
  await wait(()=>host.textContent.includes('原始数据已保留'),'fallback')
  await auditBridge().capture('disabled')
  catalog=original
  window.dispatchEvent(new Event('focus'))
  await wait(()=>host.querySelector('textarea')?.value==='Hello','restored')
  return doc.nodes.at(-1).data.plugin.assets.length
 })`,
  })
  expect(result).toBe(1)
}, 60000)
