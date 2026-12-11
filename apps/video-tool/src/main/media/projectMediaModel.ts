import type { MediaModelConfig } from '@hoodmagic/image-core'

export const projectMediaModel = (model: MediaModelConfig): MediaModelConfig => {
  if (model.mediaKind === 'text') {
    return {
      id: model.id,
      providerId: model.providerId,
      mediaKind: 'text',
      label: model.label,
      upstreamModel: model.upstreamModel,
      protocol: 'openai-llm',
      enabled: model.enabled,
      capabilities: {
        textToText: model.capabilities.textToText,
        ...(model.capabilities.tokenParameter === undefined
          ? {}
          : { tokenParameter: model.capabilities.tokenParameter }),
        ...(model.capabilities.supportsTemperature === undefined
          ? {}
          : { supportsTemperature: model.capabilities.supportsTemperature }),
        ...(model.capabilities.supportsImageInput === undefined
          ? {}
          : { supportsImageInput: model.capabilities.supportsImageInput }),
        ...(model.capabilities.maxInputChars === undefined ? {} : { maxInputChars: model.capabilities.maxInputChars }),
      },
    }
  }
  if (model.mediaKind === 'image') {
    return {
      id: model.id,
      providerId: model.providerId,
      mediaKind: 'image',
      label: model.label,
      upstreamModel: model.upstreamModel,
      protocol: 'openai-images',
      enabled: model.enabled,
      capabilities: {
        textToImage: model.capabilities.textToImage,
        referenceImage: model.capabilities.referenceImage,
        maskedEdit: model.capabilities.maskedEdit,
      },
      supportedSizes: [...model.supportedSizes],
      supportedQualities: [...model.supportedQualities],
      supportedFormats: [...model.supportedFormats],
      maxOutputCount: model.maxOutputCount,
      maxReferenceImages: model.maxReferenceImages,
    }
  }
  if (model.mediaKind === 'audio') {
    const capabilities =
      model.capabilities.operation === 'audio_generation'
        ? {
            operation: 'audio_generation' as const,
            voices: [],
            formats: [],
            supportsSpeed: false,
            maxInputChars: model.capabilities.maxInputChars,
            supportsStreaming: false,
            ...(model.capabilities.maxOutputDurationSeconds === undefined
              ? {}
              : { maxOutputDurationSeconds: model.capabilities.maxOutputDurationSeconds }),
            ...(model.capabilities.referencePolicy === undefined
              ? {}
              : {
                  referencePolicy: {
                    acceptedMedia: [...model.capabilities.referencePolicy.acceptedMedia],
                    maxByMedia: { ...model.capabilities.referencePolicy.maxByMedia },
                    ...(model.capabilities.referencePolicy.maxBytesPerReference === undefined
                      ? {}
                      : { maxBytesPerReference: model.capabilities.referencePolicy.maxBytesPerReference }),
                    ...(model.capabilities.referencePolicy.maxAudioDurationSeconds === undefined
                      ? {}
                      : { maxAudioDurationSeconds: model.capabilities.referencePolicy.maxAudioDurationSeconds }),
                    ...(model.capabilities.referencePolicy.imageMimeTypes === undefined
                      ? {}
                      : { imageMimeTypes: [...model.capabilities.referencePolicy.imageMimeTypes] }),
                    ...(model.capabilities.referencePolicy.audioFormats === undefined
                      ? {}
                      : { audioFormats: [...model.capabilities.referencePolicy.audioFormats] }),
                    allowsMixedMedia: model.capabilities.referencePolicy.allowsMixedMedia,
                  },
                }),
            ...(model.capabilities.parameterSchemaId === undefined
              ? {}
              : { parameterSchemaId: model.capabilities.parameterSchemaId }),
            ...(model.capabilities.promptReferenceMode === undefined
              ? {}
              : { promptReferenceMode: model.capabilities.promptReferenceMode }),
          }
        : {
            operation: 'text_to_speech' as const,
            voices: [...model.capabilities.voices],
            formats: [...model.capabilities.formats],
            supportsSpeed: model.capabilities.supportsSpeed,
            ...(model.capabilities.speedRange === undefined
              ? {}
              : { speedRange: { ...model.capabilities.speedRange } }),
            maxInputChars: model.capabilities.maxInputChars,
            supportsStreaming: model.capabilities.supportsStreaming,
            ...(model.capabilities.languages === undefined ? {} : { languages: [...model.capabilities.languages] }),
          }
    return {
      id: model.id,
      providerId: model.providerId,
      mediaKind: 'audio',
      label: model.label,
      upstreamModel: model.upstreamModel,
      protocol: model.protocol,
      enabled: model.enabled,
      capabilities,
    }
  }
  return {
    id: model.id,
    providerId: model.providerId,
    mediaKind: 'video',
    label: model.label,
    upstreamModel: model.upstreamModel,
    protocol: model.protocol,
    enabled: model.enabled,
    capabilities: {
      supportedResolutions: [...model.capabilities.supportedResolutions],
      supportedRatios: [...model.capabilities.supportedRatios],
      durationMin: model.capabilities.durationMin,
      durationMax: model.capabilities.durationMax,
      supportsAudio: model.capabilities.supportsAudio,
      supportsWebSearch: model.capabilities.supportsWebSearch,
      supportsLastFrame: model.capabilities.supportsLastFrame,
      ...(model.capabilities.allowSmartDuration === undefined
        ? {}
        : { allowSmartDuration: model.capabilities.allowSmartDuration }),
    },
  }
}
