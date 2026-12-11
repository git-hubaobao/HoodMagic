import type { ProviderHttpClient, ProviderHttpRequest, ProviderHttpResponse } from '@hoodmagic/video-core'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import type { AudioAdapterId, AudioProviderExecutionInput } from './AudioProviderAdapter'

export const AUDIO_URL = 'http://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/signed.wav?token=fake'
export const MP3 = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0, 0, 0, 0])

export const execution = (
  adapterId: AudioAdapterId,
  upstreamModel: AudioProviderExecutionInput['model']['upstreamModel'],
  schemaId: string,
  input: Record<string, unknown>,
): AudioProviderExecutionInput => {
  const binding: MainOnlyResolvedProviderRuntimeBinding = {
    modelConfigId: 'audio-model',
    providerProfileId: 'profile',
    providerConnectionId: 'connection',
    adapterId,
    contractVersion: 1,
    mediaKind: 'audio',
    upstreamModel,
    endpointSchemaId: adapterId === 'minimax.music' ? 'endpoint.minimax-h3.v1' : 'endpoint.bailian-audio.v1',
    endpointConfig: {
      baseUrl:
        adapterId === 'minimax.music' ? 'https://api.minimax.cn' : 'https://workspace.cn-beijing.maas.aliyuncs.com/api/v1',
    },
    credentials: { apiKey: 'fixture-key' },
    capabilitySchemaId: `capability.${adapterId}.v1`,
    capabilityValues: {
      operation: 'audio_generation',
      maxInputChars: 3000,
      maxOutputDurationSeconds: 300,
      maxImageReferences: 0,
      maxAudioReferences: adapterId === 'bailian.qwen-audio' ? 3 : adapterId === 'minimax.music' ? 1 : 0,
      allowsMixedReferences: false,
    },
  }
  return {
    binding,
    model: {
      id: binding.modelConfigId,
      providerConnectionId: binding.providerConnectionId,
      adapterId,
      upstreamModel,
      contractVersion: 1,
      mediaKind: 'audio',
      enabled: true,
      capabilities: {
        operation: 'audio_generation',
        maxInputChars: 3000,
        maxOutputDurationSeconds: 300,
        maxImageReferences: 0,
        maxAudioReferences: 3,
        allowsMixedReferences: false,
        parameterSchemaId: schemaId,
        referencePolicy: {
          acceptedMedia: ['audio'],
          maxByMedia: { audio: 3, image: 0 },
          maxBytesPerReference: 50 * 1024 * 1024,
          maxAudioDurationSeconds: 360,
          imageMimeTypes: [],
          audioFormats: ['mp3', 'wav', 'flac'],
          allowsMixedMedia: false,
        },
      },
    },
    requestId: 'request-1',
    workflowId: 'workflow-1',
    signal: new AbortController().signal,
    input: {
      ...input,
      parameterState: input.parameterState ?? { schemaId, values: { format: 'mp3' } },
      references: input.references ?? [],
    },
  }
}

export const fakeClient = (postPayload: unknown, status = 200) => {
  const requests: ProviderHttpRequest[] = []
  const httpClient: ProviderHttpClient = {
    request: async (request): Promise<ProviderHttpResponse> => {
      requests.push(request)
      return {
        status: request.method === 'GET' ? 200 : status,
        headers: {},
        body: request.method === 'GET' ? MP3 : new TextEncoder().encode(JSON.stringify(postPayload)),
        elapsedMs: 1,
      }
    },
  }
  return { httpClient, requests }
}

export const bailianResponse = {
  request_id: 'provider-1',
  output: { finish_reason: 'stop', audio: { data: '', url: AUDIO_URL, duration: 1.25 } },
}

export const minimaxResponse = {
  base_resp: { status_code: 0 },
  data: { status: 2, audio: '4944330400000000' },
  trace_id: 'provider-1',
  extra_info: { music_duration: 1250 },
}
