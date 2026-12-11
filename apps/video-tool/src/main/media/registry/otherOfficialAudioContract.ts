import type { ModelPreset } from './ProviderCapabilityRegistry.types'

/** Catalog snapshots are exact protocol IDs, never a model-name prefix rule. */
export const otherOfficialAudioPresets = (): readonly ModelPreset[] => [
  ...(['cosyvoice-v3.5-plus', 'cosyvoice-v3.5-flash', 'cosyvoice-v3-plus', 'cosyvoice-v3-flash', 'cosyvoice-v2'] as const).map((model): ModelPreset => ({
    id: `preset.bailian.${model}.v1`, providerDefinitionId: 'bailian', adapterId: 'bailian.speech-synthesizer', contractVersion: 1,
    upstreamModel: model, mediaKind: 'audio', labelKey: `model.bailian.${model}`, capabilitySchemaId: 'capability.bailian.speech-synthesizer.v1',
    capabilityValues: { operation: 'audio_generation', maxInputChars: 2000, maxOutputDurationSeconds: 300, maxImageReferences: 0, maxAudioReferences: 0, allowsMixedReferences: false },
    evidence: { sourceKind: 'official_documentation', sourceId: 'bailian-cosyvoice-http-speech-synthesizer', verifiedAt: '2026-10-16', contractRevision: 'bailian.speech-synthesizer.v1' },
  })),

  {
    id: 'preset.volcengine.seed-tts-2.0.v1',
    providerDefinitionId: 'volcengine',
    adapterId: 'volcengine.seed-tts',
    contractVersion: 1,
    upstreamModel: 'seed-tts-2.0',
    mediaKind: 'audio',
    labelKey: 'model.volcengine.seed-tts-2.0',
    capabilitySchemaId: 'capability.volcengine.seed-tts.v1',
    capabilityValues: {
      operation: 'audio_generation',
      maxInputChars: 3000,
      maxOutputDurationSeconds: 300,
      maxImageReferences: 0,
      maxAudioReferences: 0,
      allowsMixedReferences: false,
    },
    evidence: {
      sourceKind: 'official_documentation',
      sourceId: 'volcengine-seed-tts-2.0-http-unidirectional',
      verifiedAt: '2026-09-23',
      contractRevision: 'volcengine.seed-tts.v1',
    },
  },
  ...(['music-3.0', 'music-2.6', 'music-cover'] as const).map(
    (model): ModelPreset => ({
      id: `preset.minimax.${model}.v1`,
      providerDefinitionId: 'minimax',
      adapterId: 'minimax.music',
      contractVersion: 1,
      upstreamModel: model,
      mediaKind: 'audio',
      labelKey: `model.minimax.${model}`,
      capabilitySchemaId: 'capability.minimax.music.v1',
      capabilityValues: {
        operation: 'audio_generation',
        maxInputChars: model === 'music-cover' ? 300 : 2000,
        // A conservative local output ceiling; not a provider duration option.
        maxOutputDurationSeconds: 360,
        maxImageReferences: 0,
        maxAudioReferences: model === 'music-cover' ? 1 : 0,
        allowsMixedReferences: false,
      },
      evidence: {
        sourceKind: 'official_documentation',
        sourceId: 'minimax-music-generation-and-cover-api',
        verifiedAt: '2026-09-23',
        contractRevision: `minimax.${model}.v1`,
      },
    }),
  ),
]
