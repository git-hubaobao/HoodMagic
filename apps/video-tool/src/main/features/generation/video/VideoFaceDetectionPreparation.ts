import { generationArtifactOrigin, type GenerationArtifact, type GenerationRun } from '@hoodmagic/generation-core'
import type { AssetItem } from '@hoodmagic/video-core'
import type { DetectVideoFacesRequest, VideoFaceDetectionDto } from '../../../../shared/ipc/videoGeneration'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import type { VideoGenerationReferenceResolver, CanonicalVideoGenerationReference } from './VideoGenerationReferences'
import { resolveVideoV5GatewayBinding } from './VideoV5RuntimeBinding'
import type { VideoFaceDetectionService } from './VideoFaceDetectionService'
import type { OfficialVideoGenerationRequest } from '@hoodmagic/provider-adapters'
type Dependencies = Readonly<{
  resolveBinding(modelConfigId:string):Promise<MainOnlyResolvedProviderRuntimeBinding>
  readAsset(assetId:string):Promise<AssetItem|undefined>
  getRun(id:string):Promise<GenerationRun|undefined>
  getArtifacts(id:string):Promise<readonly GenerationArtifact[]>
  references:VideoGenerationReferenceResolver
  service:VideoFaceDetectionService
}>
const fail=():never=>{throw new Error('video_face_source_unavailable')}
/** A separate, explicit read-only preparation path. It never creates a generation run. */
export const prepareAndDetectVideoFaces=async(input:DetectVideoFacesRequest,deps:Dependencies):Promise<VideoFaceDetectionDto>=>{
  const revision=deps.service.begin(input.draftId)
  const binding=resolveVideoV5GatewayBinding(await deps.resolveBinding(input.modelConfigId))
  if (!binding.providerProfileId) return fail()
  if(binding.provider!=='kling'||binding.config.defaultModel!=='kling-lip-sync')return fail()
  let reference:CanonicalVideoGenerationReference
  if(input.source.kind==='asset'){
    const asset=await deps.readAsset(input.source.assetId)
    if(!asset||asset.assetType!=='Video'||!asset.contentHash||!/^[a-f0-9]{64}$/u.test(asset.contentHash))return fail()
    reference={kind:'asset',origin:'uploaded_asset',assetId:asset.id,contentIdentity:'sha256:'+asset.contentHash,contentHash:asset.contentHash,mediaKind:'video',role:'reference_video',order:0}
  }else{
    const [run,artifacts]=await Promise.all([deps.getRun(input.source.runId),deps.getArtifacts(input.source.runId)])
    const artifact=artifacts.find(a=>a.id===(input.source.kind==='generation_artifact'?input.source.artifactId:''))
    if(!run||!artifact||run.workflowId!==input.workflowId||artifact.mediaKind!=='video')return fail()
    const hash=/^sha256:([a-f0-9]{64})$/u.exec(artifact.contentIdentity)?.[1]
    if(!hash)return fail()
    const origin = generationArtifactOrigin(artifact)
    if (origin !== 'provider_generation' && origin !== 'transferred_generation') return fail()
    reference={kind:'generation_artifact',origin,artifactId:artifact.id,runId:run.id,contentIdentity:artifact.contentIdentity,contentHash:hash,mediaKind:'video',role:'reference_video',order:0}
  }
  const resolved=await deps.references.resolve({workflowId:input.workflowId,providerId:binding.providerProfileId,modelConfigId:input.modelConfigId,reference})
  if(!resolved||resolved.availability!=='available'||!resolved.mediaFacts||!resolved.url||resolved.contentIdentity!==reference.contentIdentity)return fail()
  const facts=resolved.mediaFacts
  const request:OfficialVideoGenerationRequest={modelConfigId:input.modelConfigId,provider:'kling',model:'kling-lip-sync',prompt:'',mode:'lip_sync',resolution:'720p',ratio:'adaptive',duration:5,generateAudio:false,content:[{type:'video_url',video_url:{url:resolved.url},role:'reference_video',assetType:'Video'}],
    providerMedia:[{kind:'video',url:resolved.url,contentIdentity:resolved.contentIdentity,...facts}]}
  return deps.service.detect(request,binding.config,input.draftId,undefined,revision)
}
