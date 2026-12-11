import { retiredMoyuAdapterTargets } from './providerConfigurationV5ExpandedTargets'
import {
  isRetiredLegacyProtocol,
  MODEL_PROTOCOL_RETIRED_REASON_CODE,
  retiredLegacyProtocolMediaKinds,
} from './legacy/retired/legacyProtocolParsing'
import {
  type AdapterId,
  activeProviderAdapterTargets,
  activeTargetsByAdapterId,
  type CapabilitySchemaId,
  CONTRACT_VERSION,
  type CredentialSchemaId,
  type EndpointSchemaId,
  fail,
  MAX_IDENTIFIER_LENGTH,
  MAX_LABEL_LENGTH,
  MAX_MODEL_COUNT,
  MAX_PROFILE_COUNT,
  type MediaKind,
  type MediaModelConfig,
  PROVIDER_CONFIGURATION_V5,
  type ProviderConnection,
  type ProviderConnectionSlotId,
  type ProviderDefinitionId,
  type ProviderProfile,
  type V5ProviderCatalog,
} from './providerConfigurationV5Contracts'
import { reconcileProviderConfigurationV5Defaults } from './mediaCatalogDefaults'
import {
  cloneCapabilityValues,
  cloneEndpointConfig,
  readV5Defaults,
  requiredArray,
  requiredBoolean,
  requiredRecord,
  requiredString,
} from './providerConfigurationV5Parsing'
import { isValidProviderUpstreamModel } from './providerModelIdentity'

const isProviderDefinitionId = (value: unknown): value is ProviderDefinitionId =>
  activeProviderAdapterTargets.some(target => target.providerDefinitionId === value) ||
  value === 'third-party-compatible' ||
  value === 'bailian' ||
  value === 'deepseek' ||
  value === 'google' ||
  value === 'openai-compatible' ||
  value === 'volcengine' ||
  value === 'hoodmagic' ||
  value === 'minimax'
const isProviderConnectionSlotId = (value: unknown): value is ProviderConnectionSlotId =>
  activeProviderAdapterTargets.some(target => target.slotId === value) ||
  value === 'text-generation' ||
  value === 'image-generation' ||
  value === 'video-generation' ||
  value === 'audio-generation' ||
  value === 'speech-generation' ||
  value === 'music-generation'
const isEndpointSchemaId = (value: unknown): value is EndpointSchemaId =>
  activeProviderAdapterTargets.some(target => target.endpointSchemaId === value) ||
  value === 'endpoint.bailian-wan.v1' ||
  value === 'endpoint.bailian-audio.v1' ||
  value === 'endpoint.volcengine-seed-tts-url.v1' ||
  value === 'endpoint.google-gemini.v1' ||
  value === 'endpoint.openai-compatible.v1' ||
  value === 'endpoint.volcengine-ark.v1' ||
  value === 'endpoint.volcengine-seedance-url.v1' ||
  value === 'endpoint.volcengine-seed-audio-url.v1' ||
  value === 'endpoint.hoodmagic-seedance.v1' ||
  value === 'endpoint.volcengine-seed-audio.v1' ||
  value === 'endpoint.minimax-h3.v1'
const isCredentialSchemaId = (value: unknown): value is CredentialSchemaId =>
  activeProviderAdapterTargets.some(target => target.credentialSchemaId === value) ||
  value === 'credential.google-api-key.v1' ||
  value === 'credential.openai-bearer.v1' ||
  value === 'credential.volcengine-ark.v1' ||
  value === 'credential.hoodmagic-bearer.v1' ||
  value === 'credential.volcengine-seed-audio.v1' ||
  value === 'credential.minimax-bearer.v1'
