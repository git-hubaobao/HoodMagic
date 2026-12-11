import { describe, expect, it, vi } from 'vitest'
import { createGoogleGeminiModelDiscoveryAdapter, googleGeminiModelsUrl } from './GoogleGeminiModelDiscoveryAdapter'

const request = {
  providerInstallationId: 'installation-1',
  providerProfile: { id: 'profile-1', providerDefinitionId: 'google', name: 'Google', enabled: true },
  providerConnection: {
    id: 'connection-1',
    providerProfileId: 'profile-1',
    slotId: 'image-generation',
    endpointSchemaId: 'endpoint.google-gemini.v1',
    endpointConfig: { baseUrl: 'https://example.test/v1beta' },
    credentialSchemaId: 'credential.google-api-key.v1',
    credentialBindingId: 'key-1',
    enabled: true,
  },
}
const resolveTransport = async () => ({
  endpoint: 'https://example.test/v1beta',
  headers: { 'x-goog-api-key': 'synthetic-secret' },
})

describe('Google Gemini Models.list', () => {
  it('uses native pagination and Main key headers while leaving model admission to the registry', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            models: [{ name: 'models/gemini-3-pro-image-preview', displayName: 'Gemini Pro' }],
            nextPageToken: 'page-2',
          }),
        ),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ models: [{ name: 'models/unknown-image-name' }] })))
    const result = await createGoogleGeminiModelDiscoveryAdapter(fetch, resolveTransport).discover(request)
    expect(result).toMatchObject({
      strategy: 'remote',
      remoteDirectoryComplete: true,
      models: [
        { upstreamModel: 'gemini-3-pro-image-preview', displayLabel: 'Gemini Pro' },
        { upstreamModel: 'unknown-image-name', displayLabel: 'unknown-image-name' },
      ],
    })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[1]?.[0].toString()).toBe(
      'https://example.test/v1beta/models?pageSize=1000&pageToken=page-2',
    )
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({
      method: 'GET',
      redirect: 'error',
      headers: { 'x-goog-api-key': 'synthetic-secret' },
    })
    expect(JSON.stringify(result)).not.toContain('synthetic-secret')
  })
  it('builds a Google route without OpenAI version paths', () => {
    expect(googleGeminiModelsUrl('https://generativelanguage.googleapis.com').pathname).toBe('/v1beta/models')
    expect(googleGeminiModelsUrl('https://example.test/v1beta/').pathname).toBe('/v1beta/models')
    expect(() => googleGeminiModelsUrl('https://example.test/google/v1beta')).toThrow()
    expect(() => googleGeminiModelsUrl('https://example.test/v1beta?key=secret')).toThrow()
  })
  it.each([
    [401, 'authentication_failed'],
    [429, 'rate_limited'],
    [503, 'service_unavailable'],
  ])('redacts HTTP %s errors', async (status, category) => {
    const fetch = vi.fn(async () => new Response('raw private upstream details', { status: status as number }))
    await expect(createGoogleGeminiModelDiscoveryAdapter(fetch, resolveTransport).discover(request)).rejects.toThrow(
      `provider_model_discovery_${category}`,
    )
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('rejects oversized replies without loading the body', async () => {
    const fetch = vi.fn(async () => new Response('{}', { headers: { 'content-length': '1048577' } }))
    await expect(createGoogleGeminiModelDiscoveryAdapter(fetch, resolveTransport).discover(request)).rejects.toThrow(
      'provider_model_discovery_response_too_large',
    )
  })
  it('does not issue a request after cancellation', async () => {
    const fetch = vi.fn()
    const controller = new AbortController()
    controller.abort()
    await expect(
      createGoogleGeminiModelDiscoveryAdapter(fetch, resolveTransport).discover({
        ...request,
        signal: controller.signal,
      }),
    ).rejects.toThrow('provider_model_discovery_cancelled')
    expect(fetch).not.toHaveBeenCalled()
  })
})
