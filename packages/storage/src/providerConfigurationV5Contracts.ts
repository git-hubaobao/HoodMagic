import { expandedProviderAdapterTargets, type ExpandedProviderAdapterTarget } from './providerConfigurationV5ExpandedTargets'
import type { MODEL_PROTOCOL_RETIRED_REASON_CODE, RetiredLegacyProtocol } from './legacy/retired/legacyProtocolParsing'

export const PROVIDER_CONFIGURATION_V5 = 5 as const
export const MIGRATION_PLAN_VERSION = 1 as const
export const CONTRACT_VERSION = 1 as const

export const MAX_IDENTIFIER_LENGTH = 200
export const MAX_LABEL_LENGTH = 200
export const MAX_ENDPOINT_LENGTH = 4_096
export const MAX_CAPABILITY_DEPTH = 8
export const MAX_CAPABILITY_KEYS = 100
export const MAX_CAPABILITY_ARRAY_ITEMS = 100
export const MAX_CAPABILITY_STRING_LENGTH = 4_096
export const MAX_PROFILE_COUNT = 100
export const MAX_MODEL_COUNT = 1_000

export type MediaKind = 'text' | 'image' | 'video' | 'audio'
export type RetainedLegacyProtocol =
  | 'openai-llm'
  | 'openai-images'
  | 'volcengine-seedance'
  | 'hoodmagic-seedance'
  | 'volcengine-audio-generation'
export type LegacyMediaModelProtocol = RetainedLegacyProtocol | RetiredLegacyProtocol
export type AdapterId =
  | ExpandedProviderAdapterTarget['adapterId']
  | 'google.gemini-images'
  | 'google.gemini-interactions'
  | 'openai.chat-completions'
  | 'openai.images'
  | 'minimax.chat-completions'
  | 'minimax.images'
  | 'minimax.h3'
  | 'minimax.speech'
  | 'minimax.music'
  | 'volcengine.seed-tts'
  | 'bailian.speech-synthesizer'
  | 'bailian.qwen-audio'
  | 'bailian.fun-music'
  | 'bailian.chat-completions'
  | 'deepseek.chat-completions'
  | 'bailian.wan'
  | 'volcengine.ark-chat-completions'
  | 'volcengine.ark-images'
  | 'volcengine.seedance'
  | 'hoodmagic.seedance'
  | 'volcengine.seed-audio'
export type ProviderDefinitionId =
  | ExpandedProviderAdapterTarget['providerDefinitionId']
  | 'third-party-compatible'
  | 'google'
  | 'openai-compatible'
  | 'volcengine'
  | 'hoodmagic'
  | 'minimax'
  | 'bailian'
  | 'deepseek'
export type ProviderConnectionSlotId = ExpandedProviderAdapterTarget['slotId'] | 'text-generation' | 'image-generation' | 'video-generation' | 'audio-generation' | 'speech-generation' | 'music-generation'
export type EndpointSchemaId =
  | ExpandedProviderAdapterTarget['endpointSchemaId']
  | 'endpoint.google-gemini.v1'
  | 'endpoint.openai-compatible.v1'
  | 'endpoint.volcengine-ark.v1'
  | 'endpoint.volcengine-seedance-url.v1'
  | 'endpoint.volcengine-seed-audio-url.v1'
  | 'endpoint.hoodmagic-seedance.v1'
  | 'endpoint.volcengine-seed-audio.v1'
  | 'endpoint.minimax-h3.v1'
  | 'endpoint.bailian-wan.v1'
  | 'endpoint.bailian-audio.v1'
  | 'endpoint.volcengine-seed-tts-url.v1'
export type CredentialSchemaId =
  | ExpandedProviderAdapterTarget['credentialSchemaId']
  | 'credential.google-api-key.v1'
  | 'credential.openai-bearer.v1'
  | 'credential.volcengine-ark.v1'
  | 'credential.hoodmagic-bearer.v1'
  | 'credential.volcengine-seed-audio.v1'
  | 'credential.minimax-bearer.v1'
