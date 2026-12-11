import { googleTextAdapter } from './googleNativeTextContract'
import { bailianAlternateTextAdapters } from './bailianAlternateTextContract'
import { klingImageServiceAdapterDefinitions } from './klingImageServiceContract'
import { minimaxAlternateTextAdapters } from './minimaxAlternateTextContract'
import { bailianHostedSpeechAdapters } from './bailianHostedSpeechContract'
import { klingImageAdapterDefinitions } from './klingImageContract'
import { officialExpandedAudioAdapters } from './officialExpandedAudioContract'
import { bailianImageAdapterDefinitions } from './bailianImageContract'
import { thirdPartyProviderDefinition, extendThirdPartyAdapters } from './thirdPartyProviderContract'
import { builtInModelPresets } from './builtInProviderPresets'
import { additionalOfficialSeedancePresets } from './volcengineVideoContract'
import { seedreamLitePresets } from './seedreamImageContract'
import { expandedTextProviders, expandedTextAdapters } from './expandedTextProviderContract'
import { bailianAudioAdapters } from './bailianAudioContract'
import { googleGeminiImageAdapterDefinition, googleGeminiInteractionsAdapterDefinition, googleGeminiProviderDefinition } from './googleGeminiImageContract'
import type { AdapterDefinition, ProviderDefinition } from './ProviderCapabilityRegistry.types'

const customModelPattern = '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'

