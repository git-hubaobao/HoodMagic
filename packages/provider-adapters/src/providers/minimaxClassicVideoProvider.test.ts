import {describe,it,expect} from 'vitest'
import {buildMiniMaxClassicVideoBody} from './minimaxClassicVideoProvider'
import type {OfficialVideoGenerationRequest} from './officialVideoMedia'
const image={type:'image_url' as const,image_url:{url:'https://fixture.invalid/source.png'},role:'first_frame' as const}
const request:OfficialVideoGenerationRequest={provider:'minimax',model:'MiniMax-Hailuo-02',mode:'first_frame',prompt:'A synthetic bird',content:[{type:'text',text:'A synthetic bird'},image],duration:10,resolution:'512p',ratio:'adaptive',generateAudio:false,providerMedia:[{kind:'image',url:image.image_url.url,contentIdentity:'sha256:'+'a'.repeat(64),mimeType:'image/png',sizeBytes:100,width:512,height:512}]}
describe('Hailuo exact historical matrix',()=>{
 it('supports 512P only on Hailuo-02 first frame at six or ten seconds',()=>{
  for(const duration of [6,10])expect(buildMiniMaxClassicVideoBody({...request,duration})).toMatchObject({resolution:'512P',duration,first_frame_image:image.image_url.url})
  for(const model of ['MiniMax-Hailuo-2.3','MiniMax-Hailuo-2.3-Fast','I2V-01'])expect(()=>buildMiniMaxClassicVideoBody({...request,model})).toThrow()
  for(const mode of ['text_only','last_frame','first_last_frame'] as const)expect(()=>buildMiniMaxClassicVideoBody({...request,mode})).toThrow()
  expect(()=>buildMiniMaxClassicVideoBody({...request,resolution:'1080p'})).toThrow()
  expect(buildMiniMaxClassicVideoBody({...request,resolution:'1080p',duration:6})).toHaveProperty('resolution','1080P')
 })
 it('rejects stale advanced parameters instead of silently dropping user intent',()=>{
  for(const extra of [{minimax:{promptExpansionMode:'quality' as const}},{kling:{audio:'off' as const}},{seed:1},{generateAudio:true}])expect(()=>buildMiniMaxClassicVideoBody({...request,...extra})).toThrow()
 })
 it('requires Main facts and checks strict less-than 20MiB and short-edge greater-than 300',()=>{
  const {providerMedia:_omitted,...withoutFacts}=request
  expect(()=>buildMiniMaxClassicVideoBody(withoutFacts)).toThrow()
  for(const change of [{sizeBytes:20*1024*1024},{width:300},{mimeType:'image/gif'},{contentIdentity:'untrusted'}])expect(()=>buildMiniMaxClassicVideoBody({...request,providerMedia:[{...request.providerMedia![0]!,...change}]})).toThrow()
 })
})
