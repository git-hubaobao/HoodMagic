import { mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { it, expect, vi } from 'vitest'
import { newestRelease, blenderRelease, ChecksumError } from './BlenderRelease'
import { configureMotionPaths, managedEngine, findEngine, pythonPath } from './MotionRunner'
import { motionTools, installBlender, cancelBlenderInstall } from './MotionTools'
import { createAnimationContent } from '../../shared/animation/model'
import { prepareMotionScene } from './MotionScene'
import { blenderFrames } from './MotionBlender'

it('selects numeric stable Windows x64 releases only',()=>{
  expect(newestRelease('Blender5.9/ Blender5.10/ Blender6.0-beta/')).toBe('5.10')
  expect(newestRelease('blender-5.3.20-beta-windows-x64.zip blender-5.3.11-windows-arm64.zip blender-5.3.10-windows-x64.zip blender-5.3.9-windows-x64.zip','5.3')).toBe('5.3.10')
})
it('rejects inconsistent mirror digests',async()=>{
  vi.stubGlobal('fetch',async(url:string)=>new Response(url.endsWith('/release/')?'Blender5.3/':
    url.endsWith('.sha256')?(url.includes('nju.edu.cn')?'a':'b').repeat(64)+'  blender-5.3.1-windows-x64.zip':'blender-5.3.1-windows-x64.zip'))
  try { await expect(blenderRelease(new AbortController().signal)).rejects.toBeInstanceOf(ChecksumError) }
  finally { vi.unstubAllGlobals() }
})

it.runIf(process.platform==='win32'&&process.arch==='x64')('acknowledges the cancellation request before release checks finish',async()=>{
  vi.stubGlobal('fetch',(_url:string,{signal}:{signal:AbortSignal})=>new Promise((_resolve,reject)=>{
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
  }))
  try {
    expect((await installBlender()).phase).toBe('checking')
    expect((await cancelBlenderInstall()).phase).toBe('cancelling')
    await vi.waitFor(async()=>expect((await motionTools()).phase).toBe('cancelled'),{timeout:15000})
  } finally { vi.unstubAllGlobals() }
},20000)

it.runIf(process.env.HOODMAGIC_TEST_TOOL_INSTALL==='1')('installs the current Blender release and renders with managed tools',async()=>{
  const root=await mkdtemp(resolve('../../tmp/motion-tools-'))
  configureMotionPaths(root,resolve('../../tmp'))
  const python=await managedEngine('python')
  expect(python).toBeTruthy()
  expect(await findEngine('python')).toBe(python)
  expect(await pythonPath(3,1)).toHaveLength(3)
  console.log(root,await motionTools())
  await installBlender()
  await cancelBlenderInstall()
  await vi.waitFor(async()=>expect((await motionTools()).phase).toBe('cancelled'),{timeout:15000})
  await installBlender()
  await installBlender()
  let state=await motionTools()
  while (['checking','downloading','extracting'].includes(state.phase)) {
    await pause(1200)
    state=await motionTools()
    console.log(state.phase,state.progress,state.target)
  }
  expect(state).toMatchObject({phase:'ready',managed:true,blender:state.target})
  expect(await findEngine('blender')).toBe(join(root,'motion-tools','blender-'+state.blender,'blender.exe'))
  const blank={...createAnimationContent('offline','blank',x=>x),width:160,height:96,frameCount:3}
  const shot=await prepareMotionScene(blank,{engine:'blender',shape:'icosahedron',orbitDegrees:70})
  const producer=await blenderFrames(root,shot,new AbortController().signal)
  try {
    const first=await producer.frame(0),last=await producer.frame(2)
    expect(first.rgba.byteLength).toBe(160*96*4)
    expect(first.png).not.toEqual(last.png)
  } finally { await producer.dispose() }
},900000)
