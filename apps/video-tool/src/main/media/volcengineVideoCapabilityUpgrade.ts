import type { ProviderConfigurationV5Catalog } from './mediaConfigurationV5Contracts'
import { additionalOfficialSeedancePresets, VOLCENGINE_VIDEO_CAPABILITY_REVISION, standardSeedanceValues } from './registry/volcengineVideoContract'
import { getHistoricalSeedanceRevisionTwo } from './volcengineVideoCapabilityHistory'

const legacyValues = {
  supportedResolutions: ['720p'],
  supportedRatios: ['adaptive'],
  durationMin: 5,
  durationMax: 5,
  supportsAudio: false,
  supportsWebSearch: false,
  supportsLastFrame: false,
  supportsOmniReference: true,
  supportsFirstFrame: false,
  supportsFirstLastFrame: false,
}
const same = (actual: unknown, expected: unknown): boolean => JSON.stringify(actual) === JSON.stringify(expected)

const matchesCompleteSnapshot = (actual: Readonly<Record<string, unknown>>, expected: Readonly<Record<string, unknown>>): boolean =>
  Object.keys(actual).length === Object.keys(expected).length &&
  Object.entries(expected).every(([key, value]) => Object.hasOwn(actual, key) && same(actual[key], value))

const hasLegacyV4Identity = (
  profile: ProviderConfigurationV5Catalog['providerProfiles'][number],
  connection: ProviderConfigurationV5Catalog['providerConnections'][number],
): boolean => {
  // migrateV4Catalog produced this exact identity relationship before it had a
  // connectionKind field. Do not infer provenance from an official URL alone.
  const prefix = 'v5-profile:'
  const suffix = ':volcengine'
  if (!profile.id.startsWith(prefix) || !profile.id.endsWith(suffix)) return false
  const sourceId = profile.id.slice(prefix.length, -suffix.length)
  try {
    const decoded = decodeURIComponent(sourceId)
    return decoded.trim().length > 0 && encodeURIComponent(decoded) === sourceId &&
      connection.id === `v5-connection:${sourceId}:volcengine:video-generation`
  } catch { return false }
}


/** Repair only the exact persisted loss from the old Seedance codec, never a custom catalog. */
const isOfficialSeedanceConnection = (
  connection: ProviderConfigurationV5Catalog['providerConnections'][number] | undefined,
): boolean => {
  if (!connection || connection.slotId !== 'video-generation' ||
      connection.endpointSchemaId !== 'endpoint.volcengine-seedance-url.v1' ||
      connection.credentialSchemaId !== 'credential.volcengine-ark.v1' ||
      typeof connection.endpointConfig.baseUrl !== 'string') return false
  try {
    const url = new URL(connection.endpointConfig.baseUrl)
    return url.protocol === 'https:' && url.hostname === 'ark.cn-beijing.volces.com' &&
      !url.port && !url.username && !url.password && !url.search && !url.hash &&
      ['/', '/api/v3', '/api/v3/'].includes(url.pathname)
  } catch { return false }
}

