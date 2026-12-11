import type { ModelPreset } from './ProviderCapabilityRegistry.types'

/** Frozen pre-profile contracts. Never derive relay capabilities from official model declarations. */
export const legacyThirdPartyModelPresets: readonly ModelPreset[] = [
  {
    "id": "preset.third-party.bailian.qwen3.8-max.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "openai.chat-completions",
    "contractVersion": 1,
    "upstreamModel": "qwen3.8-max",
    "mediaKind": "text",
    "labelKey": "model.bailian.qwen3.8-max",
    "capabilitySchemaId": "capability.openai.chat-completions.v1",
    "capabilityValues": {
      "textToText": true,
      "supportsImageInput": false,
      "maxInputChars": 32000,
      "tokenParameter": "max_tokens",
      "supportsTemperature": false
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "docs/THIRD_PARTY_EXACT_TEXT_CONTRACTS_2026_09_29.md",
      "verifiedAt": "2026-09-29",
      "contractRevision": "third-party-reviewed-basic-text-v1"
    }
  },
  {
    "id": "preset.third-party.deepseek.deepseek-v4-pro.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "openai.chat-completions",
    "contractVersion": 1,
    "upstreamModel": "deepseek-v4-pro",
    "mediaKind": "text",
    "labelKey": "model.deepseek.deepseek-v4-pro",
    "capabilitySchemaId": "capability.openai.chat-completions.v1",
    "capabilityValues": {
      "textToText": true,
      "supportsImageInput": false,
      "maxInputChars": 32000,
      "tokenParameter": "max_tokens",
      "supportsTemperature": false
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "docs/THIRD_PARTY_EXACT_TEXT_CONTRACTS_2026_09_29.md",
      "verifiedAt": "2026-09-29",
      "contractRevision": "third-party-reviewed-basic-text-v1"
    }
  },
  {
    "id": "preset.third-party.minimax.h3.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "minimax.h3",
    "contractVersion": 1,
    "upstreamModel": "MiniMax-H3",
    "mediaKind": "video",
    "labelKey": "model.minimax.h3",
    "capabilitySchemaId": "capability.minimax.h3.v1",
    "capabilityValues": {
      "supportedResolutions": [
        "768p",
        "2k"
      ],
      "supportedRatios": [
        "adaptive",
        "21:9",
        "16:9",
        "4:3",
        "1:1",
        "3:4",
        "9:16"
      ],
      "durationMin": 4,
      "durationMax": 15,
      "allowSmartDuration": false,
      "supportsAudio": false,
      "supportsWebSearch": false,
      "supportsLastFrame": false,
      "supportsOmniReference": true,
      "supportsFirstFrame": true,
      "supportsFirstLastFrame": true,
      "supportsWatermark": true,
      "supportsSeed": false,
      "supportsCameraFixed": false
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-provider-documents-20260926",
      "verifiedAt": "2026-09-26",
      "contractRevision": "third-party-v1"
    }
  },
  {
    "id": "preset.third-party.minimax.h3-max.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "minimax.h3",
    "contractVersion": 1,
    "upstreamModel": "MiniMax-H3-Max",
    "mediaKind": "video",
    "labelKey": "model.minimax.h3Max",
    "capabilitySchemaId": "capability.minimax.h3.v1",
    "capabilityValues": {
      "supportedResolutions": [
        "480p",
        "768p"
      ],
      "supportedRatios": [
        "adaptive",
        "21:9",
        "16:9",
        "4:3",
        "1:1",
        "3:4",
        "9:16"
      ],
      "durationMin": 5,
      "durationMax": 15,
      "allowSmartDuration": false,
      "supportsAudio": false,
      "supportsWebSearch": false,
      "supportsLastFrame": false,
      "supportsOmniReference": false,
      "supportsFirstFrame": true,
      "supportsFirstLastFrame": true,
      "supportsWatermark": true,
      "supportsSeed": false,
      "supportsCameraFixed": false
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-provider-documents-20260926",
      "verifiedAt": "2026-09-26",
      "contractRevision": "third-party-v1"
    }
  },
  {
    "id": "preset.third-party.bailian.wan3.0-video.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "bailian.wan",
    "contractVersion": 1,
    "upstreamModel": "wan3.0-video",
    "mediaKind": "video",
    "labelKey": "model.bailian.wan30",
    "capabilitySchemaId": "capability.bailian.wan.v1",
    "capabilityValues": {
      "supportedResolutions": [
        "480p",
        "720p",
        "1080p"
      ],
      "supportedRatios": [
        "adaptive",
        "16:9",
        "4:3",
        "1:1",
        "3:4",
        "9:16"
      ],
      "durationMin": 2,
      "durationMax": 30,
      "allowSmartDuration": true,
      "supportsAudio": false,
      "supportsWebSearch": false,
      "supportsLastFrame": false,
      "supportsOmniReference": true,
      "supportsFirstFrame": true,
      "supportsFirstLastFrame": true,
      "supportsWatermark": true,
      "supportsSeed": true,
      "supportsCameraFixed": false
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-provider-documents-20260926",
      "verifiedAt": "2026-09-26",
      "contractRevision": "third-party-v1"
    }
  },
  {
    "id": "preset.third-party.bailian.wan3.0-video-prime.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "bailian.wan",
    "contractVersion": 1,
    "upstreamModel": "wan3.0-video-prime",
    "mediaKind": "video",
    "labelKey": "model.bailian.wan30Prime",
    "capabilitySchemaId": "capability.bailian.wan.v1",
    "capabilityValues": {
      "supportedResolutions": [
        "480p",
        "720p",
        "1080p"
      ],
      "supportedRatios": [
        "adaptive",
        "16:9",
        "4:3",
        "1:1",
        "3:4",
        "9:16"
      ],
      "durationMin": 2,
      "durationMax": 30,
      "allowSmartDuration": true,
      "supportsAudio": false,
      "supportsWebSearch": false,
      "supportsLastFrame": false,
      "supportsOmniReference": true,
      "supportsFirstFrame": true,
      "supportsFirstLastFrame": true,
      "supportsWatermark": true,
      "supportsSeed": true,
      "supportsCameraFixed": false
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-provider-documents-20260926",
      "verifiedAt": "2026-09-26",
      "contractRevision": "third-party-v1"
    }
  },
  {
    "id": "preset.third-party.minimax.speech-2.8-hd.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "minimax.speech",
    "contractVersion": 1,
    "upstreamModel": "speech-2.8-hd",
    "mediaKind": "audio",
    "labelKey": "model.minimax.speech-2.8-hd",
    "capabilitySchemaId": "capability.minimax.speech.v1",
    "capabilityValues": {
      "operation": "audio_generation",
      "maxInputChars": 9999,
      "maxOutputDurationSeconds": 1800,
      "maxImageReferences": 0,
      "maxAudioReferences": 0,
      "allowsMixedReferences": false
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-provider-documents-20260926",
      "verifiedAt": "2026-09-26",
      "contractRevision": "third-party-v1"
    }
  },
  {
    "id": "preset.third-party.minimax.speech-2.8-turbo.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "minimax.speech",
    "contractVersion": 1,
    "upstreamModel": "speech-2.8-turbo",
    "mediaKind": "audio",
    "labelKey": "model.minimax.speech-2.8-turbo",
    "capabilitySchemaId": "capability.minimax.speech.v1",
    "capabilityValues": {
      "operation": "audio_generation",
      "maxInputChars": 9999,
      "maxOutputDurationSeconds": 1800,
      "maxImageReferences": 0,
      "maxAudioReferences": 0,
      "allowsMixedReferences": false
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-provider-documents-20260926",
      "verifiedAt": "2026-09-26",
      "contractRevision": "third-party-v1"
    }
  },
  {
    "id": "preset.third-party.volcengine.doubao-seedream-5-0-260128.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "volcengine.ark-images",
    "contractVersion": 1,
    "upstreamModel": "doubao-seedream-5-0-260128",
    "mediaKind": "image",
    "labelKey": "model.volcengine.arkSeedream50Lite",
    "capabilitySchemaId": "capability.volcengine.ark-images.v1",
    "capabilityValues": {
      "textToImage": true,
      "referenceImage": true,
      "maskedEdit": false,
      "supportedSizes": [
        "2048x2048",
        "1728x2304",
        "2304x1728",
        "2560x1440",
        "1440x2560",
        "3072x3072",
        "2592x3456",
        "3456x2592",
        "3840x2160",
        "2160x3840",
        "4096x4096",
        "3456x4608",
        "4608x3456",
        "5120x2880",
        "2880x5120",
        "2368x1776",
        "1776x2368",
        "2816x1584",
        "1584x2816",
        "2496x1664",
        "1664x2496",
        "3136x1344",
        "4992x3328",
        "3328x4992",
        "6160x2640"
      ],
      "sizingRevision": "seedream-5-2026-09-14"
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-provider-documents-20260926",
      "verifiedAt": "2026-09-26",
      "contractRevision": "third-party-v1"
    }
  },
  {
    "id": "preset.third-party.volcengine.seedance-2.0-fast.260128.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "volcengine.seedance",
    "contractVersion": 1,
    "upstreamModel": "doubao-seedance-2-0-fast-260128",
    "mediaKind": "video",
    "labelKey": "model.volcengine.seedance20Fast",
    "capabilitySchemaId": "capability.volcengine.seedance.v1",
    "capabilityValues": {
      "supportedResolutions": [
        "480p",
        "720p"
      ],
      "supportedRatios": [
        "adaptive",
        "16:9",
        "4:3",
        "1:1",
        "3:4",
        "9:16",
        "21:9"
      ],
      "durationMin": 4,
      "durationMax": 15,
      "allowSmartDuration": true,
      "supportsAudio": true,
      "supportsWebSearch": true,
      "supportsLastFrame": false,
      "supportsOmniReference": true,
      "supportsFirstFrame": true,
      "supportsFirstLastFrame": true,
      "supportsWatermark": true,
      "supportsSeed": false,
      "supportsCameraFixed": false,
      "videoCapabilityRevision": 2
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-provider-documents-20260926",
      "verifiedAt": "2026-09-26",
      "contractRevision": "third-party-v1"
    }
  },
  {
    "id": "preset.third-party.volcengine.seedance-2.0-mini.260615.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "volcengine.seedance",
    "contractVersion": 1,
    "upstreamModel": "doubao-seedance-2-0-mini-260615",
    "mediaKind": "video",
    "labelKey": "model.volcengine.seedance20Mini",
    "capabilitySchemaId": "capability.volcengine.seedance.v1",
    "capabilityValues": {
      "supportedResolutions": [
        "480p",
        "720p"
      ],
      "supportedRatios": [
        "adaptive",
        "16:9",
        "4:3",
        "1:1",
        "3:4",
        "9:16",
        "21:9"
      ],
      "durationMin": 4,
      "durationMax": 15,
      "allowSmartDuration": true,
      "supportsAudio": true,
      "supportsWebSearch": true,
      "supportsLastFrame": false,
      "supportsOmniReference": true,
      "supportsFirstFrame": true,
      "supportsFirstLastFrame": true,
      "supportsWatermark": true,
      "supportsSeed": false,
      "supportsCameraFixed": false,
      "videoCapabilityRevision": 2
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-provider-documents-20260926",
      "verifiedAt": "2026-09-26",
      "contractRevision": "third-party-v1"
    }
  },
  {
    "id": "preset.third-party.volcengine.seedance-2.5.260628.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "volcengine.seedance",
    "contractVersion": 1,
    "upstreamModel": "doubao-seedance-2-5-260628",
    "mediaKind": "video",
    "labelKey": "model.volcengine.seedance25",
    "capabilitySchemaId": "capability.volcengine.seedance.v1",
    "capabilityValues": {
      "supportedResolutions": [
        "480p",
        "720p"
      ],
      "supportedRatios": [
        "adaptive",
        "16:9",
        "4:3",
        "1:1",
        "3:4",
        "9:16",
        "21:9"
      ],
      "durationMin": 4,
      "durationMax": 30,
      "allowSmartDuration": true,
      "supportsAudio": true,
      "supportsWebSearch": true,
      "supportsLastFrame": false,
      "supportsOmniReference": true,
      "supportsFirstFrame": true,
      "supportsFirstLastFrame": true,
      "supportsWatermark": true,
      "supportsSeed": false,
      "supportsCameraFixed": false,
      "videoCapabilityRevision": 2
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-provider-documents-20260926",
      "verifiedAt": "2026-09-26",
      "contractRevision": "third-party-v1"
    }
  },
  {
    "id": "preset.third-party.google.gemini-3-pro-image-preview.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "google.gemini-images",
    "contractVersion": 1,
    "upstreamModel": "gemini-3-pro-image-preview",
    "mediaKind": "image",
    "labelKey": "model.google.gemini-3-pro-image-preview",
    "capabilitySchemaId": "capability.google.gemini-images.v1",
    "capabilityValues": {
      "textToImage": true,
      "referenceImage": true,
      "maskedEdit": false,
      "supportedSizes": [
        "1024x1024",
        "848x1264",
        "1264x848",
        "896x1200",
        "1200x896",
        "768x1376",
        "1376x768",
        "1584x672",
        "2048x2048",
        "1696x2528",
        "2528x1696",
        "1792x2400",
        "2400x1792",
        "1536x2752",
        "2752x1536",
        "3168x1344",
        "4096x4096",
        "3392x5056",
        "5056x3392",
        "3584x4800",
        "4800x3584",
        "3072x5504",
        "5504x3072",
        "6336x2688"
      ],
      "sizingRevision": "google-gemini-native-2026-09-15"
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-provider-documents-20260926",
      "verifiedAt": "2026-09-26",
      "contractRevision": "third-party-v1"
    }
  },
  {
    "id": "preset.third-party.openai-compatible.gpt-image-2.5-flare.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "openai.images",
    "contractVersion": 1,
    "upstreamModel": "gpt-image-2.5-flare",
    "mediaKind": "image",
    "labelKey": "model.openaiCompatible.gpt-image-2.5-flare",
    "capabilitySchemaId": "capability.openai.images.v1",
    "capabilityValues": {
      "textToImage": true,
      "referenceImage": true,
      "maskedEdit": true,
      "supportedSizes": [
        "1024x1024",
        "1536x1024",
        "1024x1536",
        "2016x864",
        "2048x1152",
        "2016x1344",
        "2048x1536",
        "1920x1920",
        "1536x2048",
        "1344x2016",
        "1152x2048",
        "3808x1632",
        "3840x2160",
        "3216x2144",
        "2880x2160",
        "2160x2160",
        "2160x2880",
        "2144x3216",
        "2160x3840"
      ],
      "defaultSize2k": "2048x1152",
      "defaultSize4k": "3840x2160",
      "sizingRevision": "gpt-image-product-2026-09-10",
      "imageEditEncoding": "multipart"
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-openai-text-and-images-captured-protocol-plus-exact-official-model",
      "verifiedAt": "2026-10-15",
      "contractRevision": "third-party-openai-client-mapping-unverified-account-v1"
    }
  },
  {
    "id": "preset.third-party.openai-compatible.gpt-image-2.5-sunburst.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "openai.images",
    "contractVersion": 1,
    "upstreamModel": "gpt-image-2.5-sunburst",
    "mediaKind": "image",
    "labelKey": "model.openaiCompatible.gpt-image-2.5-sunburst",
    "capabilitySchemaId": "capability.openai.images.v1",
    "capabilityValues": {
      "textToImage": true,
      "referenceImage": true,
      "maskedEdit": true,
      "supportedSizes": [
        "1024x1024",
        "1536x1024",
        "1024x1536",
        "2016x864",
        "2048x1152",
        "2016x1344",
        "2048x1536",
        "1920x1920",
        "1536x2048",
        "1344x2016",
        "1152x2048",
        "3808x1632",
        "3840x2160",
        "3216x2144",
        "2880x2160",
        "2160x2160",
        "2160x2880",
        "2144x3216",
        "2160x3840"
      ],
      "defaultSize2k": "2048x1152",
      "defaultSize4k": "3840x2160",
      "sizingRevision": "gpt-image-product-2026-09-10",
      "imageEditEncoding": "multipart"
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-openai-text-and-images-captured-protocol-plus-exact-official-model",
      "verifiedAt": "2026-10-15",
      "contractRevision": "third-party-openai-client-mapping-unverified-account-v1"
    }
  },
  {
    "id": "preset.third-party.openai-compatible.gpt-6-astra.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "openai.chat-completions",
    "contractVersion": 1,
    "upstreamModel": "gpt-6-astra",
    "mediaKind": "text",
    "labelKey": "model.openaiCompatible.gpt-6-astra",
    "capabilitySchemaId": "capability.openai.chat-completions.v1",
    "capabilityValues": {
      "textToText": true,
      "supportsImageInput": true,
      "tokenParameter": "max_completion_tokens",
      "supportsTemperature": false
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-openai-text-and-images-captured-protocol-plus-exact-official-model",
      "verifiedAt": "2026-10-15",
      "contractRevision": "third-party-openai-client-mapping-unverified-account-v1"
    }
  },
  {
    "id": "preset.third-party.openai-compatible.gpt-6-luna.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "openai.chat-completions",
    "contractVersion": 1,
    "upstreamModel": "gpt-6-luna",
    "mediaKind": "text",
    "labelKey": "model.openaiCompatible.gpt-6-luna",
    "capabilitySchemaId": "capability.openai.chat-completions.v1",
    "capabilityValues": {
      "textToText": true,
      "supportsImageInput": true,
      "tokenParameter": "max_completion_tokens",
      "supportsTemperature": false
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-openai-text-and-images-captured-protocol-plus-exact-official-model",
      "verifiedAt": "2026-10-15",
      "contractRevision": "third-party-openai-client-mapping-unverified-account-v1"
    }
  },
  {
    "id": "preset.third-party.openai-compatible.gpt-6-sol.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "openai.chat-completions",
    "contractVersion": 1,
    "upstreamModel": "gpt-6-sol",
    "mediaKind": "text",
    "labelKey": "model.openaiCompatible.gpt-6-sol",
    "capabilitySchemaId": "capability.openai.chat-completions.v1",
    "capabilityValues": {
      "textToText": true,
      "supportsImageInput": true,
      "tokenParameter": "max_completion_tokens",
      "supportsTemperature": false
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-openai-text-and-images-captured-protocol-plus-exact-official-model",
      "verifiedAt": "2026-10-15",
      "contractRevision": "third-party-openai-client-mapping-unverified-account-v1"
    }
  },
  {
    "id": "preset.third-party.openai-compatible.gpt-6.1-sol.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "openai.chat-completions",
    "contractVersion": 1,
    "upstreamModel": "gpt-6.1-sol",
    "mediaKind": "text",
    "labelKey": "model.openaiCompatible.gpt-6.1-sol",
    "capabilitySchemaId": "capability.openai.chat-completions.v1",
    "capabilityValues": {
      "textToText": true,
      "supportsImageInput": true,
      "tokenParameter": "max_completion_tokens",
      "supportsTemperature": false
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-openai-text-and-images-captured-protocol-plus-exact-official-model",
      "verifiedAt": "2026-10-15",
      "contractRevision": "third-party-openai-client-mapping-unverified-account-v1"
    }
  },
  {
    "id": "preset.third-party.openai-compatible.gpt-5.5.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "openai.chat-completions",
    "contractVersion": 1,
    "upstreamModel": "gpt-5.5",
    "mediaKind": "text",
    "labelKey": "model.openaiCompatible.gpt55",
    "capabilitySchemaId": "capability.openai.chat-completions.v1",
    "capabilityValues": {
      "textToText": true,
      "supportsImageInput": true,
      "maxInputChars": 5000,
      "tokenParameter": "max_completion_tokens",
      "supportsTemperature": false
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-provider-documents-20260926",
      "verifiedAt": "2026-09-26",
      "contractRevision": "third-party-v1"
    }
  },
  {
    "id": "preset.third-party.openai-compatible.gpt-image-2.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "openai.images",
    "contractVersion": 1,
    "upstreamModel": "gpt-image-2",
    "mediaKind": "image",
    "labelKey": "model.openaiCompatible.gptImage2",
    "capabilitySchemaId": "capability.openai.images.v1",
    "capabilityValues": {
      "textToImage": true,
      "referenceImage": true,
      "maskedEdit": true,
      "supportedSizes": [
        "1024x1024",
        "1536x1024",
        "1024x1536",
        "2016x864",
        "2048x1152",
        "2016x1344",
        "2048x1536",
        "1920x1920",
        "1536x2048",
        "1344x2016",
        "1152x2048",
        "3808x1632",
        "3840x2160",
        "3216x2144",
        "2880x2160",
        "2160x2160",
        "2160x2880",
        "2144x3216",
        "2160x3840"
      ],
      "defaultSize2k": "2048x1152",
      "defaultSize4k": "3840x2160",
      "sizingRevision": "gpt-image-product-2026-09-10"
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-provider-documents-20260926",
      "verifiedAt": "2026-09-26",
      "contractRevision": "third-party-v1"
    }
  },
  {
    "id": "preset.third-party.minimax.m3.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "minimax.chat-completions",
    "contractVersion": 1,
    "upstreamModel": "MiniMax-M3",
    "mediaKind": "text",
    "labelKey": "model.minimax.m3",
    "capabilitySchemaId": "capability.minimax.chat-completions.v1",
    "capabilityValues": {
      "textToText": true,
      "supportsImageInput": true,
      "tokenParameter": "max_completion_tokens",
      "supportsTemperature": true
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-provider-documents-20260926",
      "verifiedAt": "2026-09-26",
      "contractRevision": "third-party-v1"
    }
  },
  {
    "id": "preset.third-party.volcengine.ark-seed-2.1-pro.260628.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "openai.chat-completions",
    "contractVersion": 1,
    "upstreamModel": "doubao-seed-2-1-pro-260628",
    "mediaKind": "text",
    "labelKey": "model.volcengine.arkSeed21Pro",
    "capabilitySchemaId": "capability.openai.chat-completions.v1",
    "capabilityValues": {
      "textToText": true,
      "supportsImageInput": false,
      "maxInputChars": 32000,
      "tokenParameter": "max_tokens",
      "supportsTemperature": false
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "docs/THIRD_PARTY_EXACT_TEXT_CONTRACTS_2026_09_29.md",
      "verifiedAt": "2026-09-29",
      "contractRevision": "third-party-reviewed-basic-text-v1"
    }
  },
  {
    "id": "preset.third-party.volcengine.seedance-2.0.260128.v1",
    "providerDefinitionId": "third-party-compatible",
    "adapterId": "volcengine.seedance",
    "contractVersion": 1,
    "upstreamModel": "doubao-seedance-2-0-260128",
    "mediaKind": "video",
    "labelKey": "model.volcengine.seedance2",
    "capabilitySchemaId": "capability.volcengine.seedance.v1",
    "capabilityValues": {
      "supportedResolutions": [
        "480p",
        "720p",
        "1080p",
        "4k"
      ],
      "supportedRatios": [
        "adaptive",
        "16:9",
        "4:3",
        "1:1",
        "3:4",
        "9:16",
        "21:9"
      ],
      "durationMin": 4,
      "durationMax": 15,
      "allowSmartDuration": true,
      "supportsAudio": true,
      "supportsWebSearch": true,
      "supportsLastFrame": false,
      "supportsOmniReference": true,
      "supportsFirstFrame": true,
      "supportsFirstLastFrame": true,
      "supportsWatermark": true,
      "supportsSeed": false,
      "supportsCameraFixed": false,
      "videoCapabilityRevision": 2
    },
    "evidence": {
      "sourceKind": "captured_contract",
      "sourceId": "third-party-provider-documents-20260926",
      "verifiedAt": "2026-09-26",
      "contractRevision": "third-party-v1"
    }
  }
]
