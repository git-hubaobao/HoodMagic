import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import { describe, expect, it } from 'vitest'
import { AUDIO_URL, bailianResponse, execution, fakeClient } from './AudioProtocolTestFixtures'
import {
  assertBinding,
  bailianAudioResult,
  createBailianAudioDownloadClient,
  isBailianAudioDownloadUrl,
  jsonResponse,
  materializeBailianAudioResult,
} from './AudioProtocolTransport'

const materialize = async (
  client: Parameters<typeof bailianAudioResult>[0],
  request: Parameters<typeof bailianAudioResult>[1],
  payload: Parameters<typeof bailianAudioResult>[2],
  format: 'wav' | 'mp3',
) => {
  const result = await bailianAudioResult(client, request, payload, format)
  if (result.mode !== 'remote_audio') throw new Error('Expected receipt')
  return materializeBailianAudioResult(client, request, result)
}

const request = () =>
  execution('bailian.fun-music', 'fun-music-v1', 'bailian_fun_music_v1', {
    prompt: 'A sunny song',
    creation: { intent: 'music', instrumental: false, musicInputMode: 'description' },
  })

describe('audio protocol transport security', () => {
  it('accepts documented Beijing OSS result links, not sample placeholders or private hosts', () => {
    expect(isBailianAudioDownloadUrl(AUDIO_URL)).toBe(true)
    expect(isBailianAudioDownloadUrl('https://another-bucket.oss-cn-beijing.aliyuncs.com/song.mp3?signature=x')).toBe(
      true,
    )
    for (const url of [
      'https://example.com/generated.wav',
      'http://127.0.0.1/private.mp3',
      'https://localhost/private.mp3',
      'https://bucket.oss-cn-beijing.aliyuncs.com.evil.test/signed.mp3',
      'https://bucket.oss-cn-beijing.aliyuncs.com:8443/signed.mp3',
      'file:///private.mp3',
      'https://user:password@bucket.oss-cn-beijing.aliyuncs.com/signed.mp3',
    ])
      expect(isBailianAudioDownloadUrl(url)).toBe(false)
  })

  it('does not forward the credential on signed result GET', async () => {
    const fixture = fakeClient(bailianResponse)
    await materialize(fixture.httpClient, request(), bailianResponse, 'mp3')
    expect(fixture.requests).toHaveLength(1)
    expect(fixture.requests[0]?.method).toBe('GET')
    expect(fixture.requests[0]?.headers).toBeUndefined()
    expect(fixture.requests[0]?.maxResponseBytes).toBe(64 * 1024 * 1024)
  })

  it('download client rejects redirect rather than following to a private host', async () => {
    // Production downloader is FetchProviderHttpClient({maxRedirects:0}).
    // Exercise the same configuration with an injected deterministic fetch.
    const destinations: string[] = []
    const client = new FetchProviderHttpClient({
      maxRedirects: 0,
      fetch: async (source) => {
        destinations.push(String(source))
        return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/private' } })
      },
    })
    expect(createBailianAudioDownloadClient()).toBeInstanceOf(FetchProviderHttpClient)
    await expect(materialize(client, request(), bailianResponse, 'mp3')).rejects.toMatchObject({
      code: 'OUTPUT_MISSING',
      messageKey: 'audio_result_policy_rejected',
    })
    expect(destinations).toHaveLength(1)
  })

  it('distinguishes forbidden service access from a bad API key', async () => {
    const endpoint = new URL('https://workspace.cn-beijing.maas.aliyuncs.com/api/v1/services/audio/music/generation')
    const forbidden = fakeClient({ message: 'SECRET_KEY_RAW' }, 403)
    await expect(jsonResponse(forbidden.httpClient, request(), endpoint, 'secret', {})).rejects.toMatchObject({
      code: 'MODEL_UNAVAILABLE',
      message: 'audio_provider_permission_denied',
    })
    const unauthorized = fakeClient({}, 401)
    await expect(jsonResponse(unauthorized.httpClient, request(), endpoint, 'secret', {})).rejects.toMatchObject({
      code: 'AUTH_INVALID',
    })
  })

  it('rejects already-expired signed output without issuing a GET', async () => {
    const fixture = fakeClient(bailianResponse)
    await expect(
      bailianAudioResult(
        fixture.httpClient,
        request(),
        {
          ...bailianResponse,
          output: {
            finish_reason: 'stop',
            audio: { url: AUDIO_URL, expires_at: 1 },
          },
        },
        'mp3',
      ),
    ).rejects.toMatchObject({ code: 'OUTPUT_EXPIRED' })
    expect(fixture.requests).toHaveLength(0)
  })
})