export type CapabilitySchemaId =
  | ExpandedProviderAdapterTarget['capabilitySchemaId']
  | 'capability.google.gemini-images.v1'
  | 'capability.google.gemini-interactions.v1'
  | 'capability.openai.chat-completions.v1'
  | 'capability.openai.images.v1'
  | 'capability.minimax.chat-completions.v1'
  | 'capability.minimax.images.v1'
  | 'capability.minimax.h3.v1'
  | 'capability.minimax.speech.v1'
  | 'capability.bailian.wan.v1'
  | 'capability.bailian.speech-synthesizer.v1'
  | 'capability.bailian.qwen-audio.v1'
  | 'capability.bailian.fun-music.v1'
  | 'capability.minimax.music.v1'
  | 'capability.volcengine.seed-tts.v1'
  | 'capability.volcengine.ark-chat-completions.v1'
  | 'capability.volcengine.ark-images.v1'
  | 'capability.volcengine.seedance.v1'
  | 'capability.hoodmagic.seedance.v1'
  | 'capability.volcengine.seed-audio.v1'
export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | JsonArray | JsonObject
export type JsonArray = readonly JsonValue[]
export interface JsonObject {
  readonly [key: string]: JsonValue
}

export type V4MediaModelConfig = Readonly<{
  id: string
  providerId: string
  mediaKind: MediaKind
  label: string
  upstreamModel: string
  protocol: LegacyMediaModelProtocol
  enabled: boolean
  capabilities: Readonly<Record<string, JsonValue>>
}>
export type V4MediaProviderProfile = Readonly<{
  id: string
  name: string
  baseUrl: string
  credentialId: string
  enabled: boolean
  modelConfigs: readonly V4MediaModelConfig[]
}>
export type V4MediaCatalogDefaults = Readonly<{
  defaultTextModelId?: string
  defaultImageModelId?: string
  defaultVideoModelId?: string
  defaultAudioModelId?: string
}>
export type V5MediaCatalogDefaults = V4MediaCatalogDefaults & Readonly<{
  defaultSpeechModelId?: string
  defaultSoundModelId?: string
  defaultMusicModelId?: string
  defaultVideoToSoundModelId?: string
  defaultTextToSoundModelId?: string
}>
export type V4ProviderCatalogDocument = Readonly<{
  version: 4
  settings: V4MediaCatalogDefaults
  mediaProviderProfiles: readonly V4MediaProviderProfile[]
}>

export type ProviderProfile = Readonly<{
  connectionKind?: 'official' | 'custom'
  id: string
  providerDefinitionId: ProviderDefinitionId
  name: string
  enabled: boolean
}>
/** Main-only: endpoint configuration and credential binding never project publicly. */
export type ProviderConnection = Readonly<{
  id: string
  providerProfileId: string
  slotId: ProviderConnectionSlotId
  endpointSchemaId: EndpointSchemaId
  endpointConfig: Readonly<Record<string, string | number | boolean>>
  credentialSchemaId: CredentialSchemaId
  credentialBindingId: string
  enabled: boolean
}>
export type MediaModelConfig = Readonly<{
  /** Main-only deny signal: raw normalization cannot authorize revision-three loss repair. */
  arkRevision3RepairBlocked?: true
  templateId?: string
  templateVersion?: number
  catalogSource?: 'remote' | 'builtin' | 'hybrid' | 'manual'
  id: string
  providerConnectionId: string
  mediaKind: MediaKind
  label: string
  upstreamModel: string
  adapterId: AdapterId
  contractVersion: 1
  capabilitySchemaId: CapabilitySchemaId
  capabilityValues: Readonly<Record<string, JsonValue>>
  enabled: boolean
}>
export type RetiredModelBinding = Readonly<{
  /** Main-only original model identity. Never supplied to executors. */
  sourceModel?: MediaModelConfig
  retirementRevision?: 1
  modelConfigId: string
  mediaKind: MediaKind
  retiredProtocol: RetiredLegacyProtocol
  label: string
  retiredAtDataVersion: 5
  reasonCode: typeof MODEL_PROTOCOL_RETIRED_REASON_CODE
}>
export type V5ProviderCatalog = Readonly<{
  version: 5
  providerProfiles: readonly ProviderProfile[]
  providerConnections: readonly ProviderConnection[]
  mediaModelConfigs: readonly MediaModelConfig[]
  retiredModelBindings: readonly RetiredModelBinding[]
  defaults: V5MediaCatalogDefaults
}>
export type CredentialFanOutOperation = Readonly<{
  sourceV4ProfileId: string
  sourceCredentialId: string
  targetProviderConnectionId: string
  targetCredentialBindingId: string
  credentialSchemaId: CredentialSchemaId
}>
export type MigrationPlan = Readonly<{
  version: 1
  sourceDataVersion: 4 | 5
  targetDataVersion: 5
  status: 'requires_credential_fan_out' | 'already_migrated'
  credentialFanOut: readonly CredentialFanOutOperation[]
}>
export type MainOnlyProviderConfigurationMigrationOutput = Readonly<{
  catalog: V5ProviderCatalog
  migrationPlan: MigrationPlan
}>
export type EndpointConfigurationStatus = Readonly<{ status: 'configured' | 'not_configured' }>
export type RuntimeCatalogSafeProviderProfile = Readonly<{
  id: string
  providerDefinitionId: ProviderDefinitionId
  name: string
  enabled: boolean
}>
export type RuntimeCatalogSafeProviderConnection = Readonly<{
  id: string
  providerProfileId: string
  slotId: ProviderConnectionSlotId
  enabled: boolean
  endpoint: EndpointConfigurationStatus
}>
export type RuntimeCatalogSafeMediaModelConfig = Readonly<{
  id: string
  providerConnectionId: string
  mediaKind: MediaKind
  label: string
  upstreamModel: string
  adapterId: AdapterId
  contractVersion: 1
  capabilitySchemaId: CapabilitySchemaId
  capabilityValues: Readonly<Record<string, JsonValue>>
  enabled: boolean
}>
export type RuntimeCatalogSafeRetiredModelBinding = Readonly<{
  modelConfigId: string
  mediaKind: MediaKind
  label: string
  reasonCode: typeof MODEL_PROTOCOL_RETIRED_REASON_CODE
}>
export type RuntimeCatalogSafeProjection = Readonly<{
  version: 5
  providerProfiles: readonly RuntimeCatalogSafeProviderProfile[]
  providerConnections: readonly RuntimeCatalogSafeProviderConnection[]
  mediaModelConfigs: readonly RuntimeCatalogSafeMediaModelConfig[]
  retiredModelBindings: readonly RuntimeCatalogSafeRetiredModelBinding[]
  defaults: V5MediaCatalogDefaults
}>
export type ProviderConfigurationV5MigrationResult = Readonly<{
  status: 'migrated' | 'already_migrated'
  mainOnly: MainOnlyProviderConfigurationMigrationOutput
  runtimeCatalog: RuntimeCatalogSafeProjection
}>

