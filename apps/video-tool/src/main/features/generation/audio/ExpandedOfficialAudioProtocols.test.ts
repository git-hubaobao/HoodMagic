import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import type { MainOnlyResolvedProviderRuntimeBinding as Binding } from '../../../media/mediaConfigurationV5Service'
import { audioAdapterModelFromRuntimeBinding, type AudioProviderExecutionInput } from './AudioProviderAdapter'
import { createAudioParameterSchemaRegistry } from './AudioParameterSchema'
import { KlingAudioAdapter } from './KlingAudioAdapter'
import { GoogleAudioAdapter } from './GoogleAudioAdapter'
import { MiniMaxSpeechAdapter } from './MiniMaxSpeechAdapter'
import { BailianHostedMiniMaxSpeechAdapter, bailianHostedSpeechEndpoint } from './BailianHostedMiniMaxSpeechAdapter'
import { BailianSpeechSynthesizerAdapter } from './BailianSpeechSynthesizerAdapter'
import { AsyncSpeechProtocol } from './AsyncSpeechProtocol'

const fixture = (adapterId: string, upstreamModel: string, endpointSchemaId: string, baseUrl: string, values: Record<string, unknown> = {}): AudioProviderExecutionInput => {
  const binding: Binding = { modelConfigId:'protocol-model', providerConnectionId:'protocol-connection', providerProfileId:'protocol-profile', adapterId, upstreamModel, endpointSchemaId, contractVersion:1, mediaKind:'audio', endpointConfig:{baseUrl}, credentials:{apiKey:'fixture-key'}, capabilitySchemaId:'capability.'+adapterId+'.v1',
    capabilityValues:{ operation:'audio_generation',maxInputChars:200,maxOutputDurationSeconds:20,maxImageReferences:adapterId==='google.lyria'?1:0,maxAudioReferences:0,...(adapterId==='kling.video-to-audio'?{maxVideoReferences:1}:{}),allowsMixedReferences:false} }
  const model=audioAdapterModelFromRuntimeBinding(binding)
  const schema=createAudioParameterSchemaRegistry().projectForModel(model.capabilities.parameterSchemaId,model)
  const defaults=Object.fromEntries(schema.controls.map(control=>[control.key,control.defaultValue]))
  return { binding, model, requestId:'run-protocol-1', workflowId:'workflow-protocol', signal:new AbortController().signal,
    input:{prompt:'A short sound.',creation:{version:1,intent:adapterId==='kling.video-to-audio'?'video_to_sound':adapterId==='kling.text-to-audio'?'text_to_sound':adapterId==='google.lyria'?'music':'speech'},
      parameterState:{schemaId:model.capabilities.parameterSchemaId,values:{...defaults,...values}},references:[]} }
}
const json=(body:unknown)=>({status:200,elapsedMs:1,headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify(body))})
const encoded=(text:string)=>({...json({}),body:new TextEncoder().encode(text)})
const mini=()=>fixture('minimax.speech','speech-2.8-hd','endpoint.minimax-h3.v1','https://api.minimax.cn')
describe('expanded official audio protocol boundaries',()=>{
  it.each([false,true])('Bailian SpeechSynthesizer SSE accepts only a terminal whole-file URL; incomplete=%s',async incomplete=>{
    const frame={output:{finish_reason:'stop',audio:{url:'https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/speech.mp3',duration:3}}}
    const frames='data: '+JSON.stringify({output:{finish_reason:'null',audio:{data:'partial'}}})+'\n\n'+(incomplete?'':'data: '+JSON.stringify(frame)+'\n\n')
    const request=vi.fn<ProviderHttpClient['request']>(async input=>{
      expect(input.headers?.['X-DashScope-SSE']).toBe('enable')
      return encoded(frames)
    })
    const input=fixture('bailian.speech-synthesizer','qwen-audio-3.0-tts-plus','endpoint.bailian-audio.v1','https://dashscope.aliyuncs.com/api/v1',{delivery:'stream'})
    const result=new BailianSpeechSynthesizerAdapter({httpClient:{request}}).execute(input)
    if(incomplete)await expect(result).rejects.toMatchObject({code:'PROVIDER_UNAVAILABLE'})
    else expect(await result).toMatchObject({mode:'remote_audio',format:'mp3',providerDurationMs:3000})
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('Kling video-to-sound submits one video, uses an internal service identity only locally, and queries without resubmitting',async()=>{
    const request=vi.fn<ProviderHttpClient['request']>(async input=> input.method==='POST'
      ? json({code:0,data:{task_id:'kling-task-1',task_status:'submitted'}})
      : json({code:0,data:{task_id:'kling-task-1',task_status:'succeed',task_result:{audios:[{url_mp3:'https://cdn.example/audio.mp3',duration_mp3:'5'}],videos:[{id:'linked-video-1',url:'https://cdn.example/video.mp4',duration:'5'}]}}}))
    const input=fixture('kling.video-to-audio','kling-video-to-audio','endpoint.kling.v1','https://api-beijing.klingai.com')
    const original={...input,input:{...input.input,references:[{id:'video-1'}]}}
    const adapter=new KlingAudioAdapter('kling.video-to-audio',{httpClient:{request},resolveReferences:async()=>[{id:'video-1',mediaKind:'video',mimeType:'video/mp4',sizeBytes:1000,durationMs:5000,transport:{kind:'url',url:'https://sources.example/source.mp4'}}]})
    expect(await adapter.execute(original)).toMatchObject({mode:'polling',pollToken:'kling-task-1'})
    const body=JSON.parse(String(request.mock.calls[0]![0].body))
    expect(body).toEqual({external_task_id:'run-protocol-1',video_url:'https://sources.example/source.mp4',sound_effect_prompt:'A short sound.',asmr_mode:false})
    expect(body.model).toBeUndefined()
    expect(await adapter.poll(original,'kling-task-1')).toMatchObject({mode:'remote_audio',format:'mp3',providerDurationMs:5000,associatedVideos:[{id:'linked-video-1'}]})
    expect(request.mock.calls[1]![0].method).toBe('GET')
    expect(request.mock.calls[1]![0].url.pathname).toBe('/v1/audio/video-to-audio/kling-task-1')
    expect(request.mock.calls[1]![0].body).toBeUndefined()
  })
  it('Kling rejects legacy sound and wrong queried task identity',async()=>{
    const request=vi.fn<ProviderHttpClient['request']>(async()=>json({code:0,data:{task_id:'wrong-task',task_status:'processing'}}))
    const input=fixture('kling.text-to-audio','kling-text-to-audio','endpoint.kling.v1','https://api-beijing.klingai.com')
    const adapter=new KlingAudioAdapter('kling.text-to-audio',{httpClient:{request}})
    await expect(adapter.execute({...input,input:{...input.input,creation:{intent:'sound'}}})).rejects.toThrow()
    expect(request).not.toHaveBeenCalled()
    await expect(adapter.poll(input,'original-task')).rejects.toThrow()
  })
  it('MiniMax preserves int64 task/file identities and uses GET-only restart recovery',async()=>{
    const task='12345678901234567890', file='98765432109876543210'
    const request=vi.fn<ProviderHttpClient['request']>(async input=>input.method==='POST'
      ? encoded('{"base_resp":{"status_code":0},"task_id":'+task+'}')
      : input.url.pathname.includes('query') ? encoded('{"base_resp":{"status_code":0},"task_id":'+task+',"file_id":'+file+',"status":"Success"}')
      : encoded('{"base_resp":{"status_code":0},"file":{"file_id":'+file+',"download_url":"https://cdn.example/audio.mp3"}}'))
    const adapter=new AsyncSpeechProtocol({request});const input=mini()
    expect(await adapter.execute(input)).toEqual({mode:'polling',pollToken:task})
    expect(await adapter.poll(input,task)).toMatchObject({mode:'remote_audio',url:'https://cdn.example/audio.mp3'})
    expect(request.mock.calls.slice(1).map(([r])=>[r.method,r.url.search])).toEqual([['GET','?task_id='+task],['GET','?file_id='+file]])
  })
  it('Volcengine async uses stable unique_id, X-Api-Key, and documented query POST without creation replay',async()=>{
    const token=createHash('sha256').update('run-protocol-1').digest('hex')
    const request=vi.fn<ProviderHttpClient['request']>(async r=>json({code:20000000,data:r.url.pathname.endsWith('submit')?{task_id:token}:{task_id:token,task_status:2,audio_url:'https://cdn.example/volc.mp3'}}))
    const input=fixture('volcengine.seed-tts','seed-tts-2.0','endpoint.volcengine-seed-tts-url.v1','https://openspeech.bytedance.com')
    const adapter=new AsyncSpeechProtocol({request})
    expect(await adapter.execute(input)).toMatchObject({pollToken:token})
    expect(await adapter.poll(input,token)).toMatchObject({mode:'remote_audio'})
    expect(JSON.parse(String(request.mock.calls[0]![0].body)).unique_id).toBe(token)
    expect(request.mock.calls[0]![0].headers?.['X-Api-Key']).toBe('fixture-key')
    expect(request.mock.calls[1]![0].url.pathname).toBe('/api/v3/tts/query')
    expect(JSON.parse(String(request.mock.calls[1]![0].body))).toEqual({task_id:token})
  })
  it.each([false,true])('MiniMax SSE publishes only the final aggregated frame; incomplete=%s',async incomplete=>{
    const input=mini();const values=(input.input.parameterState as {values:Record<string,unknown>}).values
    const frames='data: '+JSON.stringify({base_resp:{status_code:0},data:{status:1,audio:'0102'}})+'\n\n'+(incomplete?'':'data: '+JSON.stringify({base_resp:{status_code:0},data:{status:2,audio:'01020304'}})+'\n\n')
    const request=vi.fn<ProviderHttpClient['request']>(async()=>encoded(frames))
    const result=new MiniMaxSpeechAdapter({request}).execute({...input,input:{...input.input,parameterState:{schemaId:'minimax_speech_v1',values:{...values,delivery:'stream'}}}})
    if(incomplete)await expect(result).rejects.toThrow()
    else expect(await result).toMatchObject({mode:'immediate',audio:new Uint8Array([1,2,3,4])})
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('Google TTS uses Interactions store:false and wraps documented PCM without a preview request',async()=>{
    const request=vi.fn<ProviderHttpClient['request']>(async()=>json({steps:[{type:'model_output',content:[{type:'audio',mime_type:'audio/l16;rate=24000',data:'AQIDBA=='}]}]}))
    const input=fixture('google.tts','gemini-3.1-flash-tts-preview','endpoint.google-gemini.v1','https://generativelanguage.googleapis.com')
    const result=await new GoogleAudioAdapter('google.tts',{httpClient:{request}}).execute(input)
    expect(result).toMatchObject({mode:'immediate',format:'wav'})
    if(result.mode==='immediate')expect(Buffer.from(result.audio).toString('ascii',0,4)).toBe('RIFF')
    expect(JSON.parse(String(request.mock.calls[0]![0].body))).toMatchObject({model:input.model.upstreamModel,store:false,generation_config:{speech_config:[{voice:'Kore'}]}})
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('Google Lyria image input remains inline and does not inherit speech configuration',async()=>{
    const request=vi.fn<ProviderHttpClient['request']>(async()=>json({steps:[{type:'model_output',content:[{type:'audio',mime_type:'audio/mpeg',data:'AQIDBA=='}]}]}))
    const input=fixture('google.lyria','lyria-3.5','endpoint.google-gemini.v1','https://generativelanguage.googleapis.com')
    await new GoogleAudioAdapter('google.lyria',{httpClient:{request},resolveReferences:async()=>[{id:'image-1',mediaKind:'image',mimeType:'image/png',sizeBytes:3,transport:{kind:'base64',data:'cG5n'}}]}).execute({...input,input:{...input.input,references:[{id:'image-1'}]}})
    const body=JSON.parse(String(request.mock.calls[0]![0].body));expect(body.input[1]).toEqual({type:'image',mime_type:'image/png',data:'cG5n'});expect(body.generation_config).toBeUndefined()
  })
  it('Bailian hosted MiniMax keeps its literal namespace and rejects workspace/international roots',async()=>{
    for(const root of ['https://dashscope-intl.aliyuncs.com','https://workspace.cn-beijing.maas.aliyuncs.com','https://dashscope.aliyuncs.com/api/v1'])expect(()=>bailianHostedSpeechEndpoint(root)).toThrow()
    const request=vi.fn<ProviderHttpClient['request']>(async()=>json({output:{base_resp:{status_code:0},data:{status:2,audio:'01020304'}},request_id:'hosted-request'}))
    const input=fixture('bailian.minimax-speech','MiniMax/speech-2.8-hd','endpoint.bailian-hosted-speech.v1','https://dashscope.aliyuncs.com')
    expect(await new BailianHostedMiniMaxSpeechAdapter({request}).execute(input)).toMatchObject({mode:'immediate',format:'mp3'})
    expect(JSON.parse(String(request.mock.calls[0]![0].body))).toMatchObject({model:'MiniMax/speech-2.8-hd',input:{voice_setting:{voice_id:'male-qn-qingse'}}})
    expect(request.mock.calls[0]![0].url.pathname).toBe('/api/v1/services/aigc/multimodal-generation/generation')
  })
})
