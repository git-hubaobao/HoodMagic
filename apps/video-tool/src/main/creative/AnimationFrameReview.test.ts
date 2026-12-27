import { expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { createAnimationContent } from '../../shared/animation/model'
import type { AnimationDocument } from '../../shared/animation/contracts'
import { reviewAnimationFrames } from './AnimationFrameReview'
import { AgentModelGateway } from './runtime/AgentModelGateway'
import { toolOutput } from './runtime/NativeAgentWire'

const receipt = {
  tool: 'animation_save', operationId: 'change', targetRefs: [], state: 'completed',
  result: { id: 'draft', revision: 2, content: { frameCount: 1 } } as AnimationDocument,
}
const signal = new AbortController().signal
async function frame() {
  const image = await sharp({create:{width:32,height:18,channels:3,background:'#ff9900'}}).png().toBuffer()
  return { animationId:'draft', revision:2, frame:0, sourceHash:'source', dataUrl:'data:image/png;base64,'+image.toString('base64') }
}

it('discards stale pixels if a manual edit lands during review', async () => {
  const api = { preview: frame, get: async () => ({ ...receipt.result, revision:3 }) }
  const reviewed = await reviewAnimationFrames(api, receipt, signal)
  expect(reviewed).toMatchObject({ ...receipt, animationReview: { code:'revision_changed' } })
  expect(reviewed.animationContactSheet).toBeUndefined()
})

it('preserves confirmed saves and does not leak a missing asset path', async () => {
  const api = { preview: async () => { throw Object.assign(Error('private-path'),{code:'animation_asset_invalid'}) }, get: async () => receipt.result }
  const reviewed = await reviewAnimationFrames(api, receipt, signal)
  expect(reviewed).toMatchObject({ ...receipt, animationReview: { code:'asset_unavailable' } })
  expect(JSON.stringify(reviewed)).not.toContain('private-path')
})

it('reuses explicit preview pixels and removes the original data URL from both protocols', async () => {
  const api = { preview: vi.fn(frame), get: async () => receipt.result }
  const reviewed = await reviewAnimationFrames(api,{ ...receipt, tool:'animation_preview', result:await frame() },signal)
  expect(api.preview).not.toHaveBeenCalled()
  for (const visual of [false,true]) {
    const output = toolOutput('animation_preview',reviewed,visual)
    expect(output.output).not.toContain('base64')
    expect(output.output).toContain(visual ? 'actually attached' : 'No image supplied')
    expect(output.attachments).toHaveLength(visual ? 1 : 0)
  }
})

async function inspectFrames(count:number, draw:(frame:number)=>number) {
  const base=createAnimationContent('Shot','title',id=>id)
  const doc:AnimationDocument={...receipt.result,content:{...base,frameCount:count,fps:30,audio:[],
    layers:[{...base.layers[0]!,visible:true,startFrame:0,endFrame:count-1,keyframes:{x:count>17?[{frame:17,value:10,easing:'linear'}]:[]}}]}}
  const preview=async({frame}:{frame:number})=>{
    const data=Buffer.alloc(32*18*3)
    const x=draw(frame)
    if (x>=0) for (let y=0;y<18;y++) data.fill(255,(y*32+x)*3,(y*32+x+4)*3)
    const png=await sharp(data,{raw:{width:32,height:18,channels:3}}).png().toBuffer()
    return {animationId:'draft',revision:2,sourceHash:'source',frame,dataUrl:'data:image/png;base64,'+png.toString('base64')}
  }
  const reply=await reviewAnimationFrames({preview,get:async()=>doc},{...receipt,result:doc},signal)
  return JSON.parse(toolOutput('animation_save',reply,true).output).animationReview
}

it('samples authored beats in chronological order and locates an interior dropout',async()=>{
  const review=await inspectFrames(101,n=>n===17?-1:Math.floor(n/4))
  expect(review.frames).toHaveLength(9)
  expect(review.frames).toEqual([...new Set<number>(review.frames)].sort((a,b)=>a-b))
  expect(review.frames).toEqual(expect.arrayContaining([0,17,50,100]))
  expect(review).toMatchObject({status:'check',uniformFrames:[17],suggestedFrames:[16,18],fps:30})
  expect(review.changes).toHaveLength(8)
})

it('distinguishes motion from a potential hold and never rates the aesthetics of a still',async()=>{
  const moving=await inspectFrames(7,n=>n*3)
  expect(moving).toMatchObject({frames:[0,1,2,3,4,5,6],warnings:[],status:'sampled'})
  expect(moving.changes[0]).toEqual({from:0,to:1,changedPercent:18.75})
  const hold=await inspectFrames(90,n=>n<60?2:15)
  expect(hold.warnings.join(' ')).toContain('intended hold')
  expect(hold.suggestedFrames.length).toBeGreaterThan(0)
  expect(await inspectFrames(1,()=>3)).toMatchObject({changes:[],warnings:[],frames:[0]})
})

it('bounds corrective saves per input and animation, including simultaneous calls', async () => {
  const execute = vi.fn(async () => receipt)
  const gateway = new AgentModelGateway({
    binding:{providerId:'fixture',modelId:'fixture',protocol:'chat_completions',toolCallingVerified:true,maxOutputTokens:4096,contextTokens:32000},
    tools:{definitions:[{name:'animation_save',description:'save',parameters:{type:'object'}}],execute},
    transport:async()=>{throw Error('No model calls')},
  })
  gateway.registerSession('session')
  gateway.beginInput('session','first')
  const call=(index:number,animationId='draft')=>gateway.invoke({
    sessionId:'session',messageId:'message',callId:'call_'+index,toolName:'animation_save',args:{animationId,expectedRevision:index},
  },signal)
  try {
    const replies=await Promise.all([1,2,3,4].map(i=>call(i)))
    expect(replies[3]).toMatchObject({code:'animation_repair_limit',effect:'none'})
    expect(execute).toHaveBeenCalledTimes(3)
    await call(5,'other')
    gateway.beginInput('session','second')
    await call(6)
    expect(execute).toHaveBeenCalledTimes(5)
  } finally {await gateway.close()}
})