export type RetainedProtocolTarget = Readonly<{
  adapterId: AdapterId
  providerDefinitionId: ProviderDefinitionId
  slotId: ProviderConnectionSlotId
  endpointSchemaId: EndpointSchemaId
  credentialSchemaId: CredentialSchemaId
  capabilitySchemaId: CapabilitySchemaId
  mediaKind: MediaKind
}>
export const retainedProtocolMigrationTargets: Readonly<Record<RetainedLegacyProtocol, RetainedProtocolTarget>> =
  Object.freeze({
    'openai-llm': {
      adapterId: 'openai.chat-completions',
      providerDefinitionId: 'openai-compatible',
      slotId: 'text-generation',
      endpointSchemaId: 'endpoint.openai-compatible.v1',
      credentialSchemaId: 'credential.openai-bearer.v1',
      capabilitySchemaId: 'capability.openai.chat-completions.v1',
      mediaKind: 'text',
    },
    'openai-images': {
      adapterId: 'openai.images',
      providerDefinitionId: 'openai-compatible',
      slotId: 'image-generation',
      endpointSchemaId: 'endpoint.openai-compatible.v1',
      credentialSchemaId: 'credential.openai-bearer.v1',
      capabilitySchemaId: 'capability.openai.images.v1',
      mediaKind: 'image',
    },
    'volcengine-seedance': {
      adapterId: 'volcengine.seedance',
      providerDefinitionId: 'volcengine',
      slotId: 'video-generation',
      endpointSchemaId: 'endpoint.volcengine-ark.v1',
      credentialSchemaId: 'credential.volcengine-ark.v1',
      capabilitySchemaId: 'capability.volcengine.seedance.v1',
      mediaKind: 'video',
    },
    'hoodmagic-seedance': {
      adapterId: 'hoodmagic.seedance',
      providerDefinitionId: 'hoodmagic',
      slotId: 'video-generation',
      endpointSchemaId: 'endpoint.hoodmagic-seedance.v1',
      credentialSchemaId: 'credential.hoodmagic-bearer.v1',
      capabilitySchemaId: 'capability.hoodmagic.seedance.v1',
      mediaKind: 'video',
    },
    'volcengine-audio-generation': {
      adapterId: 'volcengine.seed-audio',
      providerDefinitionId: 'volcengine',
      slotId: 'audio-generation',
      endpointSchemaId: 'endpoint.volcengine-seed-audio.v1',
      credentialSchemaId: 'credential.volcengine-seed-audio.v1',
      capabilitySchemaId: 'capability.volcengine.seed-audio.v1',
      mediaKind: 'audio',
    },
  })

