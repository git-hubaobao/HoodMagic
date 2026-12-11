import {describe,it,expect,vi} from 'vitest'
import type {AssetItem} from '@hoodmagic/video-core'
import type {MainOnlyResolvedProviderRuntimeBinding} from '../../../media/mediaConfigurationV5Service'
import {officialVideoCapabilityValues} from '../../../media/registry/officialVideoManifests'
import {prepareAndDetectVideoFaces} from './VideoFaceDetectionPreparation'
import {VideoFaceDetectionService} from './VideoFaceDetectionService'
const hash='a'.repeat(64)
const binding:MainOnlyResolvedProviderRuntimeBinding={modelConfigId:'model1',providerProfileId:'profile1',providerConnectionId:'account1',providerDefinitionId:'kling',adapterId:'kling.video',contractVersion:1,mediaKind:'video',upstreamModel:'kling-lip-sync',endpointSchemaId:'endpoint.kling.v1',endpointConfig:{baseUrl:'https://api-beijing.klingai.com'},credentials:{apiKey:'fixture-only'},capabilitySchemaId:'capability.kling.video.v1',capabilityValues:officialVideoCapabilityValues('kling-lip-sync')!}
describe('explicit Main face preparation, fixtures only',()=>{
 it('resolves selected asset identity in Main and sends only one explicit identify call',async()=>{
  const request=vi.fn().mockResolvedValue({status:200,headers:{},body:new TextEncoder().encode(JSON.stringify({code:0,data:{session_id:'session1',face_data:[{face_id:'face1',start_time:0,end_time:5000}]}}))})
  const resolve=vi.fn().mockResolvedValue({availability:'available',url:'https://fixture.invalid/owned.mp4',contentIdentity:'sha256:'+hash,mediaFacts:{mimeType:'video/mp4',sizeBytes:100,width:1280,height:720,durationSeconds:5}})
  const deps={resolveBinding:async()=>binding,readAsset:async()=>({id:'asset1',assetType:'Video',contentHash:hash} as AssetItem),getRun:vi.fn(),getArtifacts:vi.fn(),references:{resolve},service:new VideoFaceDetectionService({request})}
  expect(request).not.toHaveBeenCalled()
  const result=await prepareAndDetectVideoFaces({draftId:'chat:workspace1',workflowId:'workspace1',modelConfigId:'model1',source:{kind:'asset',assetId:'asset1'}},deps)
  expect(resolve.mock.calls[0]?.[0].reference.contentHash).toBe(hash)
  expect(result.faces[0]?.faceId).toBe('face1')
  expect(request).toHaveBeenCalledTimes(1)
  expect(request.mock.calls[0]?.[0].url.pathname).toBe('/v1/videos/identify-face')
 })
 it('rejects unavailable or wrong-workspace source before detection',async()=>{
  const request=vi.fn(),deps={resolveBinding:async()=>binding,readAsset:async()=>undefined,getRun:vi.fn(),getArtifacts:vi.fn().mockResolvedValue([]),references:{resolve:vi.fn()},service:new VideoFaceDetectionService({request})}
  await expect(prepareAndDetectVideoFaces({draftId:'canvas:w:n',workflowId:'w',modelConfigId:'model1',source:{kind:'asset',assetId:'missing'}},deps)).rejects.toThrow()
  expect(request).not.toHaveBeenCalled();expect(deps.references.resolve).not.toHaveBeenCalled()
 })
})
