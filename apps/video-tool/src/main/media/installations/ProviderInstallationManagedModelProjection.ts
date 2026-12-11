import { createHash } from 'node:crypto'

import { isProviderModelDiscoveryRemoved, type ProviderModelDiscoveryV1 } from '@hoodmagic/storage'
import { audioIntentForAdapter, isAudioAdapterId } from '../../features/generation/audio/AudioProviderAdapter'

import type { ManagedProviderModelPublicDto } from '../../../shared/providerInstallationContracts'
import type {
  ProviderCapabilityManifestPublicDto,
  ProviderConfigurationV5RuntimeCatalogPublicDto,
} from '../mediaConfigurationV5Contracts'
import { toProviderInstallationPublicId } from './ProviderInstallationProjection'

type ManagedModelAvailability = ManagedProviderModelPublicDto['availability']
type ManagedModelCatalogSource = ManagedProviderModelPublicDto['catalogSource']
type DiscoveryOnlyModelIdentity = Pick<
  ProviderModelDiscoveryV1['models'][number],
  'providerInstallationId' | 'providerConnectionId' | 'adapterId' | 'contractVersion' | 'upstreamModel'
>

/**
 * A discovery-only row has no persisted model-config ID. Its public identity
 * must therefore include the complete discovery identity so two connections
 * exposing the same upstream model cannot collide.
 */
export const discoveryOnlyModelId = (identity: DiscoveryOnlyModelIdentity): string =>
  `discovery_${createHash('sha256')
    .update(
      JSON.stringify([
        'provider-model-discovery-v1',
        identity.providerInstallationId,
        identity.providerConnectionId,
        identity.adapterId,
        identity.contractVersion,
        identity.upstreamModel,
      ]),
    )
    .digest('hex')
    .slice(0, 32)}`

const defaultModelIdFor = (
  catalog: ProviderConfigurationV5RuntimeCatalogPublicDto,
  model: ProviderConfigurationV5RuntimeCatalogPublicDto['mediaModelConfigs'][number],
): string | undefined =>
  model.mediaKind === 'text'
    ? catalog.defaults.defaultTextModelId
    : model.mediaKind === 'image'
      ? catalog.defaults.defaultImageModelId
      : model.mediaKind === 'video'
        ? catalog.defaults.defaultVideoModelId
        : isAudioAdapterId(model.adapterId)
          ? (catalog.defaults[
              audioIntentForAdapter(model.adapterId) === 'speech' ? 'defaultSpeechModelId'
                : audioIntentForAdapter(model.adapterId) === 'video_to_sound' ? 'defaultVideoToSoundModelId'
                : audioIntentForAdapter(model.adapterId) === 'text_to_sound' ? 'defaultTextToSoundModelId'
                : 'defaultMusicModelId'
            ] ?? catalog.defaults.defaultAudioModelId)
          : undefined

