import { describe, expect, it, vi } from 'vitest'
import { type CreateImageTaskRequest, buildImageSizeSelections, geminiImageModelContract } from '@hoodmagic/image-core'
import { createMainCoreImageProviderService } from '../bootstrap/MainCoreImageProviderService'
import { googleGeminiImageCapabilities } from '../media/registry/googleGeminiImageContract'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../media/mediaConfigurationV5Service'
import { cloneImageTask, toPublicImageTaskRequest } from './imageTaskCoordinatorContracts'
import { prepareImageParameterEvidence, withImageRequestEvidence } from './imageParameterEvidence'
import { compileImageAdvancedOptions } from './imageAdvancedOptions'
const matrix=[
 {protocol:'generateContent',model:'gemini-3.1-flash-image',ratio:'1:8',tier:'4k'},
 {protocol:'interactions',model:'gemini-3.1-flash-image',ratio:'8:1',tier:'512px'},
 {protocol:'interactions',model:'gemini-3.1-flash-lite-image',ratio:'4:5',tier:'1k'},
] as const

describe('Gemini native parameter Main freeze, reload and transport',()=>{
 it.each(matrix)('$protocol $model retains $ratio/$tier and explicit thinking across both origins',async({protocol,model,ratio,tier})=>{
  const adapterId=protocol==='interactions'?'google.gemini-interactions':'google.gemini-images'
  const binding:MainOnlyResolvedProviderRuntimeBinding={modelConfigId:'model',providerProfileId:'profile',providerConnectionId:'connection',adapterId,contractVersion:1,mediaKind:'image',upstreamModel:model,endpointSchemaId:'endpoint.google-gemini.v1',endpointConfig:{baseUrl:'https://generativelanguage.googleapis.com'},credentials:{apiKey:'synthetic'},capabilitySchemaId:protocol==='interactions'?'capability.google.gemini-interactions.v1':'capability.google.gemini-images.v1',capabilityValues:googleGeminiImageCapabilities(model,protocol)}
  const contract=geminiImageModelContract(model,protocol)!
  const selected=buildImageSizeSelections(contract).find(value=>value.aspectRatio===ratio&&value.resolutionTier===tier)!
  expect(selected.available).toBe(true)
  for(const surface of ['chat','workflow'] as const)for(const thinkingLevel of ['minimal','high'] as const){
   const fetch=vi.fn(async(_input,init)=>{
    const body=JSON.parse(String(init?.body))
    if(protocol==='generateContent'){
     expect(body.generationConfig.thinkingConfig).toEqual({thinkingLevel})
     expect(body.generationConfig.imageConfig.aspectRatio).toBe(ratio)
     return Response.json({candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQImWNYtfvMqt1nGCAUADziCMUJIqEUAAAAAElFTkSuQmCC'}}]}}]})
    }
    expect(body.generation_config).toEqual({thinking_level:thinkingLevel})
    expect(body.response_format.aspect_ratio).toBe(ratio)
    return Response.json({status:'completed',output_image:{mime_type:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQImWNYtfvMqt1nGCAUADziCMUJIqEUAAAAAElFTkSuQmCC'}})
   })
   const service=createMainCoreImageProviderService({dataStore:{read:vi.fn()},credentialStore:{} as never,resolveRuntimeBinding:vi.fn(async()=>binding),providerFetch:fetch})
   const request:CreateImageTaskRequest={providerProfileId:'profile',modelConfigId:'model',prompt:'A cup',size:selected.size!,quality:'auto',outputFormat:'png',count:1,parameterSelection:{aspectRatio:ratio,resolutionTier:tier},advancedOptions:{thinkingLevel},origin:surface==='chat'?{kind:'chat',workspaceItemId:'workspace'}:{kind:'workflow',workflowId:'workflow',nodeId:'node',runId:'run'}}
   const prepared=await service.prepare(request,{taskId:'native-thinking-'+surface,resolvedReferences:[]})
   const restored=cloneImageTask(JSON.parse(JSON.stringify(prepared.task)))
   expect(restored.request.advancedOptions).toEqual({thinkingLevel})
   expect(restored.request.parameterSelection).toEqual({aspectRatio:ratio,resolutionTier:tier})
   const resumed=await service.prepare(toPublicImageTaskRequest(restored),{taskId:restored.id,resolvedReferences:[]})
   const result=await service.execute(resumed)
   expect(fetch).toHaveBeenCalledOnce()
   const evidence=withImageRequestEvidence(prepareImageParameterEvidence(resumed),result.requestSummary)
   expect(evidence.intent.nativeThinkingLevel).toBe(thinkingLevel)
   expect(evidence.frozen.nativeThinkingLevel).toBe(thinkingLevel)
   expect(evidence.sent?.nativeThinkingLevel).toBe(thinkingLevel)
   expect(evidence.transport?.nativeThinkingLevel).toBe(thinkingLevel)
   expect(evidence.sent?.nativeImageConfig?.aspectRatio).toBe(ratio)
   expect(JSON.stringify(evidence)).not.toMatch(/synthetic|A cup/)
  }
 })
 it('rejects stale thinking values after changing exact model or provider',()=>{
  for(const [adapter,model] of [['google.gemini-interactions','gemini-3-pro-image'],['google.gemini-images','gemini-2.5-flash-image'],['openai.images','gpt-image-2'],['moyu.images','gemini-3.1-flash-image']])
   expect(()=>compileImageAdvancedOptions({thinkingLevel:'high'},adapter!,model!,false)).toThrow()
 })
})