export const builtInProviderDefinitions = (): readonly ProviderDefinition[] => [
  thirdPartyProviderDefinition,
  ...expandedTextProviders(),
  {
    ...googleGeminiProviderDefinition,
    connectionSlots: [
      ...googleGeminiProviderDefinition.connectionSlots,
      { slotId: 'text-generation', labelKey: 'provider.connection.textGeneration', mediaKinds: ['text'], allowedAdapterIds: ['google.gemini-text'], endpointSchemaId: 'endpoint.google-gemini.v1', credentialSchemaId: 'credential.google-api-key.v1', required: false },
      { slotId: 'video-generation', labelKey: 'provider.connection.videoGeneration', mediaKinds: ['video'], allowedAdapterIds: ['google.video'], endpointSchemaId: 'endpoint.google-gemini.v1', credentialSchemaId: 'credential.google-api-key.v1', required: false },
      { slotId: 'audio-generation', labelKey: 'provider.connection.audioGeneration', mediaKinds: ['audio'], allowedAdapterIds: ['google.tts', 'google.lyria'], endpointSchemaId: 'endpoint.google-gemini.v1', credentialSchemaId: 'credential.google-api-key.v1', required: false },
    ],
  },
  {
    id: 'kling', version: 1, classification: 'official', allowsCustomBaseUrl: true,
    labelKey: 'provider.kling.label', descriptionKey: 'provider.kling.description',
    connectionSlots: [
      { slotId: 'image-generation', labelKey: 'provider.connection.imageGeneration', mediaKinds: ['image'], allowedAdapterIds: ['kling.images', 'kling.image-expand', 'kling.subject-completion'], endpointSchemaId: 'endpoint.kling.v1', credentialSchemaId: 'credential.openai-bearer.v1', required: false },
      { slotId: 'video-generation', labelKey: 'provider.connection.videoGeneration', mediaKinds: ['video'], allowedAdapterIds: ['kling.video'], endpointSchemaId: 'endpoint.kling.v1', credentialSchemaId: 'credential.openai-bearer.v1', required: false },
      { slotId: 'audio-generation', labelKey: 'provider.connection.audioGeneration', mediaKinds: ['audio'], allowedAdapterIds: ['kling.text-to-audio', 'kling.video-to-audio'], endpointSchemaId: 'endpoint.kling.v1', credentialSchemaId: 'credential.openai-bearer.v1', required: false },
    ],
  },
  {
    id: 'openai-compatible',
    version: 1,
    classification: 'compatible',
    labelKey: 'provider.openaiCompatible.label',
    descriptionKey: 'provider.openaiCompatible.description',
    connectionSlots: [
      {
        slotId: 'text-generation',
        labelKey: 'provider.connection.textGeneration',
        mediaKinds: ['text'],
        allowedAdapterIds: ['openai.chat-completions'],
        endpointSchemaId: 'endpoint.openai-compatible.v1',
        credentialSchemaId: 'credential.openai-bearer.v1',
        required: false,
      },
      {
        slotId: 'image-generation',
        labelKey: 'provider.connection.imageGeneration',
        mediaKinds: ['image'],
        allowedAdapterIds: ['openai.images'],
        endpointSchemaId: 'endpoint.openai-compatible.v1',
        credentialSchemaId: 'credential.openai-bearer.v1',
        required: false,
      },
    ],
  },
  {
    id: 'volcengine',
    version: 1,
    classification: 'official',
    allowsCustomBaseUrl: true,
    labelKey: 'provider.volcengine.label',
    descriptionKey: 'provider.volcengine.description',
    connectionSlots: [
      {
        slotId: 'text-generation',
        labelKey: 'provider.connection.textGeneration',
        mediaKinds: ['text'],
        allowedAdapterIds: ['volcengine.ark-chat-completions'],
        // This V1 schema already represents an HTTPS Ark service root. Keeping
        // it avoids rewriting existing Seedance connection identities while
        // each exact adapter owns its own operation path.
        endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
        credentialSchemaId: 'credential.volcengine-ark.v1',
        required: false,
      },
      {
        slotId: 'image-generation',
        labelKey: 'provider.connection.imageGeneration',
        mediaKinds: ['image'],
        allowedAdapterIds: ['volcengine.ark-images'],
        endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
        credentialSchemaId: 'credential.volcengine-ark.v1',
        required: false,
      },
      {
        slotId: 'video-generation',
        labelKey: 'provider.connection.videoGeneration',
        mediaKinds: ['video'],
        allowedAdapterIds: ['volcengine.seedance'],
        endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
        credentialSchemaId: 'credential.volcengine-ark.v1',
        legacyConnectionContracts: [
          {
            endpointSchemaId: 'endpoint.volcengine-ark.v1',
            credentialSchemaId: 'credential.volcengine-ark.v1',
          },
        ],
        required: false,
      },
      {
        slotId: 'audio-generation',
        labelKey: 'provider.connection.audioGeneration',
        mediaKinds: ['audio'],
        allowedAdapterIds: ['volcengine.seed-audio'],
        endpointSchemaId: 'endpoint.volcengine-seed-audio-url.v1',
        credentialSchemaId: 'credential.volcengine-seed-audio.v1',
        legacyConnectionContracts: [
          {
            endpointSchemaId: 'endpoint.volcengine-seed-audio.v1',
            credentialSchemaId: 'credential.volcengine-seed-audio.v1',
          },
        ],
        required: false,
      },
      { slotId: 'speech-generation', labelKey: 'provider.connection.volcengineSeedTts', mediaKinds: ['audio'],
        allowedAdapterIds: ['volcengine.seed-tts'], endpointSchemaId: 'endpoint.volcengine-seed-tts-url.v1',
        credentialSchemaId: 'credential.volcengine-seed-audio.v1', required: false },
    ],
  },
  {
    id: 'minimax',
    version: 1,
    classification: 'official',
    allowsCustomBaseUrl: true,
    labelKey: 'provider.minimax.label',
    descriptionKey: 'provider.minimax.description',
    connectionSlots: [
      {
        slotId: 'text-generation',
        labelKey: 'provider.connection.textGeneration',
        mediaKinds: ['text'],
        allowedAdapterIds: ['minimax.chat-completions', 'minimax.responses', 'minimax.anthropic'],
        endpointSchemaId: 'endpoint.minimax-h3.v1',
        credentialSchemaId: 'credential.minimax-bearer.v1',
        required: false,
      },
      {
        slotId: 'image-generation',
        labelKey: 'provider.connection.imageGeneration',
        mediaKinds: ['image'],
        allowedAdapterIds: ['minimax.images'],
        endpointSchemaId: 'endpoint.minimax-h3.v1',
        credentialSchemaId: 'credential.minimax-bearer.v1',
        required: false,
      },
      { slotId: 'video-generation', labelKey: 'provider.connection.videoGeneration', mediaKinds: ['video'], allowedAdapterIds: ['minimax.h3'], endpointSchemaId: 'endpoint.minimax-h3.v1', credentialSchemaId: 'credential.minimax-bearer.v1', required: false },
      { slotId: 'audio-generation', labelKey: 'provider.connection.speechSynthesis', mediaKinds: ['audio'], allowedAdapterIds: ['minimax.speech'], endpointSchemaId: 'endpoint.minimax-h3.v1', credentialSchemaId: 'credential.minimax-bearer.v1', required: false },
      { slotId: 'music-generation', labelKey: 'provider.connection.musicGeneration', mediaKinds: ['audio'],
        allowedAdapterIds: ['minimax.music'], endpointSchemaId: 'endpoint.minimax-h3.v1',
        credentialSchemaId: 'credential.minimax-bearer.v1', required: false },
    ],
  },
]

