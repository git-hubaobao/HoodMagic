import { describe, expect, it, vi } from 'vitest'
import { getVideoModelInputRules } from '@hoodmagic/video-core'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../media/mediaConfigurationV5Service'
import { resolveGenerationCatalogCapabilityForIdentity } from '../../features/generation/GenerationCatalogCapabilityResolver'
import type { FrozenStoryboardReference, StoryboardShotCompilerDependencies } from './StoryboardShotCompiler'
import { createStoryboardShotModelValidator } from './StoryboardShotModelValidator'
vi.mock('../../features/generation/GenerationCatalogCapabilityResolver', () => ({ resolveGenerationCatalogCapabilityForIdentity: vi.fn() }))
type Input = Parameters<StoryboardShotCompilerDependencies['validateModel']>[0]
function fixture(options: { promptless?: boolean; adaptive?: boolean; upstreamModel?: string; adapterId?: string; providerDefinitionId?: string } = {}) {
 const model = { id: 'model', mediaKind: 'video', providerConnectionId: 'connection', upstreamModel: options.upstreamModel ?? 'doubao-seedance-2-5-260628', adapterId: options.adapterId ?? 'volcengine.seedance', contractVersion: 1, capabilityValues: { supportedRatios: ['16:9','adaptive'], supportedResolutions: ['512p','720p','768p','1080p'], durationMin: 4, durationMax: 15, supportsAudio: false } }
 const rules = { ...getVideoModelInputRules(model.upstreamModel), frameRatioAdaptive: options.adaptive ?? true, textRatioAdaptive: false, imageMax: 9, videoMax: 3, audioMax: 3, referenceDurationMax: 15 }
 vi.mocked(resolveGenerationCatalogCapabilityForIdentity).mockReturnValue({ providerId: 'profile', modelId: model.upstreamModel, outputMediaKind: 'video', acceptedInputMediaKinds: ['image','video','audio'], videoInputRules: rules, videoOperations: { text_only:'ready',reference:'ready',edit:'ready',first_frame:'ready' }, ...(options.promptless ? {videoPromptRequirement:'none' as const} : {}) } as ReturnType<typeof resolveGenerationCatalogCapabilityForIdentity>)
 return createStoryboardShotModelValidator(async()=>({mediaModelConfigs:[model],providerProfiles:[{id:'profile',providerDefinitionId:options.providerDefinitionId ?? 'volcengine'}],providerConnections:[{id:'connection',providerProfileId:'profile'}]}) as unknown as ProviderConfigurationV5RuntimeCatalogPublicDto)
}
function ref(kind:'image'|'video'|'audio',role = 'reference_' + kind,durationMs = 15000): FrozenStoryboardReference {
 return {cellId:'cell',columnId:'column',slotId:'slot-'+kind,versionId:'version-'+kind,role,order:0,original:{contentId:'content',sha256:'a'.repeat(64),mediaKind:kind,mimeType:kind+'/test',sizeBytes:1,durationMs},source:{contentId:'content',mediaKind:kind,name:'fixture',availability:'available'}}
}
const input = (configuration: Input['configuration'], references: Input['references'] = [], prompt='adopted shot'):Input=>({configuration:{modelConfigId:'model',mode:'text_only',...configuration},references,prompt})
describe('Storyboard exact video capability validation',()=>{
 it('reports actual reference counts and the exact model limit before submitting',async()=>{
  const request=input({mode:'reference'},Array.from({length:10},(_,index)=>({...ref('image'),slotId:'image-'+index})))
  const result=await fixture()(request)
  expect(result.diagnostics).toContainEqual(expect.objectContaining({code:'storyboard_reference_unsupported',message:expect.stringContaining('10/9')}))
  expect(result.diagnostics.some(item=>item.code==='storyboard_reference_missing')).toBe(false)
  expect(request.references).toHaveLength(10)
  expect(request.configuration).toMatchObject({modelConfigId:'model',mode:'reference'})
 })
 it('keeps reference mode and reports missing originals instead of falling back to text generation',async()=>{
  const validate=fixture(),request=input({mode:'reference'})
  expect((await validate(request)).diagnostics).toContainEqual(expect.objectContaining({code:'storyboard_reference_missing'}))
  expect(request.configuration.mode).toBe('reference')
 })
 it('reports unsupported reference operation without choosing a different model',async()=>{
  const validate=fixture(),request=input({mode:'reference'},[ref('image')])
  const existing=vi.mocked(resolveGenerationCatalogCapabilityForIdentity).getMockImplementation()!({} as never,{} as never)
  vi.mocked(resolveGenerationCatalogCapabilityForIdentity).mockReturnValue({...existing,videoOperations:{text_only:'ready'}} as never)
  expect((await validate(request)).diagnostics).toContainEqual(expect.objectContaining({code:'storyboard_mode_unsupported'}))
  expect(request.configuration).toMatchObject({mode:'reference',modelConfigId:'model'})
 })
 it.each([
  ['wan2.5-t2v-preview','bailian.wan','bailian',6,5],
  ['veo-3.1-generate-preview','google.video','google',5,6],
  ['kling-2.6','kling.video','kling',7,10],
  ['MiniMax-Hailuo-02','minimax.h3','minimax',8,6],
 ])('enforces exact discrete durations for %s',async(upstreamModel,adapterId,providerDefinitionId,invalid,valid)=>{
  const validate=fixture({upstreamModel,adapterId,providerDefinitionId})
  expect((await validate(input({durationSeconds:invalid}))).diagnostics).toContainEqual(expect.objectContaining({code:'storyboard_parameter_invalid'}))
  expect((await validate(input({durationSeconds:valid}))).diagnostics).toEqual([])
 })
 it('does not infer official duration options for an unknown third-party connection',async()=>{
  const validate=fixture({upstreamModel:'veo-3.1-generate-preview',adapterId:'custom.video',providerDefinitionId:'third-party-compatible'})
  expect((await validate(input({durationSeconds:5}))).diagnostics).toEqual([])
 })
 it('rejects a retired Moyu binding without substituting its same-named official model',async()=>{
  const upstreamModel='doubao-seedance-1-0-pro-250528'
  const retiredRequest=input({durationSeconds:6})
  const retired=createStoryboardShotModelValidator(async()=>({
   mediaModelConfigs:[{id:'official-model',mediaKind:'video',upstreamModel,adapterId:'volcengine.seedance'}],
   providerProfiles:[],providerConnections:[],
   retiredModelBindings:[{modelConfigId:'model',mediaKind:'video',label:upstreamModel,reasonCode:'adapter_retired'}],
  }) as unknown as ProviderConfigurationV5RuntimeCatalogPublicDto)
  expect((await retired(retiredRequest)).diagnostics).toEqual([expect.objectContaining({code:'storyboard_model_unavailable'})])
  expect(retiredRequest.configuration).toMatchObject({modelConfigId:'model',durationSeconds:6})
  const official=fixture({upstreamModel,adapterId:'volcengine.seedance',providerDefinitionId:'volcengine'})
  expect((await official(input({durationSeconds:6}))).diagnostics).toEqual([])
 })
 it('restricts Hailuo resolution per operation rather than globally',async()=>{
  const validate=fixture({upstreamModel:'MiniMax-Hailuo-02',adapterId:'minimax.h3',providerDefinitionId:'minimax'})
  expect((await validate(input({resolution:'512p'}))).diagnostics).toContainEqual(expect.objectContaining({code:'storyboard_parameter_invalid'}))
  expect((await validate(input({mode:'first_frame',resolution:'512p'},[ref('image','first_frame')]))).diagnostics).toEqual([])
 })
 it('accepts a disabled audio toggle but rejects true when unsupported',async()=>{const validate=fixture();expect((await validate(input({generateAudio:false}))).diagnostics).toEqual([]);expect((await validate(input({generateAudio:true}))).diagnostics).toContainEqual(expect.objectContaining({code:'storyboard_parameter_invalid'}))})
 it.each([4.5,NaN,Infinity])('rejects nonintegral/nonfinite duration %s',async n=>{expect((await fixture()(input({durationSeconds:n}))).diagnostics).toContainEqual(expect.objectContaining({code:'storyboard_parameter_invalid'}))})
 it('budgets reference audio and video separately',async()=>{expect((await fixture()(input({mode:'reference'},[ref('video'),ref('audio')]))).diagnostics).toEqual([])})
 it('allows a main edit video plus reference video',async()=>{expect((await fixture()(input({mode:'edit'},[ref('video','reference_video',5000),ref('video','reference_video',5000)]))).diagnostics).toEqual([])})
 it('rejects adaptive text and respects frame-specific adaptive policy',async()=>{expect((await fixture()(input({aspectRatio:'adaptive'}))).diagnostics).toContainEqual(expect.objectContaining({code:'storyboard_parameter_invalid'}));expect((await fixture({adaptive:false})(input({mode:'first_frame',aspectRatio:'adaptive'},[ref('image','first_frame')]))).diagnostics).toContainEqual(expect.objectContaining({code:'storyboard_parameter_invalid'}));expect((await fixture()(input({mode:'first_frame',aspectRatio:'adaptive'},[ref('image','first_frame')]))).diagnostics).toEqual([])})
 it('honors source-following operation ratio and fixed duration',async()=>{const validate=fixture(),refs=[ref('video')];expect((await validate(input({mode:'edit',aspectRatio:'adaptive',durationSeconds:-1},refs))).diagnostics).toEqual([]);expect((await validate(input({mode:'edit',aspectRatio:'16:9'},refs))).diagnostics).toContainEqual(expect.objectContaining({code:'storyboard_parameter_invalid'}));expect((await validate(input({mode:'edit',durationSeconds:5},refs))).diagnostics).toContainEqual(expect.objectContaining({code:'storyboard_parameter_invalid'}))})
 it('never silently drops a prompt for a promptless operation',async()=>{const validate=fixture({promptless:true});expect((await validate(input({},[],''))).diagnostics).toEqual([]);expect((await validate(input({}))).diagnostics).toContainEqual(expect.objectContaining({code:'storyboard_prompt_unsupported'}))})
})
