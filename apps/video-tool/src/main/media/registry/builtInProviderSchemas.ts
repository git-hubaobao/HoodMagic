import { bailianHostedSpeechCapabilitySchemas } from './bailianHostedSpeechContract'
import { officialExpandedAudioCapabilitySchemas } from './officialExpandedAudioContract'
import { bailianImageEndpointSchema } from './bailianImageContract'
import type {
  CredentialSchema,
  EndpointSchema,
  ModelCapabilityFieldDefinition,
  ModelCapabilitySchema,
} from './ProviderCapabilityRegistry.types'

const bearerCredential = (id: string): CredentialSchema => ({
  id,
  version: 1,
  fields: [
    {
      key: 'apiKey',
      labelKey: 'credential.apiKey',
      control: 'secret_text',
      storageClass: 'encrypted',
      required: true,
      minLength: 1,
      maxLength: 16_384,
      autocomplete: 'current-password',
    },
  ],
})

export const builtInCredentialSchemas = (): readonly CredentialSchema[] => [
  bearerCredential('credential.google-api-key.v1'),
  bearerCredential('credential.openai-bearer.v1'),
  bearerCredential('credential.volcengine-ark.v1'),
  bearerCredential('credential.minimax-bearer.v1'),
  bearerCredential('credential.volcengine-seed-audio.v1'),
]

export const builtInEndpointSchemas = (): readonly EndpointSchema[] => [
  bailianImageEndpointSchema,
  { id: 'endpoint.bailian-hosted-speech.v1', version: 1, mode: 'custom_base_url', fields: [{ key: 'baseUrl', labelKey: 'endpoint.baseUrl', control: 'text', required: true, maxLength: 2048 }], resolverId: 'resolver.bailian-hosted-speech.custom-base-url.v1' },
  { id: 'endpoint.kling.v1', version: 1, mode: 'custom_base_url', fields: [{ key: 'baseUrl', labelKey: 'endpoint.baseUrl', control: 'text', required: true, maxLength: 2048 }], resolverId: 'resolver.kling.custom-base-url.v1' },
  { id: 'endpoint.bailian-wan.v1', version: 1, mode: 'custom_base_url', fields: [{ key: 'baseUrl', labelKey: 'endpoint.baseUrl', control: 'text', required: true, maxLength: 2048 }], resolverId: 'resolver.bailian-wan.custom-base-url.v1' },
  { id: 'endpoint.bailian-audio.v1', version: 1, mode: 'custom_base_url', fields: [{ key: 'baseUrl', labelKey: 'endpoint.baseUrl', control: 'text', required: true, maxLength: 2048 }], resolverId: 'resolver.bailian-audio.custom-base-url.v1' },
  { id: 'endpoint.volcengine-seed-tts-url.v1', version: 1, mode: 'custom_base_url',
    fields: [{ key: 'baseUrl', labelKey: 'endpoint.baseUrl', control: 'text', required: true, maxLength: 2048 }],
    resolverId: 'resolver.volcengine-seed-tts-url.custom-base-url.v1' },
  {
    id: 'endpoint.google-gemini.v1',
    version: 1,
    mode: 'custom_base_url',
    fields: [{ key: 'baseUrl', labelKey: 'endpoint.baseUrl', control: 'text', required: true, maxLength: 2_048 }],
    resolverId: 'resolver.google-gemini.custom-base-url.v1',
  },
  {
    id: 'endpoint.openai-compatible.v1',
    version: 1,
    mode: 'custom_base_url',
    fields: [
      { key: 'baseUrl', labelKey: 'endpoint.baseUrl', control: 'text', required: true, maxLength: 2_048 },
      { key: 'textOutputTokenLimit', labelKey: 'endpoint.textOutputTokenLimit', control: 'text', required: false, maxLength: 7, advanced: true },
      {
        key: 'textProtocol', labelKey: 'endpoint.textProtocol', control: 'select',
        required: false, maxLength: 32, advanced: true, defaultValue: 'chat-completions',
        options: [
          { value: 'chat-completions', labelKey: 'capability.protocol.chatCompletions' },
          { value: 'responses', labelKey: 'capability.protocol.responses' },
        ],
      },
      {
        key: 'chatTokenParameter', labelKey: 'endpoint.chatTokenParameter', control: 'select',
        required: false, maxLength: 32, advanced: true, defaultValue: 'max_completion_tokens',
        options: [
          { value: 'max_tokens', labelKey: 'capability.tokenParameter.maxTokens' },
          { value: 'max_completion_tokens', labelKey: 'capability.tokenParameter.maxCompletionTokens' },
        ],
      },
    ],
    resolverId: 'resolver.openai-compatible.custom-base-url.v1',
  },
  {
    id: 'endpoint.volcengine-ark.v1',
    version: 1,
    mode: 'regional_official',
    fields: [
      {
        key: 'region',
        labelKey: 'endpoint.region',
        control: 'select',
        required: true,
        maxLength: 64,
        options: [{ value: 'cn-beijing', labelKey: 'endpoint.region.cnBeijing' }],
      },
    ],
    resolverId: 'resolver.volcengine-ark.region.v1',
  },
  {
    id: 'endpoint.minimax-h3.v1',
    version: 1,
    mode: 'custom_base_url',
    fields: [{ key: 'baseUrl', labelKey: 'endpoint.baseUrl', control: 'text', required: true, maxLength: 2_048 }],
    resolverId: 'resolver.minimax-h3.custom-base-url.v1',
  },
  {
    id: 'endpoint.volcengine-seed-audio.v1',
    version: 1,
    mode: 'fixed_official',
    fields: [],
    resolverId: 'resolver.volcengine-seed-audio.fixed-official.v1',
  },
  {
    id: 'endpoint.volcengine-seedance-url.v1',
    version: 1,
    mode: 'custom_base_url',
    fields: [{ key: 'baseUrl', labelKey: 'endpoint.baseUrl', control: 'text', required: true, maxLength: 2_048 }],
    resolverId: 'resolver.volcengine-seedance-url.custom-base-url.v1',
  },
  {
    id: 'endpoint.volcengine-seed-audio-url.v1',
    version: 1,
    mode: 'custom_base_url',
    fields: [{ key: 'baseUrl', labelKey: 'endpoint.baseUrl', control: 'text', required: true, maxLength: 2_048 }],
    resolverId: 'resolver.volcengine-seed-audio-url.custom-base-url.v1',
  },
]

