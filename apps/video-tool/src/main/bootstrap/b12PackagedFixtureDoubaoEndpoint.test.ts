import { describe, expect, it } from 'vitest'

import { resolveB12PackagedFixtureDoubaoEndpoint } from './b12PackagedFixtureDoubaoEndpoint'

describe('resolveB12PackagedFixtureDoubaoEndpoint', () => {
  const endpoint = 'https://localhost:43123/api/v3/tts/create'
  const ipv4Endpoint = 'https://127.0.0.1:43123/api/v3/tts/create'

  it('enables only the exact B12 loopback TLS fixture endpoint', () => {
    expect(resolveB12PackagedFixtureDoubaoEndpoint({})).toBeUndefined()
    expect(
      resolveB12PackagedFixtureDoubaoEndpoint({
        B12_PACKAGED_E2E: '0',
        B12_DOUBAO_AUDIO_ENDPOINT: endpoint,
      }),
    ).toBeUndefined()
    expect(resolveB12PackagedFixtureDoubaoEndpoint({ B12_PACKAGED_E2E: '1' })).toBeUndefined()
    expect(
      resolveB12PackagedFixtureDoubaoEndpoint({
        B12_PACKAGED_E2E: '1',
        B12_DOUBAO_AUDIO_ENDPOINT: 'http://localhost:43123/api/v3/tts/create',
      }),
    ).toBeUndefined()
    expect(
      resolveB12PackagedFixtureDoubaoEndpoint({
        B12_PACKAGED_E2E: '1',
        B12_DOUBAO_AUDIO_ENDPOINT: 'https://example.test:43123/api/v3/tts/create',
      }),
    ).toBeUndefined()
    expect(
      resolveB12PackagedFixtureDoubaoEndpoint({
        B12_PACKAGED_E2E: '1',
        B12_DOUBAO_AUDIO_ENDPOINT: 'https://localhost:43123/not-doubao',
      }),
    ).toBeUndefined()
    expect(
      resolveB12PackagedFixtureDoubaoEndpoint({
        B12_PACKAGED_E2E: '1',
        B12_DOUBAO_AUDIO_ENDPOINT: `${endpoint}?unexpected=value`,
      }),
    ).toBeUndefined()
    expect(
      resolveB12PackagedFixtureDoubaoEndpoint({
        B12_PACKAGED_E2E: '1',
        B12_DOUBAO_AUDIO_ENDPOINT: endpoint,
      }),
    ).toBe(endpoint)
    expect(
      resolveB12PackagedFixtureDoubaoEndpoint({
        B12_PACKAGED_E2E: '1',
        B12_DOUBAO_AUDIO_ENDPOINT: ipv4Endpoint,
      }),
    ).toBe(ipv4Endpoint)
  })
})
