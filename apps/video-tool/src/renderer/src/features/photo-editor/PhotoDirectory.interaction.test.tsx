import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('scopes images to the chosen board and restores the filtered card after editing', async () => {
  const {result} = await runElectronRendererAudit({
    label:'photo-directory', width:540, height:630,
    module:`
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import '/src/renderer/src/styles/renderer.css'
import '/src/renderer/src/app/app-layout.css'
import { PhotoDirectory } from '/src/renderer/src/features/photo-editor/PhotoDirectory.tsx'
import { auditButton as button, assertAudit as check, clickAudit as click, runRendererAudit, waitForAudit as wait, setAuditValue as value, auditBridge } from '/src/test-support/rendererAuditClient.ts'
const host=document.body.appendChild(document.createElement('main'))
host.style.height='100vh'
const root=createRoot(host), position={query:'',top:0}, opened=[]
const base={pluginId:'photocraft',revision:1,attachable:false,width:320,height:180,layerCount:2,updatedAt:'2026-01-01T00:00:00Z'}
const docs=[{...base,id:'a1',boardId:'a',title:'其他画板'},{...base,id:'b1',boardId:'b',title:'新建图片'},{...base,id:'b2',boardId:'b',title:'封面'}]
const catalog={available:['photocraft'],project:{id:'p',title:'项目'},activeBoardId:'a',boards:[{id:'a',title:'画板一',revision:3},{id:'b',title:'画板二',revision:7}],documents:docs}
const api={
  creative:async r=>{
    if(r.action==='list')return {result:catalog}
    if(r.action==='read')return {result:docs.find(doc=>doc.id===r.id)}
    if(r.action==='create'){
      check(r.boardId==='b' && r.expectedGraphRevision===7 && r.title==='新建图片 2','create on chosen board')
      return {result:{...base,id:'b3',boardId:r.boardId,title:r.title}}
    }
    throw Error('unexpected action')
  },
  photoEditor:{catalog:async({trashed})=>trashed?[]:docs}
}
const render=()=>flushSync(()=>root.render(h(PhotoDirectory,{api,language:'zh',position,boardId:'b',onOpen:id=>{opened.push(id);root.render(null)},onBack(){}})))
runRendererAudit(async()=>{
  render()
  await wait(()=>host.querySelectorAll('.photo-directory-open').length===2,'scoped catalog')
  check(!host.innerText.includes('其他画板') && !host.innerText.includes('Agent'),'scope and no Agent on directory')
  check(host.scrollWidth <= host.clientWidth,'narrow directory')
  await auditBridge().capture('photo-directory')
  await value(host.querySelector('input'),'封面')
  await click(button('封面'))
  await wait(()=>!host.firstChild,'open editor')
  render()
  await wait(()=>document.activeElement?.dataset.photo==='b2','restored focus')
  check(host.querySelector('input').value==='封面' && host.querySelectorAll('.photo-directory-open').length===1,'restored filter')
  await click(button('回收站'))
  await wait(()=>host.innerText.includes('回收站为空'),'trash')
  await click(button('全部'))
  await wait(()=>host.querySelector('.photo-directory-create:enabled'),'active')
  await click(host.querySelector('.photo-directory-create'))
  await wait(()=>!host.firstChild,'create in selected board')
  return opened
})`})
  expect(result).toEqual(['b2','b3'])
},60000)
