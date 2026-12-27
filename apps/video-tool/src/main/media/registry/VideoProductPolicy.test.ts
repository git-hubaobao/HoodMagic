import { resolveVideoProductPolicy } from './VideoProductPolicy'
import { describe, expect, it } from 'vitest'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from '../discovery/ModelSupportRegistry'
import { builtInModelPresets } from './builtInProviderPresets'
import { projectVideoOperations } from './videoOperationProjection'

const descriptors = createBuiltInModelSupportDescriptors(builtInModelPresets())
const registry = new ModelSupportRegistry(descriptors)
const excluded = [
  ['bailian', 'wan2.1-vace-plus'], ['bailian', 'wan2.7-t2v'], ['minimax', 'S2V-01'],
  ['bailian', 'wan2.7-videoedit'], ['volcengine', 'doubao-seedance-1-5-Pro-251215'],
  ['kling', 'kling-3.0-omni'], ['third-party-compatible', 'doubao-seedance-2-5-260628'],
] as const

describe('A0: product admission is narrower than the historical video catalog', () => {
  it.each(excluded)('does not admit %s / %s even with spoofed flags', (providerDefinitionId, upstreamModel) => {
    const descriptor = descriptors.find(d => d.providerDefinitionId === providerDefinitionId && d.upstreamModelIds.includes(upstreamModel))
    if (providerDefinitionId !== 'third-party-compatible') expect(descriptor).toBeDefined()
    const binding = { providerDefinitionId, upstreamModel, adapterId: descriptor?.adapterId ?? 'volcengine.seedance', contractVersion: 1 as const }
    expect(registry.match(binding)).toBeUndefined()
    expect(registry.matchRuntime(binding)).toBeUndefined()
    expect(projectVideoOperations({ ...binding, capabilityValues: { supportsOmniReference: true, supportsEdit: true } }, providerDefinitionId))
      .toMatchObject({ reference: 'unsupported', edit: 'unsupported' })
    // Historical metadata remains decodable. No destructive removal from the preset list.
    if (descriptor) expect(registry.list()).toContainEqual(descriptor)
  })
  it.each(['wan2.7-r2v', 'wan2.6-r2v', 'wan2.6-r2v-flash'])('qualifies %s without requiring text-only or Chat', upstreamModel => {
    const identity = { providerDefinitionId: 'bailian', upstreamModel }
    expect(registry.match(identity)?.requiredSurfaces).toEqual(['canvas'])
    expect(registry.matchRuntime({ ...identity, adapterId: 'volcengine.seedance' })).toBeUndefined()
  })
  it('keeps exact non-video descriptors available', () => {
    for (const mediaKind of ['text', 'image', 'audio'] as const) {
      const descriptor = descriptors.find(d => d.mediaKind === mediaKind && d.providerDefinitionId === 'volcengine')!
      expect(registry.matchRuntime({ ...descriptor, upstreamModel: descriptor.upstreamModelIds[0]! })?.id).toBe(descriptor.id)
    }
  })
})

describe('exact video product endpoint and revision', () => {
  const binding = {providerDefinitionId:'bailian',upstreamModel:'wan2.7-r2v',adapterId:'bailian.wan',contractVersion:1,
    baseUrl:'https://dashscope.aliyuncs.com/api/v1',endpointSchemaId:'endpoint.bailian-wan.v1'}
  it.each([binding.baseUrl,'https://dashscope-intl.aliyuncs.com','https://test.cn-beijing.maas.aliyuncs.com'])('admits %s',baseUrl=>{
    expect(resolveVideoProductPolicy({...binding,baseUrl})).toMatchObject({ok:true,policy:{mixedImageVideo:true,promptOnly:false,sourceEdit:false}})
  })
  it.each([{contractVersion:2},{connectionKind:'custom' as const},{endpointSchemaId:'endpoint.bailian-image.v1'},
    {baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1'}, {baseUrl:'https://dashscope.aliyuncs.com.invalid'},
    {baseUrl:'https://dashscope.aliyuncs.com/?scope=untrusted'}, {baseUrl:'https://user@dashscope.aliyuncs.com'},
    {baseUrl:'http://dashscope.aliyuncs.com'}, {upstreamModel:'wan2.7-r2v-2026-06-12'}, {adapterId:'volcengine.seedance'}])(
    'refuses a substituted binding %j', patch=>expect(resolveVideoProductPolicy({...binding,...patch}).ok).toBe(false))
})
