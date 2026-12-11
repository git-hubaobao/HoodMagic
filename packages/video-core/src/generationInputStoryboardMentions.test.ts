import { describe, expect, it } from 'vitest'
import { sanitizeGenerationInputSnapshot } from './index'
function fixture() {
  const bindingId='direct:storyboard-slot-1', contentHash='a'.repeat(64), contentIdentity='sha256:'+contentHash
  return {workflowId:'workflow',workflowRevision:1,targetNodeId:'video',outputMediaKind:'video',
    storyboard:{snapshotId:'shot',bookId:'book',rowId:'row',semanticHash:'b'.repeat(64)},
    model:{providerId:'provider',modelId:'model'},
    prompt:{sourceNodeId:'source',contentIdentity:'storyboard:prompt',text:'@图片1',
      dialect:'seedance_at_material',mentions:[{bindingId,mediaKind:'image',ordinal:1,sourceNodeId:'source',contentIdentity,contentHash,bindingMode:'direct'}]},
    references:[{bindingId,bindingMode:'direct',sourceNodeId:'source',sourcePortId:'image',targetPortId:'referenceImages',
      source:{kind:'workbench_content',contentId:'original',snapshotId:'shot',bookId:'book',rowId:'row',ownerNodeId:'video'},
      origin:'storyboard',mediaKind:'image',contentIdentity,contentHash,role:'reference_image',order:0}],
    invocationInputs:[],configuration:{generationMode:'reference'}}
}
describe('Owned storyboard slot mention snapshots',()=>{
 it('preserves stable slots with exact frozen reference facts',()=>{const value=fixture();expect(sanitizeGenerationInputSnapshot(value)).toEqual(value)})
 it.each(['direct:storyboard-','direct:storyboard- slot','direct:storyboard-slot/escape','direct:unknown-slot'])('rejects malformed or unknown binding %s',bindingId=>{
  const value=fixture();value.references[0]!.bindingId=bindingId;value.prompt.mentions[0]!.bindingId=bindingId
  expect(sanitizeGenerationInputSnapshot(value)).toBeUndefined()
 })
 it.each(['bindingMode','sourceNodeId','contentHash','contentIdentity','ordinal'] as const)('rejects mismatched mention %s',key=>{
  const value=fixture();Object.assign(value.prompt.mentions[0]!,{[key]:key==='ordinal'?2:'forged'})
  expect(sanitizeGenerationInputSnapshot(value)).toBeUndefined()
 })
 it.each(['asset','generation_artifact'])('cannot use storyboard slot binding on %s sources',kind=>{
  const value=fixture(),reference=value.references[0]!
  Object.assign(reference,kind==='asset'?{source:{kind,assetId:'asset'},assetId:'asset',origin:'uploaded_asset'}:{source:{kind,runId:'run',artifactId:'artifact'},runId:'run',artifactId:'artifact',origin:'provider_generation'})
  expect(sanitizeGenerationInputSnapshot(value)).toBeUndefined()
 })
 it('keeps ordinary direct Canvas binding validation unchanged',()=>{
  const value=fixture(),reference=value.references[0]!
  Object.assign(reference,{source:{kind:'asset',assetId:'asset'},assetId:'asset',origin:'uploaded_asset',bindingId:'direct:source'})
  value.prompt.mentions[0]!.bindingId='direct:source'
  const {storyboard:_storyboard,...ordinary}=value
  expect(sanitizeGenerationInputSnapshot(ordinary)).toEqual(ordinary)
  reference.bindingId='direct:other';value.prompt.mentions[0]!.bindingId='direct:other'
  expect(sanitizeGenerationInputSnapshot(ordinary)).toBeUndefined()
 })
})
