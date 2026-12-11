import { describe, expect, it, vi } from 'vitest'
import { buildVolcengineSeedanceRequestBody } from '@hoodmagic/provider-adapters'
import { parseVideoOperationParameters, validateAssetSourceUrl, type VideoGenerationRequest } from '@hoodmagic/video-core'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import { resolveOfficialPortraitReferences } from './OfficialPortraitReferences'
import { safeVideoGenerationTransportUrl } from './VideoGenerationReferenceTransport'
const selection = {kind:'official_registration', registrationId:'registration-one', mediaKind:'image', role:'reference_image'} as const
const binding = {providerDefinitionId:'volcengine',adapterId:'volcengine.seedance',upstreamModel:'doubao-seedance-2-5-260628',providerConnectionId:'inference-one'} as MainOnlyResolvedProviderRuntimeBinding
const facts = {mimeType:'image/png',sizeBytes:1024,width:512,height:512}
const verified = () => ({ registrationId:'registration-one',assetId:'asset-official-one',contentIdentity:`sha256:${'a'.repeat(64)}`,scope:{connectionId:'inference-one',managementScope:'management-one',projectName:'default',region:'cn-beijing'},verifiedAt:'2026-10-28T00:00:00Z',mediaFacts:facts })
const request = (): VideoGenerationRequest => ({provider:'volcengine',model:binding.upstreamModel,modelConfigId:'model-one',mode:'reference',prompt:'A person waves.',content:[{type:'text',text:'A person waves.'}],officialRegistrations:[selection],resolution:'720p',ratio:'16:9',duration:5,generateAudio:false})
describe('official portrait typed Main boundary', () => {
  it('serializes an asset URI only in the official adapter after Main resolution', async () => {
    const resolve = vi.fn(async () => verified())
    const references = await resolveOfficialPortraitReferences([selection],binding,'reference',5,resolve)
    expect(resolve).toHaveBeenCalledWith('registration-one',binding,selection)
    const body = buildVolcengineSeedanceRequestBody({...request(),officialAssetReferences:references})
    expect(body.content).toContainEqual({type:'image_url',image_url:{url:'asset://asset-official-one'},role:'reference_image'})
    expect(safeVideoGenerationTransportUrl('asset://asset-official-one')).toBeUndefined()
    expect(validateAssetSourceUrl('asset://asset-official-one').ok).toBe(false)
    expect(JSON.stringify(body)).not.toMatch(/management-one|inference-one|registration-one/)
  })
  it('does not infer permission from a selected registration or dispatch to another provider', async () => {
    const resolve = vi.fn(async () => verified())
    await expect(resolveOfficialPortraitReferences([selection],{...binding,providerDefinitionId:'third-party-compatible'},'reference',5,resolve)).rejects.toThrow()
    expect(resolve).not.toHaveBeenCalled()
    await expect(resolveOfficialPortraitReferences([selection],binding,'reference',5,undefined)).rejects.toThrow()
    expect(() => buildVolcengineSeedanceRequestBody(request())).toThrow('verified by Main')
  })
  it('preserves verifier denial and refuses missing facts or a different content identity', async () => {
    await expect(resolveOfficialPortraitReferences([selection],binding,'reference',5,async()=>{throw new Error('ark_portrait_account_unverified')})).rejects.toThrow('account_unverified')
    await expect(resolveOfficialPortraitReferences([selection],binding,'reference',5,async()=>({...verified(),contentIdentity:'unknown'}))).rejects.toThrow('identity_changed')
    await expect(resolveOfficialPortraitReferences([selection],binding,'reference',5,async()=>({...verified(),mediaFacts:{mimeType:'image/png',sizeBytes:1024}}))).rejects.toThrow()
  })
  it('rejects forged fields, duplicate IDs and mismatched roles in portable selections', () => {
    expect(parseVideoOperationParameters({officialRegistrations:[selection]})).toEqual({officialRegistrations:[selection]})
    for (const refs of [[{...selection,assetId:'forged'}],[selection,selection],[{...selection,role:'reference_video'}]]) expect(parseVideoOperationParameters({officialRegistrations:refs})).toBeUndefined()
  })
  it('rejects changed account scope, unchecked variants and proof substitution', async () => {
    for (const field of [{scope:{...verified().scope,connectionId:'another-account'}},{assetId:'foreign-id'}, {verifiedAt:'unknown'}]) {
      await expect(resolveOfficialPortraitReferences([selection],binding,'reference',5,async()=>({...verified(),...field}))).rejects.toThrow('identity_changed')
    }
    await expect(resolveOfficialPortraitReferences([selection],{...binding,upstreamModel:'doubao-seedance-2-0-fast-260128'},'reference',5,async()=>verified())).rejects.toThrow('当前模型')
    const refs = await resolveOfficialPortraitReferences([selection],binding,'reference',5,async()=>verified())
    expect(() => buildVolcengineSeedanceRequestBody({...request(),officialAssetReferences:refs.map(ref=>({...ref,registrationId:'another-registration'}))})).toThrow('verified by Main')
  })
})
