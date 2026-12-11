import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import sharp from 'sharp'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { buildImageSizeSelections, geminiImageModelContract, geminiNativeImageSize, type CreateImageTaskRequest, type ImageResolutionTier } from '@hoodmagic/image-core'
import { createMainCoreImageProviderService } from '../bootstrap/MainCoreImageProviderService'
import { googleGeminiImageCapabilities } from '../media/registry/googleGeminiImageContract'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../media/mediaConfigurationV5Service'
import { resolveMainImageSizingCapabilities } from '../media/imageSizingCapabilities'
import { cloneImageTask, toPublicImageTaskRequest } from './imageTaskCoordinatorContracts'
import { ImageArtifactStore } from './imageArtifactStore'
import { freezeImageOutputContractForPersistence } from './imageOutputContract'

const contracts = [
  ['generateContent','gemini-3-pro-image-preview'],['generateContent','gemini-3.1-flash-image'],['generateContent','gemini-2.5-flash-image'],
  ['interactions','gemini-3-pro-image-preview'],['interactions','gemini-3.1-flash-image'],['interactions','gemini-3.1-flash-lite-image'],
] as const
let bytes: Buffer
let artifactDirectory: string
let referencePath: string
const referenceFixtures: {bytes:Buffer;filePath:string}[] = []
beforeAll(async () => {
  bytes = await sharp({ create: { width: 32, height: 48, channels: 3, background: '#aabbcc' } }).png().toBuffer()
  const parent = resolve('../..','output','advanced-gemini')
  await mkdir(parent,{recursive:true})
  artifactDirectory = await mkdtemp(join(parent,'run-'))
  referencePath=join(artifactDirectory,'reference.png')
  await writeFile(referencePath,bytes)
  for(let index=0;index<14;index++) {
    const image=await sharp({create:{width:32,height:48,channels:3,background:{r:index*15,g:110,b:170}}}).png().toBuffer()
    const filePath=join(artifactDirectory,`reference-${index}.png`)
    await writeFile(filePath,image)
    referenceFixtures.push({bytes:image,filePath})
  }
})
const matrix = contracts.flatMap(([protocol,model]) => geminiImageModelContract(model,protocol)!.tiers.map(tier => ({ protocol,model,tier })))
describe('Gemini controls to Main native wire, durable task and original artifact', () => {
  it.each(matrix)('$protocol $model $tier both surfaces retain selection and protocol through restore', async ({protocol,model,tier}) => {
    const adapterId = protocol === 'interactions' ? 'google.gemini-interactions' : 'google.gemini-images'
    const binding: MainOnlyResolvedProviderRuntimeBinding = {
      modelConfigId:'model',providerProfileId:'profile',providerConnectionId:'connection',adapterId,contractVersion:1,mediaKind:'image',upstreamModel:model,
      endpointSchemaId:'endpoint.google-gemini.v1',endpointConfig:{baseUrl:'https://generativelanguage.googleapis.com'},credentials:{apiKey:'synthetic-only'},
      capabilitySchemaId: protocol === 'interactions' ? 'capability.google.gemini-interactions.v1':'capability.google.gemini-images.v1',capabilityValues:googleGeminiImageCapabilities(model,protocol),
    }
    const sizing=resolveMainImageSizingCapabilities(binding.capabilityValues,adapterId,model)
    if (!sizing.ok) throw new Error('Missing exact contract')
    const selected=buildImageSizeSelections(sizing.value).find(value=>value.aspectRatio==='3:4'&&value.resolutionTier===tier)!
    expect(selected.available).toBe(true)
    for (const surface of ['chat','workflow'] as const) for (const withReference of [false,true]) {
      const maxReferences=geminiImageModelContract(model,protocol)!.maxReferenceImages
      const inputs=withReference?referenceFixtures.slice(0,maxReferences):[]
      const fetch=vi.fn(async(input,init)=>{
        const body=JSON.parse(String(init?.body))
        expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('synthetic-only')
        if(protocol==='generateContent') {
          expect(String(input)).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`)
          expect(body.generationConfig.imageConfig).toEqual({aspectRatio:'3:4',...(model==='gemini-2.5-flash-image'?{}:{imageSize:geminiNativeImageSize(tier)})})
          expect(body).not.toHaveProperty('input')
          expect(body.contents[0].parts.slice(1)).toEqual(inputs.map(input=>({inlineData:{mimeType:'image/png',data:input.bytes.toString('base64')}})))
          return Response.json({candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:bytes.toString('base64')}}]}}]})
        }
        expect(String(input)).toBe('https://generativelanguage.googleapis.com/v1beta/interactions')
        expect(body).toEqual({model,input:[{type:'text',text:'A ceramic cup'},...inputs.map(input=>({type:'image',data:input.bytes.toString('base64'),mime_type:'image/png'}))],response_format:{type:'image',mime_type:'image/png',aspect_ratio:'3:4',image_size:geminiNativeImageSize(tier)},store:false})
        expect(body).not.toHaveProperty('contents')
        return Response.json({status:'completed',steps:[{type:'model_output',content:[{type:'image',mime_type:'image/png',data:bytes.toString('base64')}]}]})
      })
      const resolver=vi.fn(async()=>binding)
      const service=createMainCoreImageProviderService({dataStore:{read:vi.fn()},credentialStore:{} as never,resolveRuntimeBinding:resolver,providerFetch:fetch})
      const request:CreateImageTaskRequest={providerProfileId:'profile',modelConfigId:'model',prompt:'A ceramic cup',size:selected.size!,quality:'auto',outputFormat:'png',count:1,parameterSelection:{aspectRatio:'3:4',resolutionTier:tier},origin:surface==='chat'?{kind:'chat',workspaceItemId:'workspace'}:{kind:'workflow',workflowId:'workflow',nodeId:'node',runId:'run'}}
      if(withReference) request.referenceImages=inputs.map((_,index)=>({source:'staged_file',referenceId:`source-${index}`}))
      const resolvedReferences=inputs.map((input,index)=>({source:'staged_file' as const,referenceId:`source-${index}`,name:`source-${index}.png`,mimeType:'image/png' as const,size:input.bytes.length,width:32,height:48,filePath:input.filePath}))
      if(withReference) {
        const extra={...resolvedReferences[0]!,referenceId:'overflow'}
        await expect(service.prepare({...request,referenceImages:[...request.referenceImages!,{source:'staged_file',referenceId:'overflow'}]},{taskId:'too-many',resolvedReferences:[...resolvedReferences,extra]})).rejects.toThrow()
        expect(fetch).not.toHaveBeenCalled()
      }
      const prepared=await service.prepare(request,{taskId:`${surface}-${model}-${tier}`,resolvedReferences})
      const restored=cloneImageTask(JSON.parse(JSON.stringify(prepared.task)))
      expect(restored.request.parameterSelection).toEqual(request.parameterSelection)
      expect(restored.request.runtimeBinding?.adapterId).toBe(adapterId)
      const resumed=await service.prepare(toPublicImageTaskRequest(restored),{taskId:restored.id,resolvedReferences})
      request.parameterSelection={aspectRatio:'1:1',resolutionTier:'4k'}
      const result=await service.execute(resumed)
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(freezeImageOutputContractForPersistence(restored)).toMatchObject({kind:'native_ratio_tier',aspectRatio:'3:4',resolutionTier:tier})
      const artifact=await new ImageArtifactStore({directory:artifactDirectory}).persist(restored.id,0,{b64Json:result.images[0]!.b64Json!},freezeImageOutputContractForPersistence(restored))
      expect(await readFile(artifact.filePath)).toEqual(bytes)
      expect(artifact).toMatchObject({width:32,height:48,mimeType:'image/png'})
      expect(JSON.stringify(restored)).not.toContain('synthetic-only')
    }
  })
  it.each([['gemini-3-pro-image-preview','512px'],['gemini-2.5-flash-image','2k'],['gemini-3.1-flash-lite-image','4k']] as const)('keeps unsupported %s/%s unavailable', (model,tier)=>{
    const protocol=model.includes('lite')?'interactions':'generateContent'
    const contract=geminiImageModelContract(model,protocol)!
    expect(contract.tiers).not.toContain(tier)
    expect(buildImageSizeSelections(contract).find(option=>option.aspectRatio==='3:4'&&option.resolutionTier===tier)?.available).toBe(false)
  })
})
