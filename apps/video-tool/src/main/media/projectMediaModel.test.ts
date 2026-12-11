import { describe, expect, it } from 'vitest'

import { projectMediaModel } from './projectMediaModel'

describe('projectMediaModel', () => {
  it('preserves explicit text capability metadata in the public DTO', () => {
    expect(
      projectMediaModel({
        id: 'text-1',
        providerId: 'provider-1',
        mediaKind: 'text',
        label: 'Text',
        upstreamModel: 'opaque-text',
        protocol: 'openai-llm',
        enabled: true,
        capabilities: {
          textToText: true,
          tokenParameter: 'max_tokens',
          supportsTemperature: true,
          supportsImageInput: true,
          maxInputChars: 16_000,
        },
      }),
    ).toMatchObject({
      capabilities: {
        textToText: true,
        tokenParameter: 'max_tokens',
        supportsTemperature: true,
        supportsImageInput: true,
        maxInputChars: 16_000,
      },
    })
  })

  it('preserves a generative audio capability without projecting it as legacy speech', () => {
    expect(
      projectMediaModel({
        id: 'audio-1',
        providerId: 'provider-1',
        mediaKind: 'audio',
        label: 'Audio generation',
        upstreamModel: 'seed-audio-1.0',
        protocol: 'volcengine-audio-generation',
        enabled: true,
        capabilities: {
          operation: 'audio_generation',
          voices: [],
          formats: [],
          supportsSpeed: false,
          maxInputChars: 3000,
          supportsStreaming: false,
          maxOutputDurationSeconds: 120,
          parameterSchemaId: 'volcengine_seed_audio_v1',
          promptReferenceMode: 'ordered_audio_mentions',
          referencePolicy: {
            acceptedMedia: ['image', 'audio'],
            maxByMedia: { image: 1, audio: 3 },
            maxBytesPerReference: 10 * 1024 * 1024,
            maxAudioDurationSeconds: 30,
            imageMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
            audioFormats: ['mp3', 'wav', 'opus'],
            allowsMixedMedia: false,
          },
        },
      }),
    ).toMatchObject({
      protocol: 'volcengine-audio-generation',
      capabilities: {
        operation: 'audio_generation',
        maxInputChars: 3000,
        maxOutputDurationSeconds: 120,
        parameterSchemaId: 'volcengine_seed_audio_v1',
        promptReferenceMode: 'ordered_audio_mentions',
        referencePolicy: { maxByMedia: { image: 1, audio: 3 }, allowsMixedMedia: false },
      },
    })
  })
})