const originalAdapterDefinitions = (): readonly AdapterDefinition[] => [
  ...minimaxAlternateTextAdapters(),
  ...bailianAlternateTextAdapters(),
  googleTextAdapter,
  ...klingImageAdapterDefinitions(),
  ...klingImageServiceAdapterDefinitions(),
  ...officialExpandedAudioAdapters(),
  ...bailianHostedSpeechAdapters(),
  ...bailianImageAdapterDefinitions(),
  ...(['kling.video', 'google.video'] as const).map((adapterId): AdapterDefinition => ({
    adapterId, contractVersion: 1, mediaKind: 'video',
    supportedProviderDefinitionIds: [adapterId.split('.')[0]!], supportedConnectionSlotIds: ['video-generation'],
    endpointSchemaIds: [adapterId === 'kling.video' ? 'endpoint.kling.v1' : 'endpoint.google-gemini.v1'],
    credentialSchemaIds: [adapterId === 'kling.video' ? 'credential.openai-bearer.v1' : 'credential.google-api-key.v1'],
    capabilitySchemaId: `capability.${adapterId}.v1`,
    modelPolicy: { mode: 'official_preset_only', presetIds: builtInModelPresets().filter(p => p.adapterId === adapterId && p.providerDefinitionId !== 'third-party-compatible').map(p => p.id) },
    connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' }, buildStatus: { state: 'supported' },
  })),
  ...bailianAudioAdapters(),
  {
    adapterId: 'volcengine.seed-tts', contractVersion: 1, mediaKind: 'audio',
    supportedProviderDefinitionIds: ['volcengine'], supportedConnectionSlotIds: ['speech-generation'],
    endpointSchemaIds: ['endpoint.volcengine-seed-tts-url.v1'],
    credentialSchemaIds: ['credential.volcengine-seed-audio.v1'],
    capabilitySchemaId: 'capability.volcengine.seed-tts.v1',
    modelPolicy: { mode: 'official_preset_only', presetIds: ['preset.volcengine.seed-tts-2.0.v1'] },
    connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' },
    buildStatus: { state: 'supported' },
  },
  {
    adapterId: 'minimax.music', contractVersion: 1, mediaKind: 'audio',
    supportedProviderDefinitionIds: ['minimax'], supportedConnectionSlotIds: ['music-generation'],
    endpointSchemaIds: ['endpoint.minimax-h3.v1'],
    credentialSchemaIds: ['credential.minimax-bearer.v1'],
    capabilitySchemaId: 'capability.minimax.music.v1',
    modelPolicy: { mode: 'official_preset_only', presetIds: [
      'preset.minimax.music-3.0.v1', 'preset.minimax.music-2.6.v1', 'preset.minimax.music-cover.v1',
    ] },
    connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' },
    buildStatus: { state: 'supported' },
  },
  ...expandedTextAdapters(),
  ...(['minimax.h3', 'bailian.wan', 'minimax.speech'] as const).map((adapterId): AdapterDefinition => ({
    adapterId, contractVersion: 1, mediaKind: adapterId === 'minimax.speech' ? 'audio' : 'video',
    supportedProviderDefinitionIds: [adapterId.split('.')[0]!], supportedConnectionSlotIds: [adapterId === 'minimax.speech' ? 'audio-generation' : 'video-generation'],
    endpointSchemaIds: [adapterId === 'bailian.wan' ? 'endpoint.bailian-wan.v1' : 'endpoint.minimax-h3.v1'],
    credentialSchemaIds: [adapterId === 'bailian.wan' ? 'credential.openai-bearer.v1' : 'credential.minimax-bearer.v1'],
    capabilitySchemaId: `capability.${adapterId}.v1`,
    modelPolicy: { mode: 'official_preset_only', presetIds: adapterId === 'minimax.h3' ? ['preset.minimax.h3.v1', 'preset.minimax.h3-max.v1'] : adapterId === 'bailian.wan' ? ['preset.bailian.wan3.0-video.v1', 'preset.bailian.wan3.0-video-prime.v1'] : ['preset.minimax.speech-2.8-hd.v1', 'preset.minimax.speech-2.8-turbo.v1'] },
    connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' }, buildStatus: { state: 'supported' },
  })),
  googleGeminiImageAdapterDefinition,
  googleGeminiInteractionsAdapterDefinition,
  {
    adapterId: 'openai.chat-completions',
    contractVersion: 1,
    mediaKind: 'text',
    supportedProviderDefinitionIds: ['openai-compatible'],
    supportedConnectionSlotIds: ['text-generation'],
    endpointSchemaIds: ['endpoint.openai-compatible.v1'],
    credentialSchemaIds: ['credential.openai-bearer.v1'],
    capabilitySchemaId: 'capability.openai.chat-completions.v1',
    modelPolicy: {
      mode: 'reviewed_preset_or_custom',
      presetIds: [
        'preset.openai-compatible.gpt-5.5.v1',
        'preset.openai-compatible.gpt-6-astra.v1',
        'preset.openai-compatible.gpt-6-luna.v1',
        'preset.openai-compatible.gpt-6-sol.v1',
        'preset.openai-compatible.gpt-6.1-sol.v1',
      ],
      upstreamModelPattern: customModelPattern,
      maxLength: 128,
    },
    connectionTestSupport: {
      mode: 'billable_confirmation',
      confirmationCopyKey: 'provider.connectionTest.openaiChatCompletions.confirmation',
    },
    buildStatus: { state: 'supported' },
  },
  {
    adapterId: 'openai.images',
    contractVersion: 1,
    mediaKind: 'image',
    supportedProviderDefinitionIds: ['openai-compatible'],
    supportedConnectionSlotIds: ['image-generation'],
    endpointSchemaIds: ['endpoint.openai-compatible.v1'],
    credentialSchemaIds: ['credential.openai-bearer.v1'],
    capabilitySchemaId: 'capability.openai.images.v1',
    modelPolicy: {
      mode: 'reviewed_preset_or_custom',
      presetIds: [
        'preset.openai-compatible.gpt-image-2.v1',
        'preset.openai-compatible.gpt-image-2.5-flare.v1',
        'preset.openai-compatible.gpt-image-2.5-sunburst.v1',
        'preset.openai-compatible.gpt-image-2.5-flare-2026-09-08.v1',
        'preset.openai-compatible.gpt-image-2.5-sunburst-2026-09-08.v1',
      ],
      upstreamModelPattern: customModelPattern,
      maxLength: 128,
    },
    connectionTestSupport: {
      mode: 'billable_confirmation',
      confirmationCopyKey: 'provider.connectionTest.openaiImages.confirmation',
    },
    buildStatus: { state: 'supported' },
  },
  {
    adapterId: 'minimax.chat-completions',
    contractVersion: 1,
    mediaKind: 'text',
    supportedProviderDefinitionIds: ['minimax'],
    supportedConnectionSlotIds: ['text-generation'],
    endpointSchemaIds: ['endpoint.minimax-h3.v1'],
    credentialSchemaIds: ['credential.minimax-bearer.v1'],
    capabilitySchemaId: 'capability.minimax.chat-completions.v1',
    modelPolicy: { mode: 'official_preset_only', presetIds: ['preset.minimax.m3.v1'] },
    connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' },
    buildStatus: { state: 'supported' },
  },
  {
    adapterId: 'minimax.images',
    contractVersion: 1,
    mediaKind: 'image',
    supportedProviderDefinitionIds: ['minimax'],
    supportedConnectionSlotIds: ['image-generation'],
    endpointSchemaIds: ['endpoint.minimax-h3.v1'],
    credentialSchemaIds: ['credential.minimax-bearer.v1'],
    capabilitySchemaId: 'capability.minimax.images.v1',
    modelPolicy: { mode: 'official_preset_only', presetIds: ['preset.minimax.image-01.v1'] },
    connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' },
    buildStatus: { state: 'supported' },
  },
  {
    adapterId: 'volcengine.ark-chat-completions',
    contractVersion: 1,
    mediaKind: 'text',
    supportedProviderDefinitionIds: ['volcengine'],
    supportedConnectionSlotIds: ['text-generation'],
    endpointSchemaIds: ['endpoint.volcengine-ark.v1', 'endpoint.volcengine-seedance-url.v1'],
    credentialSchemaIds: ['credential.volcengine-ark.v1'],
    capabilitySchemaId: 'capability.volcengine.ark-chat-completions.v1',
    modelPolicy: {
      mode: 'official_preset_only',
      presetIds: ['preset.volcengine.ark-seed-2.1-turbo.260628.v1', 'preset.volcengine.ark-seed-2.1-pro.260628.v1'],
    },
    connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' },
    buildStatus: { state: 'supported' },
  },
  {
    adapterId: 'volcengine.ark-images',
    contractVersion: 1,
    mediaKind: 'image',
    supportedProviderDefinitionIds: ['volcengine'],
    supportedConnectionSlotIds: ['image-generation'],
    endpointSchemaIds: ['endpoint.volcengine-ark.v1', 'endpoint.volcengine-seedance-url.v1'],
    credentialSchemaIds: ['credential.volcengine-ark.v1'],
    capabilitySchemaId: 'capability.volcengine.ark-images.v1',
    modelPolicy: {
      mode: 'official_preset_only',
      presetIds: ['preset.volcengine.ark-seedream-5.0-pro.260628.v1', ...seedreamLitePresets().map(p => p.id)],
    },
    connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' },
    buildStatus: { state: 'supported' },
  },
  {
    adapterId: 'volcengine.seedance',
    contractVersion: 1,
    mediaKind: 'video',
    supportedProviderDefinitionIds: ['volcengine'],
    supportedConnectionSlotIds: ['video-generation'],
    endpointSchemaIds: ['endpoint.volcengine-ark.v1', 'endpoint.volcengine-seedance-url.v1'],
    credentialSchemaIds: ['credential.volcengine-ark.v1'],
    capabilitySchemaId: 'capability.volcengine.seedance.v1',
    modelPolicy: {
      mode: 'official_preset_only',
      presetIds: ['preset.volcengine.seedance-2.0.260128.v1', ...additionalOfficialSeedancePresets().map(p => p.id)],
    },
    connectionTestSupport: {
      mode: 'billable_confirmation',
      confirmationCopyKey: 'provider.connectionTest.volcengineSeedance.confirmation',
    },
    buildStatus: { state: 'supported' },
  },
  {
    adapterId: 'volcengine.seed-audio',
    contractVersion: 1,
    mediaKind: 'audio',
    supportedProviderDefinitionIds: ['volcengine'],
    supportedConnectionSlotIds: ['audio-generation'],
    endpointSchemaIds: ['endpoint.volcengine-seed-audio.v1', 'endpoint.volcengine-seed-audio-url.v1'],
    credentialSchemaIds: ['credential.volcengine-seed-audio.v1'],
    capabilitySchemaId: 'capability.volcengine.seed-audio.v1',
    modelPolicy: { mode: 'official_preset_only', presetIds: ['preset.volcengine.seed-audio-1.0.v1'] },
    connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' },
    buildStatus: { state: 'supported' },
  },
]

export const builtInAdapterDefinitions = (): readonly AdapterDefinition[] => {
  const presets = builtInModelPresets()
  const definitions = originalAdapterDefinitions().map((definition): AdapterDefinition => ({
    ...definition,
    modelPolicy: definition.modelPolicy.mode === 'compatible_custom_model' ? definition.modelPolicy : {
      ...definition.modelPolicy,
      presetIds: presets.filter(preset => preset.adapterId === definition.adapterId &&
        definition.supportedProviderDefinitionIds.includes(preset.providerDefinitionId)).map(preset => preset.id),
    },
  }))
  return [
    ...extendThirdPartyAdapters(definitions, presets.filter(preset => preset.providerDefinitionId === 'third-party-compatible')),
  ]
}
