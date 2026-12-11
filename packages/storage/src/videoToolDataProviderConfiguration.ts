import { reconcileProviderConfigurationV5Defaults } from './mediaCatalogDefaults'
import { type JsonValue, migrateProviderConfigurationV4ToV5, type V5ProviderCatalog } from './providerConfigurationV5'
import { isEmptyProviderModelDiscoveryV1, sanitizeProviderModelDiscoveryV1 } from './providerModelDiscoveryV1'
import type { VideoToolData } from './schema/types'
import { createDefaultProviderConfigurationV5 } from './videoToolDataDefaults'

const mediaCatalogDefaultsFromSettings = (settings: VideoToolData['settings']) => ({
  ...(settings.defaultTextModelId ? { defaultTextModelId: settings.defaultTextModelId } : {}),
  ...(settings.defaultImageModelId ? { defaultImageModelId: settings.defaultImageModelId } : {}),
  ...(settings.defaultVideoModelId ? { defaultVideoModelId: settings.defaultVideoModelId } : {}),
  ...(settings.defaultAudioModelId ? { defaultAudioModelId: settings.defaultAudioModelId } : {}),
})

const canonicalizeEndpointConfig = (
  connection: V5ProviderCatalog['providerConnections'][number],
): V5ProviderCatalog['providerConnections'][number]['endpointConfig'] => {
  if (connection.endpointSchemaId === 'endpoint.volcengine-seed-audio.v1') return {}
  if (
    connection.endpointSchemaId === 'endpoint.volcengine-ark.v1' &&
    typeof connection.endpointConfig.region !== 'string'
  ) {
    return { region: 'cn-beijing' }
  }
  return { ...connection.endpointConfig }
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const boundedInteger = (value: unknown, minimum: number, maximum: number, fallback: number): number =>
  typeof value === 'number' && Number.isSafeInteger(value) ? Math.max(minimum, Math.min(maximum, value)) : fallback

const allowedStringArray = (value: unknown, allowed: ReadonlySet<string>): readonly string[] | undefined => {
  if (!Array.isArray(value)) return undefined
  const normalized = [...new Set(value.filter((item): item is string => typeof item === 'string' && allowed.has(item)))]
  return normalized.length > 0 ? normalized : undefined
}

const canonicalizeVideoCapabilities = (
  capabilities: Readonly<Record<string, JsonValue>>,
): Readonly<Record<string, JsonValue>> => {
  const resolutions = allowedStringArray(
    capabilities.supportedResolutions,
    new Set(['480p', '720p', '768p', '1080p', '2k', '4k']),
  )
  const ratios = allowedStringArray(
    capabilities.supportedRatios,
    new Set(['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9']),
  )
  const durationMin = boundedInteger(capabilities.durationMin, 1, 60, 1)
  const durationMax = Math.max(durationMin, boundedInteger(capabilities.durationMax, 1, 60, durationMin))
  const allowSmartDuration =
    typeof capabilities.allowSmartDuration === 'boolean' ? capabilities.allowSmartDuration : undefined
  return {
    ...(resolutions ? { supportedResolutions: resolutions } : {}),
    ...(ratios ? { supportedRatios: ratios } : {}),
    durationMin,
    durationMax,
    ...(allowSmartDuration === undefined ? {} : { allowSmartDuration }),
    ...Object.fromEntries(
      ['supportsSeed', 'supportsWatermark', 'supportsCameraFixed', 'supportsEdit', 'supportsExtend',
        'supportsTextToVideo', 'supportsAvatar', 'supportsLipSync', 'supportsMotionControl'].flatMap((key) =>
        typeof capabilities[key] === 'boolean' ? [[key, capabilities[key]]] : [],
      ),
    ),
    ...(Number.isSafeInteger(capabilities.videoCapabilityRevision) && Number(capabilities.videoCapabilityRevision) > 0
      ? { videoCapabilityRevision: capabilities.videoCapabilityRevision }
      : {}),
    ...(typeof capabilities.supportsAudio === 'boolean' ? { supportsAudio: capabilities.supportsAudio } : {}),
    ...(typeof capabilities.supportsWebSearch === 'boolean'
      ? { supportsWebSearch: capabilities.supportsWebSearch }
      : {}),
    ...(typeof capabilities.supportsLastFrame === 'boolean'
      ? { supportsLastFrame: capabilities.supportsLastFrame }
      : {}),
    ...(typeof capabilities.supportsOmniReference === 'boolean'
      ? { supportsOmniReference: capabilities.supportsOmniReference }
      : {}),
    ...(typeof capabilities.supportsFirstFrame === 'boolean'
      ? { supportsFirstFrame: capabilities.supportsFirstFrame }
      : {}),
    ...(typeof capabilities.supportsFirstLastFrame === 'boolean'
      ? { supportsFirstLastFrame: capabilities.supportsFirstLastFrame }
      : {}),
  }
}

const canonicalizeAudioCapabilities = (
  capabilities: Readonly<Record<string, JsonValue>>,
): Readonly<Record<string, JsonValue>> => {
  const legacyReferencePolicy = isRecord(capabilities.referencePolicy) ? capabilities.referencePolicy : {}
  const legacyMaxByMedia = isRecord(legacyReferencePolicy.maxByMedia) ? legacyReferencePolicy.maxByMedia : {}
  return {
    operation: 'audio_generation',
    maxInputChars: boundedInteger(capabilities.maxInputChars, 1, 3_000, 3_000),
    maxOutputDurationSeconds: boundedInteger(capabilities.maxOutputDurationSeconds, 1, 120, 120),
    maxImageReferences: boundedInteger(capabilities.maxImageReferences ?? legacyMaxByMedia.image, 0, 1, 0),
    maxAudioReferences: boundedInteger(capabilities.maxAudioReferences ?? legacyMaxByMedia.audio, 0, 3, 0),
    allowsMixedReferences:
      typeof capabilities.allowsMixedReferences === 'boolean'
        ? capabilities.allowsMixedReferences
        : legacyReferencePolicy.allowsMixedMedia === true,
  }
}

const canonicalizeCapabilityValues = (
  model: V5ProviderCatalog['mediaModelConfigs'][number],
): Readonly<Record<string, JsonValue>> => {
  if (
    model.capabilitySchemaId === 'capability.volcengine.seedance.v1' ||
    model.capabilitySchemaId === 'capability.hoodmagic.seedance.v1'
  ) {
    return canonicalizeVideoCapabilities(model.capabilityValues)
  }
  if (model.capabilitySchemaId === 'capability.volcengine.seed-audio.v1') {
    return canonicalizeAudioCapabilities(model.capabilityValues)
  }
  return structuredClone(model.capabilityValues) as Readonly<Record<string, JsonValue>>
}


const canonicalizeMediaModel = (model: V5ProviderCatalog['mediaModelConfigs'][number]): V5ProviderCatalog['mediaModelConfigs'][number] => {
  const capabilityValues = canonicalizeCapabilityValues(model)
  const raw = model.capabilityValues
  // The reviewed revision-two snapshots and the revision-three codec loss must
  // be recognized from raw evidence. A codec cleanup must never turn a custom
  // or malformed snapshot into a trusted historical one. This sticky marker is
  // denial-only metadata; it grants no capability and is never projected out.
  const targetRevisionTwo = raw.videoCapabilityRevision === 2 &&
    ['doubao-seedance-1-5-Pro-251215', 'doubao-seedance-2-5-260628'].includes(model.upstreamModel)
  const missingRevisionThreeFlags = raw.videoCapabilityRevision === 3 &&
    !Object.hasOwn(capabilityValues, 'supportsEdit') && !Object.hasOwn(capabilityValues, 'supportsExtend')
  const blocked = model.arkRevision3RepairBlocked === true ||
    (model.capabilitySchemaId === 'capability.volcengine.seedance.v1' &&
      (targetRevisionTwo || missingRevisionThreeFlags) &&
      (Object.keys(raw).length !== Object.keys(capabilityValues).length ||
        Object.entries(raw).some(([key, value]) => JSON.stringify(capabilityValues[key]) !== JSON.stringify(value))))
  return { ...model, capabilityValues, ...(blocked ? { arkRevision3RepairBlocked: true as const } : {}) }
}

const canonicalizeProviderConfigurationV5 = (catalog: V5ProviderCatalog): V5ProviderCatalog => ({
  version: 5,
  providerProfiles: catalog.providerProfiles.map((profile) => ({ ...profile })),
  providerConnections: catalog.providerConnections.map((connection) => ({
    ...connection,
    endpointConfig: canonicalizeEndpointConfig(connection),
  })),
  mediaModelConfigs: catalog.mediaModelConfigs.map(canonicalizeMediaModel),
  retiredModelBindings: catalog.retiredModelBindings.map((binding) => ({ ...binding, retiredAtDataVersion: 5 })),
  defaults: reconcileProviderConfigurationV5Defaults(catalog),
})

const isEmptyProviderConfigurationV5 = (catalog: V5ProviderCatalog): boolean =>
  catalog.providerProfiles.length === 0 &&
  catalog.providerConnections.length === 0 &&
  catalog.mediaModelConfigs.length === 0 &&
  catalog.retiredModelBindings.length === 0 &&
  Object.keys(catalog.defaults).length === 0

const migrateV4ProviderConfiguration = (
  record: Record<string, unknown>,
  settings: VideoToolData['settings'],
): V5ProviderCatalog =>
  canonicalizeProviderConfigurationV5(
    migrateProviderConfigurationV4ToV5({
      version: 4,
      settings: mediaCatalogDefaultsFromSettings(settings),
      mediaProviderProfiles: Array.isArray(record.mediaProviderProfiles) ? record.mediaProviderProfiles : [],
    }).mainOnly.catalog,
  )

export const sanitizeProviderConfigurationV5 = (
  record: Record<string, unknown>,
  version: number,
  settings: VideoToolData['settings'],
): V5ProviderCatalog => {
  if (Object.hasOwn(record, 'providerConfigurationV5')) {
    const providerConfigurationV5 = canonicalizeProviderConfigurationV5(
      migrateProviderConfigurationV4ToV5(record.providerConfigurationV5).mainOnly.catalog,
    )
    if (
      version === 4 &&
      isEmptyProviderConfigurationV5(providerConfigurationV5) &&
      Array.isArray(record.mediaProviderProfiles) &&
      record.mediaProviderProfiles.length > 0
    ) {
      return migrateV4ProviderConfiguration(record, settings)
    }
    return providerConfigurationV5
  }
  return version === 4 ? migrateV4ProviderConfiguration(record, settings) : createDefaultProviderConfigurationV5()
}

export const sanitizeProviderModelDiscovery = sanitizeProviderModelDiscoveryV1
export const isEmptyProviderModelDiscovery = isEmptyProviderModelDiscoveryV1
