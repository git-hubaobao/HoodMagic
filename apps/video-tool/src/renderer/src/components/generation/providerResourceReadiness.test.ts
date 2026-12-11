import {describe,expect,it} from 'vitest'
import type {VideoGenerationMode,ProviderResourceReference} from '@hoodmagic/video-core'
import {specializedVideoIssue} from './specializedVideoReadiness'
const ref=(mediaKind:ProviderResourceReference['mediaKind']):ProviderResourceReference=>({kind:'provider_resource',receiptId:'receipt-'+mediaKind,scope:'a'.repeat(64),version:'b'.repeat(64),mediaKind})
describe('scoped account resource readiness',()=>{
 it('fails closed on unsupported model and never silently clears authored references',()=>{
  const value={providerResources:[ref('image')]}
  expect(specializedVideoIssue('reference',value,undefined,false,false)).toBe('resource_unsupported')
  expect(value.providerResources).toHaveLength(1)
  expect(specializedVideoIssue('reference',value,undefined,false,true)).toBeUndefined()
 })
 it('allows all media for reference but only auxiliary image/audio for edit and extend',()=>{
  for(const mode of ['reference','edit','extend'] as const){
   for(const kind of ['image','audio'] as const)expect(specializedVideoIssue(mode,{providerResources:[ref(kind)]},undefined,false,true)).toBeUndefined()
   expect(specializedVideoIssue(mode,{providerResources:[ref('video')]},undefined,false,true)).toBe(mode==='reference'?undefined:'resource_unsupported')
  }
 })
 it('rejects every other operation and keeps ordinary empty resource intent compatible',()=>{
  for(const mode of ['text_only','first_frame','last_frame','first_last_frame','avatar','lip_sync','motion_control'] as VideoGenerationMode[])
   expect(specializedVideoIssue(mode,{providerResources:[ref('image')]},undefined,false,true)).toBe('resource_unsupported')
  expect(specializedVideoIssue('text_only',{providerResources:[]})).toBeUndefined()
 })
})
