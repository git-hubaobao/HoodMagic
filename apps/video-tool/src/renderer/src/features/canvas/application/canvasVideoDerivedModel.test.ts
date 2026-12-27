import { expect, it } from 'vitest'
import type { ProviderRuntimeCatalogPublicDto } from '../../../../../shared/video'
import { canvasVideoDerivedModel } from './canvasVideoDerivedModel'

const catalog = (ids: string[], selected?: string): ProviderRuntimeCatalogPublicDto => ({
  schemaVersion:1, retiredModels:[], defaults:selected?{video:selected}:{},
  models:ids.map(id=>({modelConfigId:id,mediaKind:'video',display:{groupLabel:id,modelLabel:'Seedance'},readiness:'ready',surfaces:{chat:'ready',canvas:'ready'},capabilities:{operations:{reference:'ready',edit:'ready'},annotationEditing:id!=='unsupported',supportedResolutions:['720p'],supportedRatios:['adaptive'],durationMin:4,durationMax:15,allowSmartDuration:true,supportsAudio:true,supportsWebSearch:false,supportsLastFrame:false,supportsOmniReference:true,supportsFirstFrame:true,supportsFirstLastFrame:true}})),
})
it('selects current, explicit default, or sole qualified model without arbitrary cross-connection choice',()=>{
  expect(canvasVideoDerivedModel(catalog(['one','two'],'two'),'annotation','one')?.model.modelConfigId).toBe('one')
  expect(canvasVideoDerivedModel(catalog(['one','two'],'two'),'annotation','unsupported')?.model.modelConfigId).toBe('two')
  expect(canvasVideoDerivedModel(catalog(['unsupported','one']),'annotation')?.model.modelConfigId).toBe('one')
  expect(canvasVideoDerivedModel(catalog(['one','two']),'annotation')).toBeUndefined()
  expect(canvasVideoDerivedModel(catalog(['unsupported'],'unsupported'),'annotation')).toBeUndefined()
})

it('refuses extension even with a historical ready flag and no product reference projection', () => {
  const input = catalog(['annotation-only', 'extension', 'unintegrated'], 'annotation-only')
  const enhanced = {...input, models: input.models.map(model => ({...model, capabilities: {...model.capabilities, annotationEditing: false, supportsOmniReference: false, operations: {extend: model.modelConfigId === 'extension' ? 'ready' : model.modelConfigId === 'unintegrated' ? 'unintegrated' : 'unsupported'}}}))} as ProviderRuntimeCatalogPublicDto
  expect(enhanced.models[1]?.capabilities).toMatchObject({operations:{extend:'ready'}})
  expect(canvasVideoDerivedModel(enhanced, 'extend', 'annotation-only')).toBeUndefined()
  expect(canvasVideoDerivedModel(enhanced, 'annotation')).toBeUndefined()
  expect(canvasVideoDerivedModel({...enhanced, models: enhanced.models.filter(model => model.modelConfigId !== 'extension')}, 'extend')).toBeUndefined()
})
