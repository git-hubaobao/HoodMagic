import { sceneRuntime } from './SceneRuntime'
import * as React from 'react'
import { useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { Thumbnail } from '@remotion/player'
import { Sequence, Series, Loop, Freeze, Img, interpolateColors, spring, measureSpring, useCurrentScale, useRemotionEnvironment, random, AbsoluteFill, Easing, interpolate, useCurrentFrame, useVideoConfig } from 'remotion'
import type { AnimationLayer, AnimationTransform } from '../../../shared/animation/contracts'
import type { TitleProps } from './TrustedTitle'

// Bundled at build time. This entry cannot load project modules or external media.
const input = JSON.parse(document.getElementById('props')!.textContent!) as TitleProps & {values?:Record<string,number|string>; media?:Record<string,string>}
const runtime = sceneRuntime(input.media ?? {},input.values ?? {})
const bindings={...runtime,React,AbsoluteFill,Sequence,Series,Loop,Freeze,Img,useCurrentFrame,useVideoConfig,interpolate,interpolateColors,Easing,spring,measureSpring,random,useCurrentScale,useRemotionEnvironment}
type SceneProps={values:Record<string,number|string>; assets:Record<string,string>}
const Scene=(globalThis as typeof globalThis & {__sceneFactory?:(runtime:typeof bindings)=>React.ComponentType<SceneProps>}).__sceneFactory?.(bindings)
if(input.media && (!Scene || (typeof Scene!=='function' && typeof Scene!=='object'))) throw new Error('Remotion Scene unavailable')
const root = createRoot(document.getElementById('stage')!)
function value(layer: AnimationLayer, key: keyof AnimationTransform, frame: number) {
  const keys = layer.keyframes[key]
  if (!keys?.length) return layer.transform[key]
  const index = keys.findIndex(k => k.frame > frame)
  if (index < 0) return keys[keys.length-1]!.value
  if (!index) return keys[0]!.value
  const start = keys[index-1]!, end = keys[index]!
  const easing = start.easing === 'step' ? () => 0 : start.easing === 'ease-in' ? Easing.in(Easing.quad) : start.easing === 'ease-out' ? Easing.out(Easing.quad) : Easing.linear
  return interpolate(frame,[start.frame,end.frame],[start.value,end.value],{easing})
}
let acknowledge: ((frame:number)=>void) | undefined
function Title() {
  const frame = useCurrentFrame(), config = useVideoConfig()
  useLayoutEffect(()=>{ acknowledge?.(frame) })
  return <AbsoluteFill style={{backgroundColor:input.background, width:config.width,height:config.height}}>
    {input.layers.filter(l=>l.visible && l.startFrame<=frame && l.endFrame>frame).map(layer=>{
      const v = (key:keyof AnimationTransform) => value(layer,key,frame)
      if(layer.kind==='code' && Scene) return <Sequence key={layer.id} from={layer.startFrame} durationInFrames={layer.endFrame-layer.startFrame}
        style={{opacity:v('opacity'),transform:`translate(${v('x')-config.width/2}px,${v('y')-config.height/2}px) rotate(${v('rotation')}deg) scale(${v('scale')})`}}>
        <Scene values={input.values??{}} assets={input.media??{}}/>
      </Sequence>
      const src=layer.assetId ? input.media?.[layer.assetId] : undefined
      if((layer.kind==='image'||layer.kind==='video')&&!src) throw new Error('Missing managed asset')
      return <div key={layer.id} style={{position:'absolute',display:'grid',placeItems:'center',textAlign:'center',whiteSpace:'pre-wrap',
        left:v('x'),top:v('y'),opacity:v('opacity'),transform:`translate(-50%, -50%) rotate(${v('rotation')}deg) scale(${v('scale')})`,
        width:layer.width,height:layer.height,color:layer.color,fontSize:layer.fontSize,fontFamily:'Arial, Microsoft YaHei, sans-serif',fontWeight:600,
        ...(layer.kind==='shape'?{backgroundColor:layer.color}:{})}}>{layer.kind==='text'?layer.text:
          layer.kind==='image'?<img src={src} width={layer.width} height={layer.height}/>:
          layer.kind==='video'?<video src={src} muted preload="auto" width={layer.width} height={layer.height} data-time={(frame-layer.startFrame)/config.fps}/>:null}</div>
    })}
  </AbsoluteFill>
}
let mounted = -1
async function frame(index:number) {
  if (index !== mounted) await new Promise<void>((resolve,reject)=>{
    acknowledge = actual=>{if(actual===index){ mounted=actual;acknowledge=undefined;resolve() }}
    root.render(<Thumbnail component={Title} frameToDisplay={index} compositionWidth={input.width} compositionHeight={input.height}
      fps={input.fps} durationInFrames={input.frameCount} style={{width:input.width,height:input.height}}
      errorFallback={()=>{ reject(new Error('Remotion frame failed'));return null }}/>)
  })
  if(Scene){
    await Promise.all(Array.from(document.images, image=>image.decode()))
    for(const video of document.querySelectorAll<HTMLVideoElement>('video[data-time]')){
      const wait=(event:string)=>new Promise<void>((resolve,reject)=>{
        const clean=()=>{video.removeEventListener(event,done);video.removeEventListener('error',fail)}
        const done=()=>{clean();resolve()}
        const fail=()=>{clean();reject(new Error('Video frame unavailable'))}
        video.addEventListener(event,done);video.addEventListener('error',fail)
      })
      if(video.readyState<2) await wait('loadeddata')
      const time=Math.min(Number(video.dataset.time),Math.max(0,video.duration-.001))
      if(Math.abs(time-video.currentTime)>.00001){const seek=wait('seeked');video.currentTime=time;await seek}
    }
  }
  await document.fonts.ready
  await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
  return {frame:mounted,width:input.width,height:input.height}
}
Object.assign(globalThis,{__hoodAnimationFrame:frame,__hoodAnimationReady:runtime.wait().then(()=>frame(0))})
