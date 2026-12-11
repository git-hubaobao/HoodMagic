import { readDiscoveryJsonPage } from './readDiscoveryJsonPage'
import type { ProviderFetch } from '@hoodmagic/provider-adapters'
import type { OpenAiDiscoveryTransportResolver } from './OpenAiModelDiscoveryAdapter'
import {
  createRemoteProviderModelDiscoveryAdapter,
  ProviderModelDiscoveryError,
  sanitizeDiscoveryFailure,
  type ProviderModelDiscoveryAdapter,
} from './ProviderModelDiscoveryAdapterRegistry'

/** Google Models.list, including its pageToken contract; never OpenAI /v1/models. */
export const googleGeminiModelsUrl = (endpoint: string): URL => {
  const url = new URL(endpoint)
  const path = url.pathname.replace(/\/+$/u, '')
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !['', '/v1beta'].includes(path)
  )
    throw new ProviderModelDiscoveryError('provider_model_discovery_request_incompatible')
  url.pathname = '/v1beta/models'
  return url
}

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)


export const createGoogleGeminiModelDiscoveryAdapter = (
  fetch: ProviderFetch,
  resolveTransport: OpenAiDiscoveryTransportResolver,
  adapterId: 'google.gemini-images' | 'google.gemini-text' = 'google.gemini-images',
): ProviderModelDiscoveryAdapter =>
  createRemoteProviderModelDiscoveryAdapter(`remote.${adapterId}.models.v1`, async (request) => {
    if (request.signal?.aborted) throw new ProviderModelDiscoveryError('provider_model_discovery_cancelled')
    const binding = await resolveTransport(request, adapterId)
    const endpoint = googleGeminiModelsUrl(binding.endpoint)
    endpoint.searchParams.set('pageSize', '1000')
    if (request.cursor) endpoint.searchParams.set('pageToken', request.cursor)
    let response: Response
    try {
      response = await fetch(endpoint, {
        method: 'GET',
        headers: { ...binding.headers, Accept: 'application/json' },
        redirect: 'error',
        ...(request.signal ? { signal: request.signal } : {}),
      })
    } catch (error) {
      throw sanitizeDiscoveryFailure(error, request.signal)
    }
    const page = await readDiscoveryJsonPage(response, request.signal)
    if (!Array.isArray(page.models)) throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
    const models = page.models.map((model) => {
      if (!record(model) || typeof model.name !== 'string' || !/^models\/[A-Za-z0-9._-]+$/u.test(model.name))
        throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
      const upstreamModel = model.name.slice('models/'.length)
      // Discovery is listing only. Runtime admission still uses the exact reviewed model registry.
      return { upstreamModel, displayLabel: typeof model.displayName === 'string' ? model.displayName : upstreamModel }
    })
    if (page.nextPageToken !== undefined && typeof page.nextPageToken !== 'string')
      throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
    return { models, ...(page.nextPageToken ? { nextCursor: page.nextPageToken as string } : {}) }
  })
