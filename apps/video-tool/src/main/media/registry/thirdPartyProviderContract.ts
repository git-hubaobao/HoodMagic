import type { AdapterDefinition, ModelPreset, ProviderDefinition } from './ProviderCapabilityRegistry.types'
import { legacyThirdPartyModelPresets } from './thirdPartyLegacyModelPresets'

export const THIRD_PARTY_PROVIDER_ID = 'third-party-compatible'
export const thirdPartyProviderDefinition: ProviderDefinition = {
  id: THIRD_PARTY_PROVIDER_ID,
  version: 1,
  classification: 'compatible',
  labelKey: 'provider.thirdPartyCompatible.label',
  descriptionKey: 'provider.thirdPartyCompatible.description',
  connectionSlots: [
    {
      slotId: 'audio-generation',
      labelKey: 'provider.connection.speechSynthesis',
      mediaKinds: ['audio'],
      allowedAdapterIds: ['minimax.speech'],
    },
    {
      slotId: 'text-generation',
      labelKey: 'provider.connection.textGeneration',
      mediaKinds: ['text'],
      allowedAdapterIds: ['openai.chat-completions', 'minimax.chat-completions'],
    },
    {
      slotId: 'image-generation',
      labelKey: 'provider.connection.imageGeneration',
      mediaKinds: ['image'],
      allowedAdapterIds: ['openai.images', 'volcengine.ark-images', 'google.gemini-images'],
    },
    {
      slotId: 'video-generation',
      labelKey: 'provider.connection.videoGeneration',
      mediaKinds: ['video'],
      allowedAdapterIds: ['volcengine.seedance', 'minimax.h3', 'bailian.wan'],
    },
  ].map((slot) => ({
    ...slot,
    mediaKinds: slot.mediaKinds as ('text' | 'image' | 'video' | 'audio')[],
    endpointSchemaId: 'endpoint.openai-compatible.v1',
    credentialSchemaId: 'credential.openai-bearer.v1',
    required: false,
  })),
}

/** Preserve old generic connections without importing new official capabilities. */
export const thirdPartyModelPresets = (_presets: readonly ModelPreset[] = []): readonly ModelPreset[] =>
  legacyThirdPartyModelPresets.map(preset => structuredClone(preset))

export const extendThirdPartyAdapters = (
  adapters: readonly AdapterDefinition[],
  presets: readonly ModelPreset[],
): readonly AdapterDefinition[] =>
  adapters.map((adapter) => {
    const matching = presets.filter((preset) => preset.adapterId === adapter.adapterId)
    if (!matching.length) return adapter
    return {
      ...adapter,
      supportedProviderDefinitionIds: [...adapter.supportedProviderDefinitionIds, THIRD_PARTY_PROVIDER_ID],
      endpointSchemaIds: [...new Set([...adapter.endpointSchemaIds, 'endpoint.openai-compatible.v1'])],
      credentialSchemaIds: [...new Set([...adapter.credentialSchemaIds, 'credential.openai-bearer.v1'])],
      modelPolicy:
        adapter.modelPolicy.mode === 'compatible_custom_model'
          ? adapter.modelPolicy
          : {
              ...adapter.modelPolicy,
              presetIds: [...adapter.modelPolicy.presetIds, ...matching.map((preset) => preset.id)],
            },
    }
  })