const isCapabilitySchemaId = (value: unknown): value is CapabilitySchemaId =>
  activeProviderAdapterTargets.some(target => target.capabilitySchemaId === value) ||
  value === 'capability.bailian.wan.v1' ||
  value === 'capability.bailian.speech-synthesizer.v1' ||
  value === 'capability.bailian.qwen-audio.v1' ||
  value === 'capability.bailian.fun-music.v1' ||
  value === 'capability.minimax.music.v1' ||
  value === 'capability.volcengine.seed-tts.v1' ||
  value === 'capability.minimax.speech.v1' ||
  value === 'capability.google.gemini-images.v1' ||
  value === 'capability.google.gemini-interactions.v1' ||
  value === 'capability.openai.chat-completions.v1' ||
  value === 'capability.openai.images.v1' ||
  value === 'capability.minimax.chat-completions.v1' ||
  value === 'capability.minimax.images.v1' ||
  value === 'capability.minimax.h3.v1' ||
  value === 'capability.volcengine.ark-chat-completions.v1' ||
  value === 'capability.volcengine.ark-images.v1' ||
  value === 'capability.volcengine.seedance.v1' ||
  value === 'capability.hoodmagic.seedance.v1' ||
  value === 'capability.volcengine.seed-audio.v1'
const isAdapterId = (value: unknown): value is AdapterId =>
  activeProviderAdapterTargets.some(target => target.adapterId === value) ||
  value === 'bailian.chat-completions' ||
  value === 'deepseek.chat-completions' ||
  value === 'bailian.wan' ||
  value === 'bailian.speech-synthesizer' ||
  value === 'bailian.qwen-audio' ||
  value === 'bailian.fun-music' ||
  value === 'minimax.music' ||
  value === 'volcengine.seed-tts' ||
  value === 'minimax.speech' ||
  value === 'google.gemini-images' ||
  value === 'google.gemini-interactions' ||
  value === 'openai.chat-completions' ||
  value === 'openai.images' ||
  value === 'minimax.chat-completions' ||
  value === 'minimax.images' ||
  value === 'minimax.h3' ||
  value === 'volcengine.ark-chat-completions' ||
  value === 'volcengine.ark-images' ||
  value === 'volcengine.seedance' ||
  value === 'hoodmagic.seedance' ||
  value === 'volcengine.seed-audio'
const isMediaKind = (value: unknown): value is MediaKind =>
  value === 'text' || value === 'image' || value === 'video' || value === 'audio'