const videoCapabilityFields = (): readonly ModelCapabilityFieldDefinition[] => [
  ...['supportsTextToVideo', 'supportsAvatar', 'supportsLipSync', 'supportsMotionControl', 'supportsEdit', 'supportsExtend'].map((key): ModelCapabilityFieldDefinition => ({ key, labelKey: `capability.${key}`, valueType: 'boolean', required: false })),
  {
    key: 'videoCapabilityRevision',
    labelKey: 'capability.videoCapabilityRevision',
    valueType: 'integer',
    required: false,
    minimum: 1,
    maximum: 100,
  },
  ...['supportsSeed', 'supportsWatermark', 'supportsCameraFixed'].map(
    (key): ModelCapabilityFieldDefinition => ({
      key,
      labelKey: `capability.${key}`,
      valueType: 'boolean',
      required: false,
    }),
  ),
  {
    key: 'supportedResolutions',
    labelKey: 'capability.supportedResolutions',
    valueType: 'string_array',
    required: false,
    options: [
      { value: '360p', labelKey: 'resolution.360p' },
      { value: '540p', labelKey: 'resolution.540p' },
      { value: '512p', labelKey: 'resolution.512p' },
      { value: '480p', labelKey: 'resolution.480p' },
      { value: '720p', labelKey: 'resolution.720p' },
      { value: '1080p', labelKey: 'resolution.1080p' },
      { value: '768p', labelKey: 'resolution.768p' },
      { value: '2k', labelKey: 'resolution.2k' },
      { value: '4k', labelKey: 'resolution.4k' },
    ],
  },
  {
    key: 'supportedRatios',
    labelKey: 'capability.supportedRatios',
    valueType: 'string_array',
    required: false,
    options: [
      { value: 'adaptive', labelKey: 'ratio.adaptive' },
      { value: '16:9', labelKey: 'ratio.16x9' },
      { value: '9:16', labelKey: 'ratio.9x16' },
      { value: '1:1', labelKey: 'ratio.1x1' },
      { value: '4:3', labelKey: 'ratio.4x3' },
      { value: '3:4', labelKey: 'ratio.3x4' },
      { value: '21:9', labelKey: 'ratio.21x9' },
    ],
  },
  {
    key: 'durationMin',
    labelKey: 'capability.durationMin',
    valueType: 'integer',
    required: false,
    minimum: 1,
    maximum: 300,
  },
  {
    key: 'durationMax',
    labelKey: 'capability.durationMax',
    valueType: 'integer',
    required: false,
    minimum: 1,
    maximum: 300,
  },
  {
    key: 'allowSmartDuration',
    labelKey: 'capability.allowSmartDuration',
    valueType: 'boolean',
    required: false,
  },
  { key: 'supportsAudio', labelKey: 'capability.supportsAudio', valueType: 'boolean', required: false },
  { key: 'supportsWebSearch', labelKey: 'capability.supportsWebSearch', valueType: 'boolean', required: false },
  { key: 'supportsLastFrame', labelKey: 'capability.supportsLastFrame', valueType: 'boolean', required: false },
  {
    key: 'supportsOmniReference',
    labelKey: 'capability.supportsOmniReference',
    valueType: 'boolean',
    required: false,
  },
  { key: 'supportsFirstFrame', labelKey: 'capability.supportsFirstFrame', valueType: 'boolean', required: false },
  {
    key: 'supportsFirstLastFrame',
    labelKey: 'capability.supportsFirstLastFrame',
    valueType: 'boolean',
    required: false,
  },
]

