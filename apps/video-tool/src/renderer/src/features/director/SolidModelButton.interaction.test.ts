import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
import { buildSolidModel } from '../../../../main/workbench/director/SolidModel'

it('adds only the current Solid preview, and preserves the mesh across undo and reload', async () => {
  const ring = await buildSolidModel({shape:'cylinder', dimensions:[1.6,.2,1.6], holeRadius:.6})
  const torus = await buildSolidModel({shape:'program', source:'ring = torus(1,0.2)', dimensions:[1,1,1]})
  const {result} = await runElectronRendererAudit<{name:string; mesh:string}>({
    label:'director-solid-dialog',
    width:960, height:720, graphics:'warp-offscreen',
    timeoutMs:75_000,
    module: `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { SolidModelButton } from '/src/renderer/src/features/director/SolidModelButton.tsx'
import { mountProject, useDirectorStore as store } from '/src/renderer/src/features/director/agentic/editor/store/directorStore.ts'
import { defaultDeskProject, readDeskProject } from '/src/shared/workbench/agenticProject.ts'
import '/src/renderer/src/features/director/director.css'
const root = createRoot(document.body.appendChild(document.createElement('main')))
const wait = async (test) => {
  for (let i=0; i<500; i++){
    if (test()) return
    await new Promise(resolve=>setTimeout(resolve,40))
  }
  throw Error('Dialog timeout: '+document.body.innerText)
}
const fixture = defaultDeskProject()
mountProject(fixture)
const pending=[]
const mesh=(source)=>({source, version:'test', sha256:'a'.repeat(64), triangles:[0,0,0,1,0,0,0,1,0]})
let exported
const api={
  buildSolidModel: request => new Promise((resolve,reject)=>pending.push({request,resolve,reject})),
  pickSolidAsset: async()=> 'a'.repeat(64) + '.obj',
  exportSolid: async req=>{exported=req;return true}
}
const button=label=>[...document.querySelectorAll('button')].find(node=>node.innerText.trim()===label)
function App(){
  const selected=store(s=>s.project.objects.find(obj=>obj.id===s.selectedObjectId))
  return h(SolidModelButton,{api,language:'zh',disabled:false,selected,onAdd:(model,target)=>store.getState().addSolidModel(model,target)})
}
root.render(h(App))
await wait(()=>button('建模'))
button('建模').click()
await wait(()=>pending.length===1)
const input = [...document.querySelectorAll('.solid-fields input[type=number]')].at(-1)
Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'0.0001')
input.dispatchEvent(new Event('input',{bubbles:true}))
await wait(()=>document.body.innerText.includes('0.001'))
button('圆环').click()
await wait(()=>pending.length===2)
pending[0].resolve(mesh('stale'))
await new Promise(resolve=>setTimeout(resolve,80))
if (!button('加入场景').disabled) throw Error('stale preview accepted')
if (pending[1].request.shape!=='cylinder' || pending[1].request.holeRadius!==0.6) throw Error('wrong ring request')
const ring = ${JSON.stringify(ring)}
pending[1].resolve(ring)
await wait(()=>document.querySelector('.solid-preview canvas')?.width>0 && !button('加入场景').disabled)
button('加入场景').click()
await wait(()=>!document.querySelector('.solid-dialog'))
const state=store.getState()
const serialized=JSON.stringify(state.project)
if (state.selectedObjectId!==state.project.objects.at(-1).id) throw Error('selection failed')
state.undo()
if (store.getState().project.objects.length!==fixture.objects.length) throw Error('undo did not remove model')
mountProject(readDeskProject(JSON.parse(serialized)))
const restored=store.getState().project.objects.at(-1)
if(JSON.stringify(restored.solid.triangles)!==JSON.stringify(ring.triangles)) throw Error('mesh changed on reload')
store.getState().selectObject(restored.id)
button('建模').click()
await wait(()=>button('编辑所选模型'))
button('编辑所选模型').click()
await wait(()=>document.querySelector('textarea')?.value===ring.source)
button('导入模型').click()
await wait(()=>document.querySelector('textarea').value.includes('load("'+ 'a'.repeat(64)+'.obj")'))
await wait(()=>pending.at(-1).request.source?.includes('.obj'))
pending.at(-1).reject(new Error('line 1: invalid input'))
await wait(()=>document.body.innerText.includes('line 1: invalid input'))
if (!button('更新所选模型').disabled) throw Error('invalid update allowed')
const template=document.querySelector('select[aria-label="替换为模板"]')
template.value='3'
template.dispatchEvent(new Event('change',{bubbles:true}))
const torus=${JSON.stringify(torus)}
await wait(()=>pending.at(-1).request.source===torus.source)
pending.at(-1).resolve(torus)
await wait(()=>document.querySelector('details pre')?.textContent===torus.diagnostics)
const format=document.querySelector('select[aria-label="导出格式"]')
format.value='stl'
format.dispatchEvent(new Event('change',{bubbles:true}))
button('导出模型').click()
await wait(()=>document.body.innerText.includes('已导出 STL'))
if(exported.source!==torus.source || exported.format!=='stl') throw Error('wrong export')
button('更新所选模型').click()
await wait(()=>!document.querySelector('.solid-dialog'))
const updated=readDeskProject(JSON.parse(JSON.stringify(store.getState().project)))
const last=updated.objects.at(-1)
if(updated.objects.length!==fixture.objects.length+1 || last.id!==restored.id || last.solid.source!==torus.source ||
   JSON.stringify(last.transform)!==JSON.stringify(restored.transform)) throw Error('identity change on edit')
store.getState().undo()
if(store.getState().project.objects.at(-1).solid.source!==ring.source) throw Error('edit undo failed')
window.__hoodmagicAudit.report({ok:true,result:{name:restored.name,mesh:restored.solid?.source}})
`,
  })
  expect(result).toEqual({name:'圆环',mesh:ring.source})
},90_000)
