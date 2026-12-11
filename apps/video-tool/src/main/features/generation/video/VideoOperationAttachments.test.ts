import { describe,expect,it,vi } from 'vitest'
import type { VideoGenerationRequest } from '@hoodmagic/video-core'
import { prepareVideoAttachments } from './VideoOperationAttachments'
const base:VideoGenerationRequest={model:'wan3.0-video',modelConfigId:'model-id',mode:'reference',prompt:'summary',content:[{type:'text',text:'summary'}],resolution:'720p',ratio:'adaptive',duration:5,generateAudio:false,attachments:[{kind:'web_link',url:'https://public.example.test/a'}]}
describe('Main attachment trust boundary',()=>{
 it('rejects a renderer-provided resolved attachment before invoking trusted resolver',async()=>{
  const resolver=vi.fn(async()=>[])
  await expect(prepareVideoAttachments({...base,providerAttachments:[{type:'link',url:'https://untrusted.example.test'}]},'connection',resolver)).rejects.toThrow()
  expect(resolver).not.toHaveBeenCalled()
 })
 it.each(['other-model','frame','two','wrong-type','local'] as const)('rejects %s attachment route',async kind=>{
  const request={...base,...(kind==='other-model'?{model:'doubao-seedance-2-5-260628'}:{}),...(kind==='frame'?{mode:'first_frame' as const}:{}),...(kind==='two'?{attachments:[...base.attachments!,...base.attachments!]}:{})}
  await expect(prepareVideoAttachments(request,'connection',async()=>[{type:kind==='wrong-type'?'file':'link',url:kind==='local'?'file:///private':'https://public.example.test/a'}])).rejects.toThrow()
 })
})