it.each([
  [400, 'InvalidParameter', 'audio_parameters_invalid'],
  [403, 'Arrearage', 'audio_provider_balance_insufficient'],
  [404, 'ModelNotFound', 'audio_model_unavailable'],
  [503, undefined, 'audio_provider_unavailable'],
])('maps official HTTP %s / %s without retaining sensitive responses', async (status, code, messageKey) => {
  const fixture = fakeClient({ code, message: 'sensitive-user-text' }, status)
  const error = await jsonResponse(
    fixture.httpClient,
    request(),
    new URL('https://dashscope.aliyuncs.com/api/v1'),
    'secret',
    {},
  ).catch((error) => error)
  expect(error).toMatchObject({ messageKey, retryable: false })
  expect(JSON.stringify(error)).not.toContain('sensitive-user-text')
  expect(fixture.requests).toHaveLength(1)
})

it('retains successful generation stage when result downloading throws and preserves cancellation', async () => {
  const downloader = {
    request: async () => {
      throw new Error('private-network-details')
    },
  }
  await expect(materialize(downloader, request(), bailianResponse, 'mp3')).rejects.toMatchObject({
    code: 'OUTPUT_MISSING',
    messageKey: 'audio_result_download_failed',
    retryable: false,
  })
  const controller = new AbortController()
  const canceledRequest = { ...request(), signal: controller.signal }
  const cancelledDownloader = {
    request: async () => {
      controller.abort()
      throw new Error('network')
    },
  }
  await expect(materialize(cancelledDownloader, canceledRequest, bailianResponse, 'mp3')).rejects.toMatchObject({
    name: 'AbortError',
  })
})

it.each([
  ['https://dashscope.aliyuncs.com/api/v1', true],
  ['https://workspace.cn-beijing.maas.aliyuncs.com/api/v1/', true],
  ['https://dashscope.aliyuncs.com/compatible-mode/v1', false],
  ['https://dashscope.aliyuncs.com', false],
  ['https://dashscope-intl.aliyuncs.com/api/v1', false],
])('uses the same reviewed Audio service root at runtime: %s', (baseUrl, valid) => {
  const fixture = request()
  const invocation = { ...fixture, binding: { ...fixture.binding, endpointConfig: { baseUrl } } }
  const run = () =>
    assertBinding(invocation, 'bailian.fun-music', ['fun-music-v1'], 'endpoint.bailian-audio.v1', 'bailian')
  if (valid) expect(run().endpoint.toString()).toBe(baseUrl)
  else expect(run).toThrow()
})

it('classifies only the observed MiniMax Music HTTP410/2153 combination as restricted access', async () => {
  for (const [status, code, restricted] of [
    [410, 2153, true],
    [400, 2153, false],
    [410, 9999, false],
  ] as const) {
    const fixture = fakeClient({ base_resp: { status_code: code }, trace_id: 'safe-trace' }, status)
    const req = execution('minimax.music', 'music-3.0', 'minimax_music_v1', {})
    try {
      await jsonResponse(fixture.httpClient, req, new URL('https://api.minimax.cn/v1/music_generation'), 'fixture', {})
      expect.fail('must reject')
    } catch (error) {
      expect(error).toMatchObject({
        messageKey: restricted ? 'audio_music_access_restricted' : 'audio_provider_rejected',
        diagnostic: { httpStatus: status, businessCode: code },
      })
    }
  }
})
