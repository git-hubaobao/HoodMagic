import { googleTextPresets } from './googleNativeTextContract'
import { bailianAlternateTextPresets } from './bailianAlternateTextContract'
import { klingImageServicePresets } from './klingImageServiceContract'
import { minimaxAlternateTextPresets } from './minimaxAlternateTextContract'
import { bailianHostedSpeechModelPresets } from './bailianHostedSpeechContract'
import { klingImagePresets } from './klingImageContract'
import { additionalOfficialTextImagePresets } from './officialTextImageExpansion'
import { officialExpandedAudioPresets, additionalMiniMaxSpeechPresets } from './officialExpandedAudioContract'
import { bailianImagePresets } from './bailianImageContract'
import { officialVideoPresets } from './officialVideoManifests'
import { thirdPartyModelPresets } from './thirdPartyProviderContract'
import { officialExpandedVideoPresets } from './officialExpandedVideoContract'
import { bailianAudioPresets } from './bailianAudioContract'
import { otherOfficialAudioPresets } from './otherOfficialAudioContract'
import { seedreamCapabilities, seedreamLitePresets } from './seedreamImageContract'
import { expandedTextPresets } from './expandedTextProviderContract'
import { GPT_IMAGE_PRODUCT_SIZES } from '@hoodmagic/image-core'
import { googleGeminiImagePresets, googleGeminiInteractionsPresets } from './googleGeminiImageContract'
import type { ModelPreset } from './ProviderCapabilityRegistry.types'
import { additionalOfficialSeedancePresets, standardSeedanceValues } from './volcengineVideoContract'
import { REVIEWED_GPT_TEXT_MODELS } from '../textModelCapabilities'

// Source: local OpenAI Create image size contract; >2560x1440 presets are experimental.
// This finite product envelope is intentionally separate from provider-wide API limits.
export const OFFICIAL_OPENAI_IMAGE_SIZES = GPT_IMAGE_PRODUCT_SIZES

// Reviewed client contracts, not a claim that every compatible relay implements these models.
export const GPT_IMAGE_25_MODELS = [
  'gpt-image-2.5-flare',
  'gpt-image-2.5-sunburst',
  'gpt-image-2.5-flare-2026-09-08',
  'gpt-image-2.5-sunburst-2026-09-08',
] as const