const textCapabilityFields = (supportsResponses = false): readonly ModelCapabilityFieldDefinition[] => [
  { key: 'maxOutputTokens', labelKey: 'capability.maxOutputTokens', valueType: 'integer', required: false, minimum: 1, maximum: 1_000_000 },
  { key: 'textToText', labelKey: 'capability.textToText', valueType: 'boolean', required: true },
  {
    key: 'protocol',
    labelKey: 'capability.protocol',
    valueType: 'string',
    required: false,
    options: [
      { value: 'chat-completions', labelKey: 'capability.protocol.chatCompletions' },
      ...(supportsResponses ? [{ value: 'responses', labelKey: 'capability.protocol.responses' }] : []),
    ],
  },
  { key: 'supportsImageInput', labelKey: 'capability.supportsImageInput', valueType: 'boolean', required: false },
  {
    key: 'maxInputChars',
    labelKey: 'capability.maxInputChars',
    valueType: 'integer',
    required: false,
    minimum: 1,
    maximum: 1_000_000,
  },
  {
    key: 'tokenParameter',
    labelKey: 'capability.tokenParameter',
    valueType: 'string',
    required: false,
    options: [
      { value: 'max_tokens', labelKey: 'capability.tokenParameter.maxTokens' },
      { value: 'max_completion_tokens', labelKey: 'capability.tokenParameter.maxCompletionTokens' },
      ...(supportsResponses ? [{ value: 'max_output_tokens', labelKey: 'capability.tokenParameter.maxOutputTokens' }] : []),
    ],
  },
  { key: 'supportsTemperature', labelKey: 'capability.supportsTemperature', valueType: 'boolean', required: false },
]