export const retainedTargetByAdapterId = new Map<AdapterId, RetainedProtocolTarget>(
  Object.values(retainedProtocolMigrationTargets).map((target) => [target.adapterId, target]),
)

/**
 * V5 storage validates the finite set of Main-composed adapter contracts.
 * This is intentionally separate from the V4 retained-protocol migration
 * table: new adapter identities can persist without pretending they were
 * historical V4 protocols, while legacy migrations retain their exact target.
 */
const originalActiveProviderAdapterTargets = Object.freeze([
  ...Object.values(retainedProtocolMigrationTargets),
  {
    adapterId: 'bailian.chat-completions',
    providerDefinitionId: 'bailian',
    slotId: 'text-generation',
    endpointSchemaId: 'endpoint.openai-compatible.v1',
    credentialSchemaId: 'credential.openai-bearer.v1',
    capabilitySchemaId: 'capability.openai.chat-completions.v1',
    mediaKind: 'text',
  },
  {
    adapterId: 'deepseek.chat-completions',
    providerDefinitionId: 'deepseek',
    slotId: 'text-generation',
    endpointSchemaId: 'endpoint.openai-compatible.v1',
    credentialSchemaId: 'credential.openai-bearer.v1',
    capabilitySchemaId: 'capability.openai.chat-completions.v1',
    mediaKind: 'text',
  },
  {
    adapterId: 'bailian.wan',
    providerDefinitionId: 'bailian',
    slotId: 'video-generation',
    endpointSchemaId: 'endpoint.bailian-wan.v1',
    credentialSchemaId: 'credential.openai-bearer.v1',
    capabilitySchemaId: 'capability.bailian.wan.v1',
    mediaKind: 'video',
  },
  // The legacy Audio target below remains readable until Main performs the
  // credential-preserving service migration. New bindings use Music only.
  {
    adapterId: 'bailian.fun-music', providerDefinitionId: 'bailian', slotId: 'music-generation',
    endpointSchemaId: 'endpoint.bailian-audio.v1', credentialSchemaId: 'credential.openai-bearer.v1',
    capabilitySchemaId: 'capability.bailian.fun-music.v1', mediaKind: 'audio',
  },
  ...(['bailian.speech-synthesizer', 'bailian.qwen-audio', 'bailian.fun-music'] as const).map((adapterId): RetainedProtocolTarget => ({
    adapterId, providerDefinitionId: 'bailian', slotId: 'audio-generation',
    endpointSchemaId: 'endpoint.bailian-audio.v1',
    credentialSchemaId: 'credential.openai-bearer.v1',
    capabilitySchemaId: `capability.${adapterId}.v1` as CapabilitySchemaId,
    mediaKind: 'audio',
  })),
  {
    adapterId: 'volcengine.seed-tts', providerDefinitionId: 'volcengine', slotId: 'speech-generation',
    endpointSchemaId: 'endpoint.volcengine-seed-tts-url.v1',
    credentialSchemaId: 'credential.volcengine-seed-audio.v1',
    capabilitySchemaId: 'capability.volcengine.seed-tts.v1', mediaKind: 'audio',
  },
  {
    adapterId: 'minimax.music', providerDefinitionId: 'minimax', slotId: 'music-generation',
    endpointSchemaId: 'endpoint.minimax-h3.v1', credentialSchemaId: 'credential.minimax-bearer.v1',
    capabilitySchemaId: 'capability.minimax.music.v1', mediaKind: 'audio',
  },
  {
    adapterId: 'minimax.speech',
    providerDefinitionId: 'minimax',
    slotId: 'audio-generation',
    endpointSchemaId: 'endpoint.minimax-h3.v1',
    credentialSchemaId: 'credential.minimax-bearer.v1',
    capabilitySchemaId: 'capability.minimax.speech.v1',
    mediaKind: 'audio',
  },
  {
    adapterId: 'google.gemini-images',
    providerDefinitionId: 'google',
    slotId: 'image-generation',
    endpointSchemaId: 'endpoint.google-gemini.v1',
    credentialSchemaId: 'credential.google-api-key.v1',
    capabilitySchemaId: 'capability.google.gemini-images.v1',
    mediaKind: 'image',
  },
  {
    adapterId: 'google.gemini-interactions', providerDefinitionId: 'google', slotId: 'image-generation',
    endpointSchemaId: 'endpoint.google-gemini.v1', credentialSchemaId: 'credential.google-api-key.v1',
    capabilitySchemaId: 'capability.google.gemini-interactions.v1', mediaKind: 'image',
  },
  {
    adapterId: 'minimax.chat-completions',
    providerDefinitionId: 'minimax',
    slotId: 'text-generation',
    endpointSchemaId: 'endpoint.minimax-h3.v1',
    credentialSchemaId: 'credential.minimax-bearer.v1',
    capabilitySchemaId: 'capability.minimax.chat-completions.v1',
    mediaKind: 'text',
  },
  {
    adapterId: 'minimax.images',
    providerDefinitionId: 'minimax',
    slotId: 'image-generation',
    endpointSchemaId: 'endpoint.minimax-h3.v1',
    credentialSchemaId: 'credential.minimax-bearer.v1',
    capabilitySchemaId: 'capability.minimax.images.v1',
    mediaKind: 'image',
  },
  {
    adapterId: 'minimax.h3',
    providerDefinitionId: 'minimax',
    slotId: 'video-generation',
    endpointSchemaId: 'endpoint.minimax-h3.v1',
    credentialSchemaId: 'credential.minimax-bearer.v1',
    capabilitySchemaId: 'capability.minimax.h3.v1',
    mediaKind: 'video',
  },
  {
    adapterId: 'volcengine.ark-chat-completions',
    providerDefinitionId: 'volcengine',
    slotId: 'text-generation',
    endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
    credentialSchemaId: 'credential.volcengine-ark.v1',
    capabilitySchemaId: 'capability.volcengine.ark-chat-completions.v1',
    mediaKind: 'text',
  },
  {
    adapterId: 'volcengine.ark-images',
    providerDefinitionId: 'volcengine',
    slotId: 'image-generation',
    endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
    credentialSchemaId: 'credential.volcengine-ark.v1',
    capabilitySchemaId: 'capability.volcengine.ark-images.v1',
    mediaKind: 'image',
  },
  {
    adapterId: 'volcengine.seedance',
    providerDefinitionId: 'volcengine',
    slotId: 'video-generation',
    endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
    credentialSchemaId: 'credential.volcengine-ark.v1',
    capabilitySchemaId: 'capability.volcengine.seedance.v1',
    mediaKind: 'video',
  },
  {
    adapterId: 'volcengine.seed-audio',
    providerDefinitionId: 'volcengine',
    slotId: 'audio-generation',
    endpointSchemaId: 'endpoint.volcengine-seed-audio-url.v1',
    credentialSchemaId: 'credential.volcengine-seed-audio.v1',
    capabilitySchemaId: 'capability.volcengine.seed-audio.v1',
    mediaKind: 'audio',
  },
] as const satisfies readonly RetainedProtocolTarget[])

