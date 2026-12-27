import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('links the canvas, layer properties, preview controls and timeline without an Agent', async () => {
  const {result} = await runElectronRendererAudit({
    label: 'animation-workbench', width: 1643, height: 1099, timeoutMs: 45000,
    module: `
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import '/src/renderer/src/styles/renderer.css'
import {AnimationWorkspace} from '/src/renderer/src/features/animation/AnimationWorkspace.tsx'
import {createAnimationContent,parseAnimationContent,interpolateAnimation} from '/src/shared/animation/model.ts'
import {auditBridge,assertAudit as check,assertWithinViewport as visible,clickAudit as click,auditButton as button,runRendererAudit,nextPaint as paint,waitForAudit as wait,setAuditValue as setValue} from '/src/test-support/rendererAuditClient.ts'
const host = document.body.appendChild(document.createElement('main'))
host.style.cssText='height:calc(100vh - 28px);width:calc(100vw - 56px);margin:28px 0 0 56px'
document.documentElement.dataset.theme='light'
let doc = {id:'workbench',revision:1,content:createAnimationContent('动画联动测试','blank',k=>k)}
const api = {
  get:async()=>doc, renders:async()=>[], compile:async()=>({ok:true,diagnostics:[]}),
  save:async r=>{
    check(r.animationId===doc.id && r.expectedRevision===doc.revision,'wrong save target')
    return doc = {...doc,revision:doc.revision+1,content:parseAnimationContent(r.content)}
  },
  preview:async ({animationId,expectedRevision,frame})=>{
    const {width,height,background,layers} = doc.content
    const image=document.createElement('canvas')
    image.width=width
    image.height=height
    const ctx=image.getContext('2d')
    ctx.fillStyle=background
    ctx.fillRect(0,0,width,height)
    for(const layer of layers) {
      if(!layer.visible || frame<layer.startFrame || frame>=layer.endFrame)continue
      const x=interpolateAnimation(layer.keyframes.x,frame,layer.transform.x), y=layer.transform.y
      ctx.fillStyle=layer.color
      if(layer.kind==='shape')ctx.fillRect(x-layer.width/2,y-layer.height/2,layer.width,layer.height)
      if(layer.kind==='text'){
        ctx.textAlign='center'
        ctx.textBaseline='middle'
        ctx.font=layer.fontSize+'px Microsoft YaHei'
        ctx.fillText(layer.text,x,y,layer.width)
      }
    }
    return {animationId,revision:expectedRevision,frame,dataUrl:image.toDataURL()}
  }
}
const get=selector=>host.querySelector(selector)
const ruler=()=>get('.atl-ruler input')
const position=()=>get('.ani-transform input')
const clickName=label=>click(button(label,host))
createRoot(host).render(h(AnimationWorkspace,{api,language:'zh',initialAnimationId:doc.id}))
runRendererAudit(async()=>{
  await wait(()=>get('.animation-stage img'),'blank preview')
  await document.fonts.ready
  await paint()
  await auditBridge().capture('blank-wide')
  visible(get('.animation-inspector'),'desktop inspector')
  await clickName('形状 +')
  await clickName('文字 +')
  await setValue(get('.animation-inspector textarea'),'HoodMagic')
  await clickName('添加关键帧 · 位置 X')
  await setValue(ruler(),'30')
  await wait(()=>ruler().value==='30' && doc.content.layers.length===2,'timeline seek saved layers')
  position().focus()
  await setValue(position(),'840')
  position().dispatchEvent(new FocusEvent('focusout',{bubbles:true}))
  await paint()
  check(position().value==='840','edit animated X')
  await clickName('撤销')
  check(position().value==='640','undo animated X')
  await clickName('重做')
  check(position().value==='840','redo animated X')
  await setValue(ruler(),'15')
  await wait(()=>position().value==='740' && doc.content.layers[1].keyframes.x.length===2,'interpolated value')
  check(get('.animation-bounds[data-active=true]').dataset.layer===doc.content.layers[1].id,'text selection')
  check(host.querySelectorAll('.atl-clip').length===2,'two tracks')
  const expand=get('.atl-label button[aria-expanded]')
  if(expand.getAttribute('aria-expanded')==='false')await click(expand)
  check(host.querySelectorAll('.atl-key').length===2,'two X keys')
  await clickName('下一帧')
  check(ruler().value==='16','transport seek')
  await clickName('播放')
  await wait(()=>Number(ruler().value)>16 && get('.animation-transport-play[aria-label="暂停"]'),'advancing playback')
  await clickName('暂停')
  await setValue(ruler(),'15')
  await wait(()=>get('.animation-stage img').complete && position().value==='740','paused preview')
  for (const [width,height,theme] of [[1643,1099,'light'],[1280,820,'dark'],[800,640,'light']]) {
    document.documentElement.dataset.theme=theme
    await auditBridge().viewport({width,height,zoom:1})
    await paint()
    await paint()
    await auditBridge().capture('workbench-'+width)
    visible(get('.animation-stage'),'stage '+width)
    visible(get('.animation-transport-play'),'play '+width)
    visible(get('.animation-timeline'),'timeline '+width)
    check(get('.animation-timeline').getBoundingClientRect().top>=get('.animation-transport-play').getBoundingClientRect().bottom,'overlapping timeline')
  }
  await auditBridge().viewport({width:1280,height:820,zoom:1})
  await paint()
  const drag=async(selector,dx,dy)=>{
    const box=get(selector).getBoundingClientRect()
    const x=Math.round(box.left+box.width/2),y=Math.round(box.top+box.height/2)
    await auditBridge().input({type:'mouseDown',button:'left',clickCount:1,x,y})
    await auditBridge().input({type:'mouseMove',x:x+dx,y:y+dy,modifiers:['leftButtonDown']})
    await paint()
    await auditBridge().input({type:'mouseUp',button:'left',clickCount:1,x:x+dx,y:y+dy})
    await paint()
  }
  const bounds='.animation-bounds[data-active=true]'
  await drag(bounds,32,0)
  check(Number(position().value)>740,'canvas drag updates interpolated position')
  await clickName('撤销')
  check(position().value==='740','single undo restores drag')
  const oldWidth=get(bounds).getBoundingClientRect().width
  await drag(bounds+' .se',-30,-5)
  check(get(bounds).getBoundingClientRect().width<oldWidth,'scale handle')
  await clickName('撤销')
  await drag(bounds+' .rotate',20,0)
  check(get(bounds).getBoundingClientRect().height>50,'rotation handle')
  await clickName('撤销')
  const height=get('.animation-timeline').clientHeight
  await drag('.animation-split',0,-35)
  check(get('.animation-timeline').clientHeight>height,'resize timeline')
  await clickName('高级设置')
  visible(get('.animation-code-editor textarea'),'source')
  await clickName('高级设置')
  await clickName('循环播放')
  await setValue(ruler(),'86')
  await clickName('播放')
  await wait(()=>Number(ruler().value)<30 && get('.animation-transport-play[aria-label="暂停"]'),'playback loop')
  await clickName('暂停')
  return doc.content.layers[1].keyframes.x.map(({frame,value})=>[frame,value])
})`,
  })
  expect(result).toEqual([[0,640],[30,840]])
}, 60000)