const imageCapabilityFields = (): readonly ModelCapabilityFieldDefinition[] => [
  {
    key: 'imageEditEncoding', labelKey: 'capability.imageEditEncoding', valueType: 'string', required: false,
    options: [
      { value: 'multipart', labelKey: 'capability.imageEditEncoding.multipart' },
      { value: 'json-images', labelKey: 'capability.imageEditEncoding.jsonImages' },
    ],
  },
  { key: 'sizingRevision', labelKey: 'capability.sizingRevision', valueType: 'string', required: false },
  { key: 'textToImage', labelKey: 'capability.textToImage', valueType: 'boolean', required: true },
  { key: 'referenceImage', labelKey: 'capability.referenceImage', valueType: 'boolean', required: true },
  { key: 'maskedEdit', labelKey: 'capability.maskedEdit', valueType: 'boolean', required: true },
  {
    key: 'supportedSizes',
    labelKey: 'capability.supportedSizes',
    valueType: 'string_array',
    required: false,
  },
  {
    key: 'defaultSize2k',
    labelKey: 'capability.defaultSize2k',
    valueType: 'string',
    required: false,
  },
  {
    key: 'defaultSize4k',
    labelKey: 'capability.defaultSize4k',
    valueType: 'string',
    required: false,
  },
]

export const builtInModelCapabilitySchemas = (): readonly ModelCapabilitySchema[] => [
  { id: 'capability.kling.images.v1', version: 1, mediaKind: 'image', fields: imageCapabilityFields() },
  ...officialExpandedAudioCapabilitySchemas(),
  ...bailianHostedSpeechCapabilitySchemas(),
  { id: 'capability.bailian.images.v1', version: 1, mediaKind: 'image', fields: imageCapabilityFields() },
  { id: 'capability.kling.video.v1', version: 1, mediaKind: 'video', fields: videoCapabilityFields() },
  { id: 'capability.google.video.v1', version: 1, mediaKind: 'video', fields: videoCapabilityFields() },
  ...(['bailian.speech-synthesizer', 'bailian.qwen-audio', 'bailian.fun-music', 'volcengine.seed-tts', 'minimax.music'] as const).map((adapterId): ModelCapabilitySchema => ({
    id: `capability.${adapterId}.v1`, version: 1, mediaKind: 'audio',
    fields: [
      { key: 'operation', labelKey: 'capability.operation', valueType: 'string', required: true,
        options: [{ value: 'audio_generation', labelKey: 'capability.operation.audioGeneration' }] },
      ...['maxInputChars', 'maxOutputDurationSeconds', 'maxImageReferences', 'maxAudioReferences'].map((key): ModelCapabilityFieldDefinition =>
        ({ key, labelKey: `capability.${key}`, valueType: 'integer', required: true, minimum: 0, maximum: 10000 })),
      { key: 'allowsMixedReferences', labelKey: 'capability.allowsMixedReferences', valueType: 'boolean', required: true },
    ],
  })),
  { id: 'capability.minimax.h3.v1', version: 1, mediaKind: 'video', fields: videoCapabilityFields() },
  { id: 'capability.bailian.wan.v1', version: 1, mediaKind: 'video', fields: videoCapabilityFields() },
  { id: 'capability.minimax.speech.v1', version: 1, mediaKind: 'audio', fields: [
    { key: 'operation', labelKey: 'capability.operation', valueType: 'string', required: true, options: [{value: 'audio_generation', labelKey: 'provider.connection.speechSynthesis'}] },
    ...['maxInputChars', 'maxOutputDurationSeconds', 'maxImageReferences', 'maxAudioReferences'].map((key): ModelCapabilityFieldDefinition => ({ key, labelKey: `capability.${key}`, valueType: 'integer', required: true, minimum: 0, maximum: 10000 })),
    { key: 'allowsMixedReferences', labelKey: 'capability.allowsMixedReferences', valueType: 'boolean', required: true },
  ] },
  { id: 'capability.google.gemini-images.v1', version: 1, mediaKind: 'image', fields: imageCapabilityFields() },
  { id: 'capability.google.gemini-interactions.v1', version: 1, mediaKind: 'image', fields: imageCapabilityFields() },
  {
    id: 'capability.openai.chat-completions.v1',
    version: 1,
    mediaKind: 'text',
    fields: textCapabilityFields(true),
  },
  {
    id: 'capability.openai.images.v1',
    version: 1,
    mediaKind: 'image',
    fields: [
      {
        key: 'imageEditEncoding', labelKey: 'capability.imageEditEncoding', valueType: 'string', required: false,
        options: [
          { value: 'multipart', labelKey: 'capability.imageEditEncoding.multipart' },
          { value: 'json-images', labelKey: 'capability.imageEditEncoding.jsonImages' },
        ],
      },
      { key: 'sizingRevision', labelKey: 'capability.sizingRevision', valueType: 'string', required: false },
      { key: 'textToImage', labelKey: 'capability.textToImage', valueType: 'boolean', required: true },
      { key: 'referenceImage', labelKey: 'capability.referenceImage', valueType: 'boolean', required: true },
      { key: 'maskedEdit', labelKey: 'capability.maskedEdit', valueType: 'boolean', required: true },
      {
        key: 'supportedSizes',
        labelKey: 'capability.supportedSizes',
        valueType: 'string_array',
        // Historical V1 records lack this field. Main fails closed until the
        // exact built-in legacy snapshot reconciliation adds reviewed values.
        required: false,
      },
      {
        key: 'defaultSize2k',
        labelKey: 'capability.defaultSize2k',
        valueType: 'string',
        required: false,
      },
      {
        key: 'defaultSize4k',
        labelKey: 'capability.defaultSize4k',
        valueType: 'string',
        required: false,
      },
    ],
  },
  { id: 'capability.bailian.responses.v1', version: 1, mediaKind: 'text', fields: textCapabilityFields(true) },
  {
    id: 'capability.minimax.responses.v1', version: 1, mediaKind: 'text', fields: textCapabilityFields(true),
  },
  {
    id: 'capability.minimax.chat-completions.v1',
    version: 1,
    mediaKind: 'text',
    fields: textCapabilityFields(),
  },
  {
    id: 'capability.minimax.images.v1',
    version: 1,
    mediaKind: 'image',
    fields: imageCapabilityFields(),
  },
  {
    id: 'capability.volcengine.ark-chat-completions.v1',
    version: 1,
    mediaKind: 'text',
    fields: textCapabilityFields(),
  },
  {
    id: 'capability.volcengine.ark-images.v1',
    version: 1,
    mediaKind: 'image',
    fields: imageCapabilityFields(),
  },
  { id: 'capability.volcengine.seedance.v1', version: 1, mediaKind: 'video', fields: videoCapabilityFields() },
  {
    id: 'capability.volcengine.seed-audio.v1',
    version: 1,
    mediaKind: 'audio',
    fields: [
      {
        key: 'operation',
        labelKey: 'capability.operation',
        valueType: 'string',
        required: true,
        options: [{ value: 'audio_generation', labelKey: 'capability.operation.audioGeneration' }],
      },
      {
        key: 'maxInputChars',
        labelKey: 'capability.maxInputChars',
        valueType: 'integer',
        required: true,
        minimum: 1,
        maximum: 3_000,
      },
      {
        key: 'maxOutputDurationSeconds',
        labelKey: 'capability.maxOutputDurationSeconds',
        valueType: 'integer',
        required: true,
        minimum: 1,
        maximum: 120,
      },
      {
        key: 'maxImageReferences',
        labelKey: 'capability.maxImageReferences',
        valueType: 'integer',
        required: true,
        minimum: 0,
        maximum: 1,
      },
      {
        key: 'maxAudioReferences',
        labelKey: 'capability.maxAudioReferences',
        valueType: 'integer',
        required: true,
        minimum: 0,
        maximum: 3,
      },
      {
        key: 'allowsMixedReferences',
        labelKey: 'capability.allowsMixedReferences',
        valueType: 'boolean',
        required: true,
      },
    ],
  },
]