export const activeProviderAdapterTargets: readonly RetainedProtocolTarget[] = Object.freeze([
  ...originalActiveProviderAdapterTargets,
  ...expandedProviderAdapterTargets,
  ...originalActiveProviderAdapterTargets.filter((target, index, all) =>
    ['openai.chat-completions', 'openai.images', 'minimax.chat-completions', 'volcengine.ark-images', 'google.gemini-images', 'volcengine.seedance', 'minimax.h3', 'bailian.wan', 'minimax.speech'].includes(target.adapterId) &&
    all.findIndex(candidate => candidate.adapterId === target.adapterId) === index,
  ).map(target => ({ ...target, providerDefinitionId: 'third-party-compatible' as const,
    endpointSchemaId: 'endpoint.openai-compatible.v1' as const, credentialSchemaId: 'credential.openai-bearer.v1' as const })),
])

const mutableActiveTargetsByAdapterId = new Map<AdapterId, RetainedProtocolTarget[]>()
for (const target of activeProviderAdapterTargets) {
  const targets = mutableActiveTargetsByAdapterId.get(target.adapterId) ?? []
  targets.push(target)
  mutableActiveTargetsByAdapterId.set(target.adapterId, targets)
}

export const activeTargetsByAdapterId: ReadonlyMap<AdapterId, readonly RetainedProtocolTarget[]> = new Map(
  [...mutableActiveTargetsByAdapterId].map(([adapterId, targets]) => [adapterId, Object.freeze([...targets])]),
)

export class ProviderConfigurationV5MigrationError extends Error {
  readonly reasonCode: string

  constructor(reasonCode: string, message: string) {
    super(message)
    this.name = 'ProviderConfigurationV5MigrationError'
    this.reasonCode = reasonCode
  }
}

export const fail = (reasonCode: string, message: string): never => {
  throw new ProviderConfigurationV5MigrationError(reasonCode, message)
}
