import { describe, expect, it, vi } from 'vitest'
import { createBailianModelDiscoveryAdapters } from './BailianModelDiscoveryAdapter'
import { createBuiltinProviderModelDiscoveryAdapter, createHybridProviderModelDiscoveryAdapter } from './ProviderModelDiscoveryAdapterRegistry'

const request = { providerInstallationId: 'installation', providerProfile: {} as never, providerConnection: {} as never }
const binding = async () => ({ endpoint: 'https://fixture.cn-beijing.maas.aliyuncs.com/compatible-mode/v1', headers: { Authorization: 'Bearer fixture' } })
describe('Bailian official paginated model discovery', () => {
  it('preserves the workspace, follows page_no/total and does not infer runtime support', async () => {
    const fetch = vi.fn(async (url: URL | RequestInfo, init?: RequestInit) => {
      const endpoint = new URL(String(url))
      expect(endpoint.origin).toBe('https://fixture.cn-beijing.maas.aliyuncs.com')
      expect(endpoint.pathname).toBe('/api/v1/models')
      expect(init).toMatchObject({ method: 'GET', headers: { Authorization: 'Bearer fixture' }, redirect: 'error' })
      const page = Number(endpoint.searchParams.get('page_no'))
      return Response.json({ output: { page_no: page, page_size: 1, total: 2, models: [{ model: page === 1 ? 'qwen3.8-max' : 'unreviewed-model' }] } })
    })
    const result = await createBailianModelDiscoveryAdapters(fetch, binding)[0]!.discover(request)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(result.models.map(m => m.upstreamModel)).toEqual(['qwen3.8-max', 'unreviewed-model'])
    expect(result.remoteDirectoryComplete).toBe(true)
  })
  it.each([401, 429, 500])('retains reviewed Wan catalog when the remote service returns %s', async status => {
    const remote = createBailianModelDiscoveryAdapters(async () => new Response(null, { status }), binding)[1]!
    const builtin = createBuiltinProviderModelDiscoveryAdapter('builtin', [{ upstreamModel: 'wan3.0-video', displayLabel: 'Wan' }, { upstreamModel: 'wan3.0-video-prime', displayLabel: 'Wan Prime' }])
    const result = await createHybridProviderModelDiscoveryAdapter('hybrid', remote, builtin).discover(request)
    expect(result.models).toHaveLength(2)
    expect(result.warnings).toHaveLength(1)
    expect(result.remoteDirectoryComplete).toBeUndefined()
  })
  it.each([
    { page_no: 2, page_size: 100, total: 1, models: [{ model: 'qwen' }] },
    { page_no: 1, page_size: 100, total: 1, models: [] },
    { page_no: 1, page_size: 100, total: 1, models: [{ id: 'wrong-contract' }] },
  ])('rejects malformed and non-progressing pages', async output => {
    const adapter = createBailianModelDiscoveryAdapters(async () => Response.json({ output }), binding)[0]!
    await expect(adapter.discover(request)).rejects.toThrow('provider_model_discovery_response_invalid')
  })
  it('keeps official capability and input/output evidence separate from execution support', async () => {
    const adapter = createBailianModelDiscoveryAdapters(async () => Response.json({
      output: {
        page_no: 1, page_size: 100, total: 3,
        models: [
          { model: 'qwen-asr', name: 'ASR', capabilities: ['ASR'],
            inference_metadata: { request_modality: ['Audio'], response_modality: ['Text'] } },
          { model: 'qwen-audio-3.1-tts-next', name: 'Qwen Audio', capabilities: ['TTS'],
            inference_metadata: { request_modality: ['Text', 'Audio'], response_modality: ['Audio'] } },
          { model: 'fun-music-v1', name: 'Fun Music',
            inference_metadata: { request_modality: ['Text'], response_modality: ['Audio'] } },
        ],
      },
    }), binding)[2]!
    const result = await adapter.discover(request)
    expect(result.models).toMatchObject([
      { upstreamModel: 'fun-music-v1', directory: { mediaKind: 'audio', requestModalities: ['Text'], responseModalities: ['Audio'] } },
      { upstreamModel: 'qwen-asr', directory: { mediaKind: 'unclassified', audioCategory: 'audio_understanding', requestModalities: ['Audio'], responseModalities: ['Text'] } },
      { upstreamModel: 'qwen-audio-3.1-tts-next', directory: { mediaKind: 'audio', audioCategory: 'speech', capabilities: ['TTS'], requestModalities: ['Text', 'Audio'], responseModalities: ['Audio'] } },
    ])
  })
})
