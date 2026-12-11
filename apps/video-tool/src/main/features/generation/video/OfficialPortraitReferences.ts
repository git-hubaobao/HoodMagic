import type { OfficialAssetReference, OfficialRegistrationReference } from '@hoodmagic/video-core'
import { parseVideoOperationParameters } from '@hoodmagic/video-core'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import type { VideoInputMediaFacts } from '../../../assets/VideoInputMediaFacts'
import { assertVideoModelMediaFacts, assertVideoReferenceDurations } from './VideoModelMediaFacts'

export type OfficialPortraitResolver = (registrationId: string, binding: MainOnlyResolvedProviderRuntimeBinding,
  expected: Pick<OfficialRegistrationReference, 'mediaKind' | 'role'>) => Promise<Omit<OfficialAssetReference, 'kind' | 'role' | 'mediaKind'> & { mediaFacts: VideoInputMediaFacts }>

export async function resolveOfficialPortraitReferences(
  references: readonly OfficialRegistrationReference[] | undefined,
  binding: MainOnlyResolvedProviderRuntimeBinding, mode: string, duration: number,
  resolve: OfficialPortraitResolver | undefined,
): Promise<readonly OfficialAssetReference[]> {
  if (!references?.length) return []
  if (!parseVideoOperationParameters({ officialRegistrations: references }))
    throw new Error('ark_portrait_invalid_input')
  if (!resolve || binding.providerDefinitionId !== 'volcengine' || binding.adapterId !== 'volcengine.seedance' || mode !== 'reference' ||
      !['doubao-seedance-2-0-260128', 'doubao-seedance-2-5-260628'].includes(binding.upstreamModel))
    throw Object.assign(new Error('当前模型不支持官方人像引用。'), { code: 'ark_portrait_model_unsupported' })
  const resolved = await Promise.all(references.map(async reference => {
    const verified = await resolve(reference.registrationId, binding, reference)
    if (verified.registrationId !== reference.registrationId || !/^sha256:[a-f0-9]{64}$/u.test(verified.contentIdentity) ||
        !/^asset-[A-Za-z0-9_-]+$/u.test(verified.assetId) || verified.scope.connectionId !== binding.providerConnectionId ||
        verified.scope.region !== 'cn-beijing' || !verified.scope.managementScope || !verified.scope.projectName ||
        !Number.isFinite(Date.parse(verified.verifiedAt)))
      throw new Error('ark_portrait_identity_changed')
    assertVideoModelMediaFacts(verified.mediaFacts, reference.mediaKind, binding.upstreamModel)
    return { reference, verified }
  }))
  assertVideoReferenceDurations(resolved.map(({reference,verified}) => ({kind:reference.mediaKind,facts:verified.mediaFacts})),binding.upstreamModel,duration)
  return Object.freeze(resolved.map(({reference,verified}) => Object.freeze({
    ...reference, assetId:verified.assetId, registrationId:verified.registrationId, contentIdentity:verified.contentIdentity,
    scope:Object.freeze({...verified.scope}), verifiedAt:verified.verifiedAt, mediaFacts:Object.freeze({...verified.mediaFacts}),
  })))
}