export const projectManagedProviderModels = (
  catalog: ProviderConfigurationV5RuntimeCatalogPublicDto,
  manifest: ProviderCapabilityManifestPublicDto,
  discovery: ProviderModelDiscoveryV1 | undefined,
): readonly ManagedProviderModelPublicDto[] => {
  const profileIdByConnectionId = new Map(
    catalog.providerConnections.map((connection) => [connection.id, connection.providerProfileId] as const),
  )
  const managedModelIds = new Set(catalog.mediaModelConfigs.map((model) => model.id))
  const discoveryByModelConfigId = new Map(
    (discovery?.models ?? [])
      .filter((record) => record.modelConfigId !== undefined)
      .map((record) => [record.modelConfigId as string, record] as const),
  )
  const managed: readonly ManagedProviderModelPublicDto[] = catalog.mediaModelConfigs.flatMap((model) => {
    const providerInstallationId = profileIdByConnectionId.get(model.providerConnectionId)
    if (!providerInstallationId) return []
    const discoveryRecord = discoveryByModelConfigId.get(model.id)
    const removed =
      discovery !== undefined &&
      isProviderModelDiscoveryRemoved(discovery, {
        providerInstallationId: toProviderInstallationPublicId(providerInstallationId),
        providerConnectionId: model.providerConnectionId,
        adapterId: model.adapterId,
        contractVersion: model.contractVersion,
        upstreamModel: model.upstreamModel,
      })
    const availability: ManagedModelAvailability = removed
      ? 'disabled'
      : model.buildStatus.state === 'retired'
        ? 'retired'
        : !model.enabled
          ? 'disabled'
          : model.runtimeReadiness.state === 'ready'
            ? 'available'
            : model.runtimeReadiness.reasonCode === 'model_support_descriptor_missing' ||
                model.runtimeReadiness.reasonCode === 'model_support_evidence_missing' ||
                model.runtimeReadiness.reasonCode === 'model_support_evidence_conflict' ||
                model.runtimeReadiness.reasonCode === 'official_video_service_required'
              ? 'not_supported'
              : 'missing_configuration'
    const catalogSource: ManagedModelCatalogSource =
      model.catalogSource ??
      (discoveryRecord?.strategy === 'remote'
        ? 'remote'
        : discoveryRecord?.strategy === 'hybrid'
          ? 'hybrid'
          : discoveryRecord?.strategy === 'builtin'
            ? 'builtin'
            : 'manual')
    return [
      {
        id: model.id,
        providerInstallationId: toProviderInstallationPublicId(providerInstallationId),
        mediaKind: model.mediaKind,
        ...(model.textInputPolicy ? { textInputPolicy: model.textInputPolicy } : {}),
        ...(model.textCompatibility ? { textCompatibility: model.textCompatibility } : {}),
        ...(model.mediaKind === 'audio' && isAudioAdapterId(model.adapterId)
          ? { audioIntent: audioIntentForAdapter(model.adapterId) } : {}),
        displayName: model.label,
        upstreamModel: model.upstreamModel,
        enabled: removed ? false : model.enabled,
        runtimeReadiness: model.runtimeReadiness.state,
        availability,
        catalogSource,
        supportState:
          model.buildStatus.state === 'supported' && availability !== 'not_supported' ? 'supported' : 'unsupported',
        ...(model.runtimeReadiness.state === 'unavailable' ? { reasonCode: model.runtimeReadiness.reasonCode } : {}),
        surfaces: (['chat', 'canvas'] as const).filter(
          (surface) => model.surfaceAvailability?.[surface].state === 'ready',
        ),
        lifecycle: removed ? 'removed' : 'managed',
        isDefault: !removed && defaultModelIdFor(catalog, model) === model.id,
      },
    ]
  })
  const discoveredOnly: readonly ManagedProviderModelPublicDto[] = (discovery?.models ?? []).flatMap((record) => {
    if (record.modelConfigId !== undefined && managedModelIds.has(record.modelConfigId)) return []
    const removed =
      discovery !== undefined &&
      isProviderModelDiscoveryRemoved(discovery, {
        providerInstallationId: record.providerInstallationId,
        providerConnectionId: record.providerConnectionId,
        adapterId: record.adapterId,
        contractVersion: record.contractVersion,
        upstreamModel: record.upstreamModel,
      })
    if (!removed && (record.supported || record.modelConfigId !== undefined)) return []
    const resolvedMediaKind = manifest.adapters.find(
      (adapter) => adapter.adapterId === record.adapterId && adapter.contractVersion === record.contractVersion,
    )?.mediaKind
    const mediaKind = resolvedMediaKind ?? 'unclassified'
    const availability: ManagedModelAvailability = removed
      ? 'disabled'
      : record.remoteState === 'withdrawn'
        ? 'withdrawn'
        : 'not_supported'
    return [
      {
        id: record.modelConfigId ?? discoveryOnlyModelId(record),
        providerInstallationId: record.providerInstallationId,
        mediaKind,
        displayName: record.displayLabel,
        upstreamModel: record.upstreamModel,
        enabled: false,
        runtimeReadiness: 'unavailable',
        availability,
        catalogSource: record.strategy === 'remote' ? 'remote' : record.strategy === 'hybrid' ? 'hybrid' : 'builtin',
        supportState: record.supported ? 'supported' : resolvedMediaKind ? 'unsupported' : 'unclassified',
        lifecycle: removed ? 'removed' : 'candidate',
        isDefault: false,
      },
    ]
  })
  const retired: readonly ManagedProviderModelPublicDto[] = catalog.retiredModelBindings.map((binding) => ({
    id: binding.modelConfigId,
    providerInstallationId: 'retired',
    mediaKind: binding.mediaKind,
    displayName: binding.label,
    upstreamModel: binding.label,
    enabled: false,
    runtimeReadiness: 'unavailable',
    availability: 'retired',
    catalogSource: 'manual',
    supportState: 'unsupported',
    lifecycle: 'managed',
    isDefault: false,
  }))
  return [...managed, ...discoveredOnly, ...retired].sort((left, right) =>
    left.displayName.localeCompare(right.displayName),
  )
}