const officialModelPresets = (): readonly ModelPreset[] => [
  ...minimaxAlternateTextPresets(),
  ...bailianAlternateTextPresets(),
  ...googleTextPresets(),
  ...klingImagePresets(),
  ...klingImageServicePresets(),
  ...additionalOfficialTextImagePresets(),
  ...officialExpandedAudioPresets(),
  ...bailianHostedSpeechModelPresets(),
  ...additionalMiniMaxSpeechPresets().filter(preset => preset.upstreamModel !== 'speech-2.8-turbo'),
  ...bailianImagePresets(),
  ...officialVideoPresets(),
  ...bailianAudioPresets(),
  ...otherOfficialAudioPresets(),
  ...expandedTextPresets(),
  ...officialExpandedVideoPresets(),
  ...['speech-2.8-hd', 'speech-2.8-turbo'].map((model): ModelPreset => ({
    id: `preset.minimax.${model}.v1`, providerDefinitionId: 'minimax', adapterId: 'minimax.speech', contractVersion: 1,
    upstreamModel: model, mediaKind: 'audio', labelKey: `model.minimax.${model}`, capabilitySchemaId: 'capability.minimax.speech.v1',
    capabilityValues: { operation: 'audio_generation', maxInputChars: 9999, maxOutputDurationSeconds: 1800, maxImageReferences: 0, maxAudioReferences: 0, allowsMixedReferences: false },
    evidence: { sourceKind: 'official_documentation', sourceId: 'minimax-text-to-audio-v2-http', verifiedAt: '2026-09-12', contractRevision: 'minimax_speech_v1' },
  })),
  ...seedreamLitePresets(),
  ...additionalOfficialSeedancePresets(),
  ...googleGeminiImagePresets(),
  ...googleGeminiInteractionsPresets(),
  ...GPT_IMAGE_25_MODELS.map(
    (model): ModelPreset => ({
      id: `preset.openai-compatible.${model}.v1`,
      providerDefinitionId: 'openai-compatible',
      adapterId: 'openai.images',
      contractVersion: 1,
      upstreamModel: model,
      mediaKind: 'image',
      labelKey: `model.openaiCompatible.${model}`,
      capabilitySchemaId: 'capability.openai.images.v1',
      capabilityValues: {
        textToImage: true,
        referenceImage: true,
        maskedEdit: true,
        supportedSizes: [...GPT_IMAGE_PRODUCT_SIZES],
        defaultSize2k: '2048x1152',
        defaultSize4k: '3840x2160',
        sizingRevision: 'gpt-image-product-2026-09-10',
      },
      evidence: {
        sourceKind: 'official_documentation',
        sourceId: 'local-openai-create-image-and-create-image-edit-2026-09-14',
        verifiedAt: '2026-09-14',
        contractRevision: 'openai_images_image25_2026_09_08_v1',
      },
    }),
  ),
  ...REVIEWED_GPT_TEXT_MODELS.map((model): ModelPreset => ({
    id: `preset.openai-compatible.${model}.v1`,
    providerDefinitionId: 'openai-compatible',
    adapterId: 'openai.chat-completions',
    contractVersion: 1,
    upstreamModel: model,
    mediaKind: 'text',
    labelKey: `model.openaiCompatible.${model}`,
    capabilitySchemaId: 'capability.openai.chat-completions.v1',
    capabilityValues: {
      textToText: true,
      supportsImageInput: true,
      tokenParameter: 'max_completion_tokens',
      supportsTemperature: false,
    },
    evidence: {
      sourceKind: 'official_documentation',
      sourceId: `openai-model-${model}-2026-10-15`,
      verifiedAt: '2026-10-15',
      contractRevision: 'openai-gpt6-text-image-client-v1',
    },
  })),
  {
    id: 'preset.openai-compatible.gpt-5.5.v1',
    providerDefinitionId: 'openai-compatible',
    adapterId: 'openai.chat-completions',
    contractVersion: 1,
    upstreamModel: 'gpt-5.5',
    mediaKind: 'text',
    labelKey: 'model.openaiCompatible.gpt55',
    capabilitySchemaId: 'capability.openai.chat-completions.v1',
    capabilityValues: {
      textToText: true,
      supportsImageInput: true,
      maxInputChars: 5_000,
      tokenParameter: 'max_completion_tokens',
      supportsTemperature: false,
    },
    evidence: {
      sourceKind: 'official_documentation',
      sourceId: 'openai-model-gpt-5.5-2026-10-15',
      verifiedAt: '2026-10-15',
      contractRevision: 'openai-gpt55-text-image-client-v1',
    },
  },
  {
    id: 'preset.openai-compatible.gpt-image-2.v1',
    providerDefinitionId: 'openai-compatible',
    adapterId: 'openai.images',
    contractVersion: 1,
    upstreamModel: 'gpt-image-2',
    mediaKind: 'image',
    labelKey: 'model.openaiCompatible.gptImage2',
    capabilitySchemaId: 'capability.openai.images.v1',
    capabilityValues: {
      textToImage: true,
      referenceImage: true,
      maskedEdit: true,
      supportedSizes: [...OFFICIAL_OPENAI_IMAGE_SIZES],
      defaultSize2k: '2048x1152',
      defaultSize4k: '3840x2160',
      sizingRevision: 'gpt-image-product-2026-09-10',
    },
    evidence: {
      sourceKind: 'official_documentation',
      sourceId: 'openai-python-resources-images-gpt-image-2',
      verifiedAt: '2026-09-09',
      contractRevision: 'openai_images_v1',
    },
  },
  {
    id: 'preset.minimax.m3.v1',
    providerDefinitionId: 'minimax',
    adapterId: 'minimax.chat-completions',
    contractVersion: 1,
    upstreamModel: 'MiniMax-M3',
    mediaKind: 'text',
    labelKey: 'model.minimax.m3',
    capabilitySchemaId: 'capability.minimax.chat-completions.v1',
    capabilityValues: {
      textToText: true,
      supportsImageInput: true,
      tokenParameter: 'max_completion_tokens',
      supportsTemperature: true,
    },
    evidence: {
      sourceKind: 'official_documentation',
      sourceId: 'minimax-openai-chat-completions',
      verifiedAt: '2026-09-08',
      contractRevision: 'v1-chat-completions',
    },
  },
  {
    id: 'preset.minimax.image-01.v1',
    providerDefinitionId: 'minimax',
    adapterId: 'minimax.images',
    contractVersion: 1,
    upstreamModel: 'image-01',
    mediaKind: 'image',
    labelKey: 'model.minimax.image01',
    capabilitySchemaId: 'capability.minimax.images.v1',
    capabilityValues: {
      textToImage: true,
      referenceImage: true,
      maskedEdit: false,
      supportedSizes: ['1024x1024', '1280x720', '1152x864', '1248x832', '832x1248', '864x1152', '720x1280', '1344x576'],
    },
    evidence: {
      sourceKind: 'official_documentation',
      sourceId: 'minimax-text-to-image',
      verifiedAt: '2026-09-08',
      contractRevision: 'v1-image-generation',
    },
  },
  {
    id: 'preset.volcengine.ark-seed-2.1-turbo.260628.v1',
    providerDefinitionId: 'volcengine',
    adapterId: 'volcengine.ark-chat-completions',
    contractVersion: 1,
    upstreamModel: 'doubao-seed-2-1-turbo-260628',
    mediaKind: 'text',
    labelKey: 'model.volcengine.arkSeed21Turbo',
    capabilitySchemaId: 'capability.volcengine.ark-chat-completions.v1',
    capabilityValues: {
      textToText: true,
      supportsImageInput: true,
      tokenParameter: 'max_tokens',
      supportsTemperature: false,
    },
    evidence: {
      sourceKind: 'official_documentation',
      sourceId: 'volcengine-ark-model-list-visual-table-and-image-understanding-2026-10-15',
      verifiedAt: '2026-10-15',
      contractRevision: 'ark-seed21-image-inline-v1',
    },
  },
  {
    id: 'preset.volcengine.ark-seed-2.1-pro.260628.v1',
    providerDefinitionId: 'volcengine',
    adapterId: 'volcengine.ark-chat-completions',
    contractVersion: 1,
    upstreamModel: 'doubao-seed-2-1-pro-260628',
    mediaKind: 'text',
    labelKey: 'model.volcengine.arkSeed21Pro',
    capabilitySchemaId: 'capability.volcengine.ark-chat-completions.v1',
    capabilityValues: {
      textToText: true,
      supportsImageInput: true,
      tokenParameter: 'max_tokens',
      supportsTemperature: false,
    },
    evidence: {
      sourceKind: 'official_documentation',
      sourceId: 'volcengine-ark-model-list-visual-table-and-image-understanding-2026-10-15',
      verifiedAt: '2026-10-15',
      contractRevision: 'ark-seed21-image-inline-v1',
    },
  },
  {
    id: 'preset.volcengine.ark-seedream-5.0-pro.260628.v1',
    providerDefinitionId: 'volcengine',
    adapterId: 'volcengine.ark-images',
    contractVersion: 1,
    upstreamModel: 'doubao-seedream-5-0-pro-260628',
    mediaKind: 'image',
    labelKey: 'model.volcengine.arkSeedream50Pro',
    capabilitySchemaId: 'capability.volcengine.ark-images.v1',
    capabilityValues: seedreamCapabilities('doubao-seedream-5-0-pro-260628'),
    evidence: {
      sourceKind: 'official_documentation',
      sourceId: 'volcengine-ark-image-generation',
      verifiedAt: '2026-09-08',
      contractRevision: '2026-09-08',
    },
  },
  {
    id: 'preset.volcengine.seedance-2.0.260128.v1',
    providerDefinitionId: 'volcengine',
    adapterId: 'volcengine.seedance',
    contractVersion: 1,
    upstreamModel: 'doubao-seedance-2-0-260128',
    mediaKind: 'video',
    labelKey: 'model.volcengine.seedance2',
    capabilitySchemaId: 'capability.volcengine.seedance.v1',
    capabilityValues: standardSeedanceValues(),
    evidence: {
      sourceKind: 'official_documentation',
      sourceId: 'volcengine-private-portrait-assets-1783325115-p20-and-create-video-task-1785473505-p4-17',
      verifiedAt: '2026-09-11',
      contractRevision: 'seedance-2-0-260128-official-capabilities-v1',
    },
  },
  {
    id: 'preset.volcengine.seed-audio-1.0.v1',
    providerDefinitionId: 'volcengine',
    adapterId: 'volcengine.seed-audio',
    contractVersion: 1,
    upstreamModel: 'seed-audio-1.0',
    mediaKind: 'audio',
    labelKey: 'model.volcengine.seedAudio10',
    capabilitySchemaId: 'capability.volcengine.seed-audio.v1',
    capabilityValues: {
      operation: 'audio_generation',
      maxInputChars: 3_000,
      maxOutputDurationSeconds: 120,
      maxImageReferences: 1,
      maxAudioReferences: 3,
      allowsMixedReferences: false,
    },
    evidence: {
      sourceKind: 'captured_contract',
      sourceId: 'volcengine-seed-audio-current-contract',
      verifiedAt: '2026-09-03',
      contractRevision: 'volcengine_seed_audio_v1',
    },
  },
]

export const builtInModelPresets = (): readonly ModelPreset[] => { const presets = officialModelPresets(); return [...presets, ...thirdPartyModelPresets(presets)] }