export function assertV5Catalog(value: unknown, allowHistoricalMoyu = false): asserts value is V5ProviderCatalog {
  const record = requiredRecord(value, 'V5 provider catalog')
  if (record.version !== PROVIDER_CONFIGURATION_V5)
    fail('invalid_provider_configuration', 'V5 provider catalog must have version 5')
  const sourceProfiles = requiredArray(
    record.providerProfiles,
    'V5 provider catalog.providerProfiles',
    MAX_PROFILE_COUNT,
    'provider_profile_capacity_exceeded',
  )
  const sourceConnections = requiredArray(
    record.providerConnections,
    'V5 provider catalog.providerConnections',
    MAX_MODEL_COUNT,
  )
  const sourceModels = requiredArray(
    record.mediaModelConfigs, 'V5 provider catalog.mediaModelConfigs', MAX_MODEL_COUNT, 'media_model_capacity_exceeded',
  )
  const sourceRetiredBindings = requiredArray(
    record.retiredModelBindings,
    'V5 provider catalog.retiredModelBindings',
    MAX_MODEL_COUNT,
  )
  const defaults = readV5Defaults(record.defaults, 'V5 provider catalog.defaults')
  const profilesById = new Map<string, ProviderProfile>()
  const connectionsById = new Map<string, ProviderConnection>()
  const modelIds = new Set<string>()
  const retiredModelIds = new Set<string>()
  for (const [index, value] of sourceProfiles.entries()) {
    const field = `V5 provider catalog.providerProfiles[${index}]`
    const profile = requiredRecord(value, field)
    const id = requiredString(profile.id, `${field}.id`, MAX_IDENTIFIER_LENGTH)
    if (profilesById.has(id)) fail('invalid_provider_configuration', `${field}.id duplicates another V5 profile`)
    const providerDefinitionId = profile.providerDefinitionId
    if (!isProviderDefinitionId(providerDefinitionId))
      return fail('invalid_provider_configuration', `${field}.providerDefinitionId is unsupported`)
    if (
      profile.connectionKind !== undefined &&
      profile.connectionKind !== 'official' &&
      profile.connectionKind !== 'custom'
    )
      return fail('invalid_provider_configuration', `${field}.connectionKind is unsupported`)
    profilesById.set(id, {
      ...(profile.connectionKind === undefined ? {} : { connectionKind: profile.connectionKind }),
      id,
      providerDefinitionId,
      name: requiredString(profile.name, `${field}.name`, MAX_LABEL_LENGTH),
      enabled: requiredBoolean(profile.enabled, `${field}.enabled`),
    })
  }
  for (const [index, value] of sourceConnections.entries()) {
    const field = `V5 provider catalog.providerConnections[${index}]`
    const connection = requiredRecord(value, field)
    const id = requiredString(connection.id, `${field}.id`, MAX_IDENTIFIER_LENGTH)
    if (connectionsById.has(id)) fail('invalid_provider_configuration', `${field}.id duplicates another V5 connection`)
    const providerProfileId = requiredString(
      connection.providerProfileId,
      `${field}.providerProfileId`,
      MAX_IDENTIFIER_LENGTH,
    )
    if (!profilesById.has(providerProfileId))
      fail('invalid_provider_configuration', `${field}.providerProfileId is unknown`)
    const slotId = connection.slotId
    const endpointSchemaId = connection.endpointSchemaId
    const credentialSchemaId = connection.credentialSchemaId
    if (!isProviderConnectionSlotId(slotId))
      return fail('invalid_provider_configuration', `${field}.slotId is unsupported`)
    if (!isEndpointSchemaId(endpointSchemaId))
      return fail('invalid_provider_configuration', `${field}.endpointSchemaId is unsupported`)
    if (!isCredentialSchemaId(credentialSchemaId))
      return fail('invalid_provider_configuration', `${field}.credentialSchemaId is unsupported`)
    const profile = profilesById.get(providerProfileId)
    if (
      !activeProviderAdapterTargets.some(
        (target) =>
          target.providerDefinitionId === profile?.providerDefinitionId &&
          target.slotId === slotId &&
          target.endpointSchemaId === endpointSchemaId &&
          target.credentialSchemaId === credentialSchemaId,
      )
    )
      return fail('invalid_provider_configuration', `${field} does not match an active provider connection contract`)
    connectionsById.set(id, {
      id,
      providerProfileId,
      slotId,
      endpointSchemaId,
      endpointConfig: cloneEndpointConfig(connection.endpointConfig, `${field}.endpointConfig`),
      credentialSchemaId,
      credentialBindingId: requiredString(
        connection.credentialBindingId,
        `${field}.credentialBindingId`,
        MAX_IDENTIFIER_LENGTH * 2,
      ),
      enabled: requiredBoolean(connection.enabled, `${field}.enabled`),
    })
  }
  for (const [index, value] of sourceModels.entries()) {
    const field = `V5 provider catalog.mediaModelConfigs[${index}]`
    const model = requiredRecord(value, field)
    const id = requiredString(model.id, `${field}.id`, MAX_IDENTIFIER_LENGTH)
    if (modelIds.has(id)) fail('invalid_provider_configuration', `${field}.id duplicates another V5 model`)
    modelIds.add(id)
    const providerConnectionId = requiredString(
      model.providerConnectionId,
      `${field}.providerConnectionId`,
      MAX_IDENTIFIER_LENGTH,
    )
    const connection = connectionsById.get(providerConnectionId)
    if (connection === undefined)
      return fail('invalid_provider_configuration', `${field}.providerConnectionId is unknown`)
    const profile = profilesById.get(connection.providerProfileId)
    if (profile === undefined) return fail('invalid_provider_configuration', `${field} has no provider profile`)
    const adapterId = model.adapterId
    if (!isAdapterId(adapterId) && !(allowHistoricalMoyu && retiredMoyuAdapterTargets.some(target => target.adapterId === adapterId))) return fail('invalid_provider_configuration', `${field}.adapterId is unsupported`)
    const targets = activeTargetsByAdapterId.get(adapterId as AdapterId) ?? (allowHistoricalMoyu ? retiredMoyuAdapterTargets.filter(target => target.adapterId === adapterId) : undefined)
    if (targets === undefined)
      return fail('invalid_provider_configuration', `${field}.adapterId does not have an active target`)
    if (model.contractVersion !== CONTRACT_VERSION)
      fail('invalid_provider_configuration', `${field}.contractVersion must be 1`)
    const target = targets.find(
      (candidate) =>
        profile.providerDefinitionId === candidate.providerDefinitionId &&
        connection.slotId === candidate.slotId &&
        connection.endpointSchemaId === candidate.endpointSchemaId &&
        connection.credentialSchemaId === candidate.credentialSchemaId,
    )
    if (target === undefined) {
      return fail('invalid_provider_configuration', `${field} does not match its provider connection contract`)
    }
    if (!isMediaKind(model.mediaKind) || model.mediaKind !== target.mediaKind)
      fail('invalid_provider_configuration', `${field}.mediaKind does not match its adapter`)
    if ((!isCapabilitySchemaId(model.capabilitySchemaId) && !allowHistoricalMoyu) || model.capabilitySchemaId !== target.capabilitySchemaId)
      fail('invalid_provider_configuration', `${field}.capabilitySchemaId does not match its adapter`)
    requiredString(model.label, `${field}.label`, MAX_LABEL_LENGTH)
    if (!isValidProviderUpstreamModel(model.upstreamModel))
      fail('invalid_provider_configuration', `${field}.upstreamModel is invalid`)
    cloneCapabilityValues(model.capabilityValues, `${field}.capabilityValues`)
    requiredBoolean(model.enabled, `${field}.enabled`)
  }
  for (const [index, value] of sourceRetiredBindings.entries()) {
    const field = `V5 provider catalog.retiredModelBindings[${index}]`
    const binding = requiredRecord(value, field)
    const modelConfigId = requiredString(binding.modelConfigId, `${field}.modelConfigId`, MAX_IDENTIFIER_LENGTH)
    if (modelIds.has(modelConfigId) || retiredModelIds.has(modelConfigId))
      fail('invalid_provider_configuration', `${field}.modelConfigId conflicts with another model binding`)
    retiredModelIds.add(modelConfigId)
    const retiredProtocol = binding.retiredProtocol
    if (!isRetiredLegacyProtocol(retiredProtocol))
      return fail('invalid_provider_configuration', `${field}.retiredProtocol is unsupported`)
    if (binding.mediaKind !== retiredLegacyProtocolMediaKinds[retiredProtocol])
      fail('invalid_provider_configuration', `${field}.mediaKind does not match its retired protocol`)
    requiredString(binding.label, `${field}.label`, MAX_LABEL_LENGTH)
    if (binding.retiredAtDataVersion !== PROVIDER_CONFIGURATION_V5)
      fail('invalid_provider_configuration', `${field}.retiredAtDataVersion must be 5`)
    if (binding.reasonCode !== MODEL_PROTOCOL_RETIRED_REASON_CODE)
      fail('invalid_provider_configuration', `${field}.reasonCode must be model_protocol_retired`)
  }
  const reconciled = reconcileProviderConfigurationV5Defaults({
    defaults, mediaModelConfigs: sourceModels as readonly MediaModelConfig[],
  })
  // Accept only the finite legacy default representation; new writes normalize it.
  const compatibleDefaults = { ...defaults }
  if (compatibleDefaults.defaultSoundModelId) {
    const old = (sourceModels as readonly MediaModelConfig[]).find(model => model.id === compatibleDefaults.defaultSoundModelId)
    if (old && ['volcengine.seed-audio', 'bailian.qwen-audio'].includes(old.adapterId)) {
      const previousSpeech = (sourceModels as readonly MediaModelConfig[]).find(model => model.id === compatibleDefaults.defaultSpeechModelId)
      if (!previousSpeech || !['minimax.speech', 'volcengine.seed-tts', 'bailian.speech-synthesizer', 'volcengine.seed-audio', 'bailian.qwen-audio'].includes(previousSpeech.adapterId))
        compatibleDefaults.defaultSpeechModelId = compatibleDefaults.defaultSoundModelId
    }
    delete compatibleDefaults.defaultSoundModelId
  }
  if (!compatibleDefaults.defaultSpeechModelId && reconciled.defaultSpeechModelId)
    compatibleDefaults.defaultSpeechModelId = reconciled.defaultSpeechModelId
  // Defaults are a finite key/value map. A user can set independent intents in
  // any order; insertion order is not part of the persisted contract.
  if (
    Object.keys(reconciled).length !== Object.keys(compatibleDefaults).length ||
    Object.entries(reconciled).some(([key, id]) => compatibleDefaults[key as keyof typeof compatibleDefaults] !== id)
  )
    fail('invalid_provider_configuration', 'V5 provider catalog defaults are not reconciled')
}
