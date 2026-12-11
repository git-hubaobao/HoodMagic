import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { recordProviderResourceUsage } from './ProviderResourceUsage'
import { installAuxiliaryUsageWriter } from './AuxiliaryUsage'
import type { CanonicalUsageObservation } from './CanonicalUsageStoreContracts'
const folders:string[]=[]
afterEach(async()=>{await Promise.all(folders.splice(0).map(path=>rm(path,{recursive:true,force:true})))})
const input={id:'fixture-receipt',operation:'kling_element_create' as const,connectionId:'connection',modelConfigId:'model',acceptedAt:'2026-10-16T16:00:00.000Z',observedAt:'2026-10-16T16:00:00.000Z',sequence:1,status:'submission_unknown' as const}
it('durably retains unknown resource acceptance when the canonical publisher is unavailable',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'resource-usage-'));folders.push(dir)
 await recordProviderResourceUsage(dir,input)
 const names=await readdir(join(dir,'canonical-usage','receipts'))
 expect(names).toHaveLength(1)
 const record=JSON.parse(await readFile(join(dir,'canonical-usage','receipts',names[0]!),'utf8')).record
 expect(record).toMatchObject({operation:'kling_element_create',mediaKind:'image',status:'submission_unknown',sourceAvailability:'unresolved',metrics:[{value:null,completeness:'unknown'}]})
 expect(JSON.stringify(record)).not.toMatch(/apiKey|baseUrl|element_id|sourceContentIdentity/)
})
it('keeps stable per-operation attempt identity and explicit media service for successful updates',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'resource-usage-'));folders.push(dir)
 const receipts:CanonicalUsageObservation[]=[]
 const dispose=installAuxiliaryUsageWriter(async value=>{receipts.push(value);return value.record})
 try {
  await recordProviderResourceUsage(dir,input)
  await recordProviderResourceUsage(dir,{...input,sequence:2,status:'succeeded'})
  await recordProviderResourceUsage(dir,{...input,operation:'animate_anyone_template_create'})
  expect(receipts[0]?.record.attemptId).toBe(receipts[1]?.record.attemptId)
  expect(receipts[1]?.record.observationSequence).toBe(2)
  expect(receipts[2]?.record).toMatchObject({mediaKind:'video',providerId:'bailian',operation:'animate_anyone_template_create'})
  expect(await readdir(join(dir,'canonical-usage','receipts'))).toEqual([])
 } finally {dispose()}
})

it('records reported grounded-image tokens with service identity but no grounded content',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'resource-usage-'));folders.push(dir)
 const receipts:CanonicalUsageObservation[]=[]
 const dispose=installAuxiliaryUsageWriter(async value=>{receipts.push(value);return value.record})
 try{
  await recordProviderResourceUsage(dir,{...input,operation:'google_grounded_image_generate',status:'succeeded',reportedTokens:{input:4,output:8,total:12}})
  expect(receipts[0]?.record).toMatchObject({providerId:'google',mediaKind:'image',operation:'google_grounded_image_generate',metrics:[{name:'input_tokens',value:4,completeness:'complete'},{name:'output_tokens',value:8,completeness:'complete'},{name:'total_tokens',value:12,completeness:'complete'}]})
  expect(JSON.stringify(receipts[0])).not.toMatch(/prompt|suggestionsHtml|imageDataUrl|apiKey|baseUrl/)
 }finally{dispose()}
})
