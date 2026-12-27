import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('mentions precise canvases and same-title works as native references without losing prompt text', async () => {
  const {result} = await runElectronRendererAudit({
    label:'creative-mentions',evidenceDirectory:'creative-assistant-ux-2026-11-09',graphics:'warp',width:1080,height:720,timeoutMs:40000,
    module:`
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import {CreativeComposer} from '/src/renderer/src/features/creative/CreativeComposer.tsx'
import {CreativeAddMenu} from '/src/renderer/src/features/creative/CreativeAddMenu.tsx'
import {assertAudit as check,waitForAudit as wait,nextPaint as paint,clickAudit as click,setAuditValue as value,escapeAudit as escape,runRendererAudit} from '/src/test-support/rendererAuditClient.ts'
import '/src/renderer/src/styles/renderer.css'
import '/src/renderer/src/features/creative/creative.css'
const host=document.body.appendChild(document.createElement('main'))
host.className='creative-workspace'
host.style.cssText='display:block;padding:300px 50px 0'
const root=createRoot(host)
const session={id:'chat',projectId:'project',value:{lifecycle:'active'}}
const readiness={models:[],canSubmit:true,blockers:[],run:{state:'idle'},queue:[]}
const refs=['board-A','board-B','photo-A','photo-B'].map((id,index)=>({kind:'object',id,revision:index<2?0:1,objectKind:index<2?'task':'photocraft',label:index<2?'画板'+id:'人物 · 画板B',...(index<2?{contentKind:'canvas'}:{})}))
let draft='请参考',context=[],sent=[]
const request=async req=>{check(req.type==='inputReferences'&&req.projectId===session.projectId,'scope');return {result:refs}}
const render=()=>flushSync(()=>root.render(h(CreativeComposer,{session,readiness,language:'zh',draft,context,onDraft:text=>{draft=text;render()},onSend:async()=>{sent=context.map(ref=>ref.id)},onComposition(){},onModel(){},onControl(){},onRemoveContext(){},
 addSlot:onFile=>h(CreativeAddMenu,{projectId:session.projectId,sessionId:session.id,request,onFile,language:'zh',selected:context,onChoose:ref=>{context=[...context,ref];render()}})})))
const find=selector=>document.querySelector(selector)
const row=id=>wait(()=>find('[data-reference-id="'+id+'"]'),id)
runRendererAudit(async()=>{
 render();await paint()
 const input=find('textarea'),trigger=find('[aria-label="引用画布或作品"]')
 await value(input,'email');await value(input,'email@')
 check(draft==='email@'&&!find('[data-add-category]'),'email preserved')
 await value(input,'请参考');await value(input,'请参考@')
 await row('board-B')
 check(input.value===draft&&draft==='请参考','mention trigger removed')
 await value(find('[type=search]'),'画布')
 check(!find('[data-reference-id="photo-A"]'),'search by tool')
 await click(await row('board-B'))
 check(document.activeElement===input,'restore prompt')
 await click(trigger);await click(await row('photo-B'))
 await value(input,draft+'＠')
 check((await row('photo-B')).disabled,'duplicate disabled')
 await click(await row('photo-A'))
 check(host.textContent.includes('#photo-A')&&host.textContent.includes('#photo-B'),'distinct works')
 await click(trigger);await row('board-A');await escape()
 check(document.activeElement===input,'escape focus')
 await click(find('button[type=submit]'));root.unmount();return {sent,draft}
})`,
  })
  expect(result).toMatchObject({sent:['board-B','photo-B','photo-A'],draft:'请参考'})
},50000)
