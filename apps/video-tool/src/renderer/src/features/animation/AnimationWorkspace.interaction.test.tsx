import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('opens a blank animation, returns to source and requires explicit render confirmation', async () => {
  const {result} = await runElectronRendererAudit({
    label: 'animation-editor-output', width: 800, height: 640,
    module: `
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import '/src/renderer/src/styles/renderer.css'
import {AnimationWorkspace} from '/src/renderer/src/features/animation/AnimationWorkspace.tsx'
import {createAnimationContent} from '/src/shared/animation/model.ts'
import {auditBridge, auditButton as button, clickAudit as click, assertAudit as check, escapeAudit as escape, runRendererAudit, waitForAudit as wait} from '/src/test-support/rendererAuditClient.ts'
const host = document.body.appendChild(document.createElement('main'))
host.style.height='100vh'
const doc={id:'clip',revision:1,content:createAnimationContent('Blank','blank',k=>k)}
let returned=0
const frames=[], renders=[], copies=[]
const snapshot={animationId:'clip',revision:0,createdAt:'2026-01-02T00:00:00Z',content:{...doc.content,title:'Earlier'}}
const api={get:async()=>doc,renders:async()=>[],versions:async()=>[snapshot],create:async r=>{copies.push(r.template);return {id:'copy',revision:1}},save:async r=>{copies.push([r.animationId,r.content.title]);return {id:r.animationId,content:r.content}},compile:async()=>({ok:true,diagnostics:[]}),
 preview:async r=>{frames.push(r.frame);return {animationId:doc.id,revision:1,frame:r.frame,dataUrl:document.createElement('canvas').toDataURL()}},
 render:async r=>{renders.push([r.animationId,r.expectedRevision,r.format,r.frame])}}
createRoot(host).render(h(AnimationWorkspace,{api,language:'en',initialAnimationId:doc.id,onReturn:()=>returned++}))
runRendererAudit(async()=>{
 await wait(()=>host.querySelector('.animation-stage img'),'first frame')
 check(!doc.content.layers.length,'new blank animation')
 await click(button('Versions'));await wait(()=>document.querySelector('.animation-history'),'versions')
 await wait(()=>document.querySelector('.animation-history [aria-pressed]'),'version list')
 await click(document.querySelector('.animation-history [aria-pressed]'))
 await click(button('Save as copy'))
 await wait(()=>document.querySelector('.animation-history [role=status]'),'copy saved')
 check(doc.content.title==='Blank'&&copies.length===2&&copies[0]==='blank'&&copies[1].join()==='copy,Earlier copy','history saved to separate object')
 await escape();await wait(()=>!document.querySelector('.animation-history'),'close versions')
 await click(button('Render video'))
 check(!renders.length,'opening export must not render')
 await auditBridge().capture('confirm-render')
 await escape()
 await click(button('PNG'));await click(button('Start render'))
 await wait(()=>renders.length===1,'single render')
 await click(button('Back to source'));await wait(()=>returned===1,'source return')
 return {frames, renders, returned}
})`,
  })
  expect(result).toEqual({frames:[0],renders:[['clip',1,'png',0]],returned:1})
}, 60000)

it('waits for cancellation, restores a source revision, and exports the requested preview frame', async () => {
  const {result} = await runElectronRendererAudit({
    label: 'animation-restore-cancel', width: 1024, height: 720,
    module: `
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import '/src/renderer/src/styles/renderer.css'
import {AnimationWorkspace} from '/src/renderer/src/features/animation/AnimationWorkspace.tsx'
import {createAnimationContent} from '/src/shared/animation/model.ts'
import {auditBridge, auditButton as button, clickAudit as click, assertAudit as check, runRendererAudit, waitForAudit as wait, setAuditValue as setValue} from '/src/test-support/rendererAuditClient.ts'
const host=document.body.appendChild(document.createElement('main'))
host.style.height='100vh'
let doc={id:'clip',revision:4,content:createAnimationContent('Today','blank',k=>k)}
const version={animationId:'clip',revision:2,createdAt:'2026-01-02T00:00:00Z',content:{...doc.content,title:'Earlier'}}
const job={id:'output',animationId:'clip',createdAt:version.createdAt,state:'succeeded',format:'mp4',sourceRevision:2,completedFrames:90,totalFrames:90}
let task={...job,id:'job',state:'rendering',completedFrames:7}
const log=[]
const api={get:async()=>doc,renders:async()=>[job,task],versions:async()=>[version],
 cancel:async id=>{log.push(['cancel',id]);return {...task,error:'animation_cancel_requested'}},
 restore:async r=>{log.push(['restore',r.animationId,r.expectedRevision,r.sourceRevision]);return doc={...doc,revision:5,content:version.content}},
 compile:async()=>({ok:true,diagnostics:[]}),
 preview:async r=>{log.push(['preview',r.expectedRevision,r.frame]);return {animationId:doc.id,revision:doc.revision,frame:r.frame,dataUrl:document.createElement('canvas').toDataURL()}},
 render:async r=>{log.push([r.format,r.expectedRevision,r.frame])}}
createRoot(host).render(h(AnimationWorkspace,{api,language:'en',initialAnimationId:doc.id}))
runRendererAudit(async()=>{
 await wait(()=>host.querySelector('.animation-stage img'),'first frame')
 await click(button('Cancel render'))
 const pending=button('Cancellation requested')
 check(pending.disabled && host.querySelector('[data-render-state=rendering]'),'cancel pending')
 pending.click()
 await auditBridge().capture('cancel-pending')
 task={...task,state:'cancelled'}
 await wait(()=>host.querySelector('[data-render-state=cancelled]'),'terminal render state')
 await click(button('View source version'))
 await wait(()=>document.querySelector('.animation-history [aria-pressed]'),'version list')
 await click(document.querySelector('.animation-history [aria-pressed]'))
 await auditBridge().capture('restore-source')
 await click(button('Restore as new revision'))
 await wait(()=>!document.querySelector('.animation-history') && host.querySelector('.animation-stage img'),'restored preview')
 check(host.querySelector('.animation-title').value==='Earlier','restored document title')
 await setValue(host.querySelector('.animation-timeline input'),'17')
 await wait(()=>host.querySelector('.animation-preview-facts').textContent.includes('17'),'frame 17')
 await click(button('PNG'));await click(button('Start render'))
 await wait(()=>log.some(row=>row[0]==='png'),'frame requested')
 return log
})`,
  })
  expect(result).toEqual([
    ['preview',4,0], ['cancel','job'], ['restore','clip',4,2],
    ['preview',5,0], ['preview',5,17], ['png',5,17],
  ])
}, 60000)