/** Only the exact reviewed old official snapshot is expanded. Frozen task requests are outside this catalog. */
export const upgradeVolcengineVideoCapabilities = (
  catalog: ProviderConfigurationV5Catalog,
): ProviderConfigurationV5Catalog => {
  let changed = false
  const mediaModelConfigs = catalog.mediaModelConfigs.map((model) => {
    const connection = catalog.providerConnections.find((item) => item.id === model.providerConnectionId)
    const profile = catalog.providerProfiles.find((item) => item.id === connection?.providerProfileId)
    if (profile?.providerDefinitionId === 'minimax' && model.adapterId === 'minimax.h3' && model.contractVersion === 1 && model.mediaKind === 'video' && ['MiniMax-H3', 'MiniMax-H3-Max'].includes(model.upstreamModel) && model.capabilityValues.supportsLastFrame === true) {
      changed = true
      return { ...model, capabilityValues: { ...model.capabilityValues, supportsLastFrame: false } }
    }
    const historical = getHistoricalSeedanceRevisionTwo(model.upstreamModel)
    if (historical && model.capabilityValues.videoCapabilityRevision === 2) {
      const exactTemplate = (model.templateVersion === undefined || model.templateVersion === 1) &&
        [historical.presetId, `preset:support.${historical.presetId}`].includes(model.templateId ?? '')
      const reviewedSource = (['builtin', 'hybrid', 'remote'].includes(model.catalogSource ?? '') &&
        (model.templateId === undefined || exactTemplate)) ||
        ((model.catalogSource === 'manual' || model.catalogSource === undefined) && exactTemplate) ||
        // The public official-installation facade persists a reviewed named
        // model as manual without template metadata. Its explicit official
        // kind distinguishes that observed path from an unknown old manual row.
        (model.catalogSource === 'manual' && profile?.connectionKind === 'official' &&
          model.templateId === undefined && model.templateVersion === undefined)
      const legacyIdentity = profile !== undefined && connection !== undefined &&
        model.catalogSource === undefined && model.templateId === undefined && hasLegacyV4Identity(profile, connection)
      // The real V4 retained-protocol target has a fixed official Ark region,
      // not a user URL. Only its complete, deterministic migration shape is
      // evidence here; a generic region-only connection is not sufficient.
      const legacyOfficialConnection = legacyIdentity && connection?.slotId === 'video-generation' &&
        connection.endpointSchemaId === 'endpoint.volcengine-ark.v1' &&
        connection.credentialSchemaId === 'credential.volcengine-ark.v1' &&
        Object.keys(connection.endpointConfig).length === 1 && connection.endpointConfig.region === 'cn-beijing'
      if (profile?.providerDefinitionId !== 'volcengine' ||
          (profile.connectionKind !== 'official' && profile.connectionKind !== undefined) ||
          (!isOfficialSeedanceConnection(connection) && !legacyOfficialConnection) || (!reviewedSource && !legacyIdentity) ||
          model.adapterId !== 'volcengine.seedance' || model.contractVersion !== 1 || model.mediaKind !== 'video' ||
          (model.templateVersion !== undefined && model.templateVersion !== 1) ||
          model.capabilitySchemaId !== 'capability.volcengine.seedance.v1' || model.arkRevision3RepairBlocked === true ||
          !matchesCompleteSnapshot(model.capabilityValues, historical.capabilityValues)) return model
      changed = true
      // A fixed 2 -> 3 hop: keep every prior value and the user's identities,
      // disabled state and defaults. 1.5 never receives 2.0/2.5 operations.
      return { ...model, capabilityValues: { ...model.capabilityValues,
        supportsEdit: historical.supportsEdit, supportsExtend: historical.supportsExtend, videoCapabilityRevision: 3 } }
    }
    // Revision 3 adds reviewed 2.0 edit/extend. Keep the established 2.0 path
    // separate from the two exact historical snapshots above.
    if (model.capabilityValues.videoCapabilityRevision === 2) {
      const exactModel = ['doubao-seedance-2-0-260128', 'doubao-seedance-2-0-fast-260128', 'doubao-seedance-2-0-mini-260615'].includes(model.upstreamModel)
      const reviewedSource = ['builtin', 'hybrid', 'remote'].includes(model.catalogSource ?? '') || model.templateId?.startsWith('preset.volcengine.seedance-2.0') === true || model.templateId?.startsWith('preset:support.preset.volcengine.seedance-2.0') === true
      if (profile?.providerDefinitionId !== 'volcengine' || model.adapterId !== 'volcengine.seedance' || model.contractVersion !== 1 || model.mediaKind !== 'video' || !exactModel || !reviewedSource) return model
      changed = true
      return { ...model, capabilityValues: { ...model.capabilityValues, supportsEdit: true, supportsExtend: true, videoCapabilityRevision: VOLCENGINE_VIDEO_CAPABILITY_REVISION } }
    }
    const reviewedValues = model.upstreamModel === 'doubao-seedance-2-0-260128' ? standardSeedanceValues() : additionalOfficialSeedancePresets().find(item => item.upstreamModel === model.upstreamModel)?.capabilityValues
    if (profile?.providerDefinitionId === 'volcengine' && profile.connectionKind === 'official' &&
        isOfficialSeedanceConnection(connection) && model.adapterId === 'volcengine.seedance' &&
        model.contractVersion === 1 && model.mediaKind === 'video' &&
        model.capabilitySchemaId === 'capability.volcengine.seedance.v1' &&
        model.arkRevision3RepairBlocked !== true &&
        model.capabilityValues.videoCapabilityRevision === VOLCENGINE_VIDEO_CAPABILITY_REVISION &&
        reviewedValues && typeof reviewedValues.supportsEdit === 'boolean' && typeof reviewedValues.supportsExtend === 'boolean' &&
        !Object.hasOwn(model.capabilityValues, 'supportsEdit') && !Object.hasOwn(model.capabilityValues, 'supportsExtend')) {
      const retained = Object.entries(reviewedValues).filter(([key]) => key !== 'supportsEdit' && key !== 'supportsExtend')
      if (Object.keys(model.capabilityValues).length === retained.length &&
          retained.every(([key, value]) => same(model.capabilityValues[key], value))) {
        changed = true
        return { ...model, capabilityValues: { ...model.capabilityValues,
          supportsEdit: reviewedValues.supportsEdit, supportsExtend: reviewedValues.supportsExtend } }
      }
    }
    if (!historical && profile?.providerDefinitionId === 'volcengine' && model.adapterId === 'volcengine.seedance' && model.contractVersion === 1 && model.mediaKind === 'video' && reviewedValues && typeof model.capabilityValues.videoCapabilityRevision === 'number' && model.capabilityValues.videoCapabilityRevision < VOLCENGINE_VIDEO_CAPABILITY_REVISION) {
      changed = true
      return { ...model, capabilityValues: reviewedValues }
    }
    const reviewedTemplate =
      model.templateId === 'preset.volcengine.seedance-2.0.260128.v1' ||
      model.templateId === 'preset:support.preset.volcengine.seedance-2.0.260128.v1'
    if (
      profile?.providerDefinitionId !== 'volcengine' ||
      model.adapterId !== 'volcengine.seedance' ||
      model.contractVersion !== 1 ||
      model.upstreamModel !== 'doubao-seedance-2-0-260128' ||
      model.mediaKind !== 'video' ||
      model.capabilitySchemaId !== 'capability.volcengine.seedance.v1' ||
      (!reviewedTemplate && !['builtin', 'hybrid', 'remote'].includes(model.catalogSource ?? ''))
    )
      return model
    const values = model.capabilityValues
    if (
      Object.keys(values).length !== Object.keys(legacyValues).length ||
      !Object.entries(legacyValues).every(([key, expected]) => same(values[key], expected))
    )
      return model
    changed = true
    return { ...model, capabilityValues: standardSeedanceValues() }
  })
  return changed ? { ...catalog, mediaModelConfigs } : catalog
}
