import { expect, it } from 'vitest'
import { createAnimationContent, parseAnimationContent } from '../../../../shared/animation/model'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
import { editTimeline } from './animationTimelineEdit'

it('keeps exclusive layer ends, ordered keys and audio trim offsets valid', () => {
  const content = parseAnimationContent({ ...createAnimationContent('Scene', 'title', label => label),
    assets: [{ id: 'sound', contentId: 'a', sha256: 'a'.repeat(64), name: 'A', mimeType: 'audio/wav' }],
    audio: [{ id: 'a', assetId: 'sound', startFrame: 10, durationFrames: 60, trimStartSeconds: 0.1, volume: 0.5 }],
  })
  const clipped = editTimeline(content, { kind: 'layer', id: 'text', action: 'end' }, -60)
  const moved = editTimeline(clipped, { kind: 'layer', id: 'text', action: 'move' }, 300)
  expect(moved.layers[1]).toMatchObject({ startFrame: 60, endFrame: 120 })
  expect(moved.layers[1]!.keyframes.y!.map(k => k.frame)).toEqual([60, 90])
  const changed = editTimeline(moved, { kind: 'key', id: 'text', property: 'y', index: 1 }, -100)
  expect(changed.layers[1]!.keyframes.y![1]!.frame).toBe(61)
  const single = editTimeline(changed, { kind: 'layer', id: 'text', action: 'start' }, 999)
  expect(single.layers[1]).toMatchObject({ startFrame: 119, endFrame: 120 })
  expect(single.layers[1]!.keyframes.y!).toHaveLength(2)
  const audio = editTimeline(single, { kind: 'audio', id: 'a', action: 'start' }, -30)
  expect(audio.audio[0]).toMatchObject({ startFrame: 7, durationFrames: 63, trimStartSeconds: 0 })
  const shortened = editTimeline(audio, { kind: 'audio', id: 'a', action: 'end' }, -50)
  const shifted = editTimeline(shortened, { kind: 'audio', id: 'a', action: 'move' }, 200)
  expect(shifted.audio[0]).toMatchObject({ startFrame: 107, durationFrames: 13, trimStartSeconds: 0 })
  expect(parseAnimationContent(shifted)).toEqual(shifted)
})

it('scrubs, drags trims, clips and keys, cancels, mutes, zooms and handles one-frame projects', async () => {
  const { result } = await runElectronRendererAudit({ label: 'animation-multitrack', width: 980, height: 640, module: `
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import '/src/renderer/src/styles/renderer.css'
import '/src/renderer/src/features/animation/animation.css'
import {AnimationTimeline} from '/src/renderer/src/features/animation/AnimationTimeline.tsx'
import {createAnimationContent} from '/src/shared/animation/model.ts'
import {auditBridge, auditButton as button, clickAudit as click, assertAudit as check, escapeAudit, runRendererAudit, nextPaint as paint, waitForAudit as wait} from '/src/test-support/rendererAuditClient.ts'
const host = document.body.appendChild(document.createElement('main'))
host.className='animation-editor'
host.style.cssText='width:100vw;height:330px;display:block'
const root=createRoot(host), base=createAnimationContent('Demo','title',label=>label)
const buffer=new AudioBuffer({sampleRate:8000,length:16000,numberOfChannels:1})
buffer.getChannelData(0).fill(0.6)
let content={...base,layers:[base.layers[1]],assets:[{id:'sound',name:'Voice'}],audio:[{id:'music',assetId:'sound',startFrame:0,durationFrames:60,trimStartSeconds:0,volume:0.4}]}
let frame=0,selected,edits=0
function render(){root.render(h(AnimationTimeline,{content,frame,language:'en',selected,getAudioBuffer:()=>buffer,
 onSelect:id=>{selected=id;render()},onEdit:fn=>{edits++;content=fn(content);render()},onSeek:f=>{frame=f;render()}}))}
const find=selector=>host.querySelector(selector)
const bridge=auditBridge()
async function drag(selector,frames,cancel=false){
 const box=find(selector).getBoundingClientRect(), x=Math.round(box.left+box.width/2), y=Math.round(box.top+box.height/2)
 const to=x+Math.round(frames*find('.atl-ruler').getBoundingClientRect().width/content.frameCount)
 await bridge.input({type:'mouseDown',button:'left',clickCount:1,x,y})
 await bridge.input({type:'mouseMove',x:to,y,modifiers:['leftButtonDown']})
 await paint()
 if(cancel)await escapeAudit()
 await bridge.input({type:'mouseUp',button:'left',clickCount:1,x:to,y})
 await paint()
}
render()
runRendererAudit(async()=>{
 await wait(()=>find('.atl-wave polygon'),'waveform')
 await drag('.atl-ruler input',10)
 check(frame===70,'scrub '+frame)
 await drag('.atl-trim.end',-40)
 check(edits===1 && content.layers[0].endFrame===80,'end trim '+JSON.stringify(content.layers))
 await drag('.atl-move',10,true)
 check(edits===1,'cancel gesture')
 await drag('.atl-move',10)
 check(edits===2 && selected==='text' && content.layers[0].startFrame===10,'move')
 await click(button('Keyframes Title'))
 await drag('.atl-key',5)
 check(edits===3 && frame===15,'key '+frame)
 await click(button('Next keyframe'))
 check(frame===34,'next key')
 await drag('[data-kind=audio] .atl-trim.start',15)
 check(edits===4 && selected==='music' && content.audio[0].trimStartSeconds===0.5,'audio trim')
 await click(button('Mute Voice'))
 check(!content.audio[0].volume,'mute')
 await click(button('Unmute Voice'))
 check(content.audio[0].volume===0.4,'restore')
 await click(button('Hide Title'))
 check(!content.layers[0].visible,'hide')
 await click(button('Zoom in timeline'))
 check(find('.atl-scroll').scrollWidth>host.clientWidth,'scroll')
 await click(button('Fit duration'))
 await bridge.capture('timeline')
 content={...content,layers:[],audio:[],frameCount:1};frame=0;render();await paint()
 check(button('Zoom in timeline').disabled && find('.atl-ruler input').max==='0','one frame')
 return edits
})` })
  expect(result).toBe(7)
}, 60000)
