import { describe, expect, it, vi } from 'vitest'
import { ProviderTransportError } from '@hoodmagic/video-core'

import { createOpenAiModelDiscoveryAdapters, openAiModelsUrl } from './OpenAiModelDiscoveryAdapter'
import type { ProviderModelDiscoveryRequest } from './ProviderModelDiscoveryAdapterRegistry'

const request = (connectionId: string) => ({
  providerInstallationId: 'installation-1',
  providerProfile: {
    id: 'profile-1',
    providerDefinitionId: 'openai-compatible',
    name: 'OpenAI 1',
    enabled: true,
  },
  providerConnection: {
    id: connectionId,
    providerProfileId: 'profile-1',
    slotId: connectionId === 'image-connection' ? 'image-generation' : 'text-generation',
    endpointSchemaId: 'endpoint.openai-compatible.v1',
    endpointConfig: { baseUrl: 'https://relay.example.test/openai/v1' },
    credentialSchemaId: 'credential.openai-bearer.v1',
    credentialBindingId: `credential-${connectionId}`,
    enabled: true,
  },
})

describe('OpenAiModelDiscoveryAdapter', () => {
  it.each(['fetch', 'body'] as const)('preserves network_connection from the %s transport boundary without raw diagnostics', async stage => {
    const error = new ProviderTransportError({
      code: 'PROVIDER_PROTOCOL_ERROR', messageKey: 'network_connection', retryable: false,
      correlationId: 'private-correlation', details: { endpoint: 'https://private.example.test', secret: 'private-key' },
    })
    const fetch = vi.fn(async () => {
      if (stage === 'fetch') throw new Error('private wrapper', { cause: error })
      return new Response(new ReadableStream({
        start(controller) { controller.error(error) },
      }), { headers: { 'content-type': 'application/json' } })
    })
    const [adapter] = createOpenAiModelDiscoveryAdapters(fetch, async () => ({
      endpoint: 'https://relay.example.test/v1', headers: { Authorization: 'Bearer synthetic-key' },
    }))
    const failure = await adapter!.discover(request('text-connection')).catch(error => error)
    expect(failure).toMatchObject({ reasonCode: 'network_connection', message: 'network_connection' })
    expect(JSON.stringify(failure)).not.toContain('private')
    expect(fetch).toHaveBeenCalledOnce()
  })

  it.each([
    [401, 'authentication_failed'],
    [403, 'permission_denied'],
    [404, 'endpoint_not_found'],
    [405, 'endpoint_not_found'],
    [429, 'rate_limited'],
    [503, 'service_unavailable'],
    [400, 'request_incompatible'],
  ])('classifies HTTP %s without exposing response details', async (status, category) => {
    const fetch = vi.fn(async () => new Response('private-key and raw provider details', { status: status as number }))
    const [adapter] = createOpenAiModelDiscoveryAdapters(fetch, async () => ({
      endpoint: 'https://relay.example.test/v1',
      headers: { Authorization: 'Bearer secret' },
    }))
    await expect(adapter!.discover(request('text-connection'))).rejects.toMatchObject({
      message: `provider_model_discovery_${category}`,
    })
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('builds models routes without duplicating a version path or losing a proxy prefix', () => {
    expect(openAiModelsUrl('https://api.openai.com').toString()).toBe('https://api.openai.com/v1/models')
    expect(openAiModelsUrl('https://api.openai.com/v1/').toString()).toBe('https://api.openai.com/v1/models')
    expect(openAiModelsUrl('https://relay.example.test/openai/v1').toString()).toBe(
      'https://relay.example.test/openai/v1/models',
    )
  })

  it('uses one bounded Main-only list request for paired slots with the same effective models endpoint/key', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ data: [{ id: 'gpt-image-2' }, { id: 'gpt-5.5' }] }), {
          headers: { 'content-length': '52', 'content-type': 'application/json' },
        }),
    )
    const resolveTransport = vi.fn(async (discoveryRequest: ProviderModelDiscoveryRequest) => ({
      endpoint:
        discoveryRequest.providerConnection.id === 'text-connection'
          ? 'https://Relay.Example.test/openai'
          : 'https://relay.example.test/openai/v1/',
      headers: { Authorization: 'Bearer private-test-key' },
    }))
    const [textAdapter, imageAdapter] = createOpenAiModelDiscoveryAdapters(fetch, resolveTransport)
    if (!textAdapter || !imageAdapter) throw new Error('Expected OpenAI discovery adapters.')

    const [text, image] = await Promise.all([
      textAdapter.discover(request('text-connection')),
      imageAdapter.discover(request('image-connection')),
    ])

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(
      new URL('https://relay.example.test/openai/v1/models'),
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ Authorization: 'Bearer private-test-key', Accept: 'application/json' }),
        redirect: 'error',
      }),
    )
    expect(text).toEqual({
      strategy: 'remote',
      remoteDirectoryComplete: true,
      models: [
        { upstreamModel: 'gpt-5.5', displayLabel: 'gpt-5.5' },
        { upstreamModel: 'gpt-image-2', displayLabel: 'gpt-image-2' },
      ],
    })
    expect(image).toEqual(text)
  })

  it('uses MiniMax’s verified one-page models contract with Bearer authentication and no invented pagination', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            object: 'list',
            data: [{ id: 'MiniMax-H3' }, { id: 'MiniMax-H3-Max' }, { id: 'MiniMax-H3' }, { id: 'unreviewed-model' }],
          }),
          { headers: { 'content-type': 'application/json' } },
        ),
    )
    const resolveTransport = vi.fn(async () => ({
      endpoint: 'https://api.minimax.cn',
      headers: { Authorization: 'Bearer minimax-test-key' },
    }))
    const adapters = createOpenAiModelDiscoveryAdapters(fetch, resolveTransport, [
      'minimax.chat-completions',
      'minimax.images',
      'minimax.h3',
    ])
    expect(adapters.map((adapter) => adapter.id)).toEqual([
      'remote.minimax.chat-completions.models.v1',
      'remote.minimax.images.models.v1',
      'remote.minimax.h3.models.v1',
    ])
    const miniMaxRequest = {
      ...request('minimax-connection'),
      providerProfile: {
        ...request('minimax-connection').providerProfile,
        providerDefinitionId: 'minimax',
      },
    }

    await expect(Promise.all(adapters.map((adapter) => adapter.discover(miniMaxRequest)))).resolves.toEqual([
      {
        strategy: 'remote',
        remoteDirectoryComplete: true,
        models: [
          { upstreamModel: 'MiniMax-H3', displayLabel: 'MiniMax-H3' },
          { upstreamModel: 'MiniMax-H3-Max', displayLabel: 'MiniMax-H3-Max' },
          { upstreamModel: 'unreviewed-model', displayLabel: 'unreviewed-model' },
        ],
      },
      {
        strategy: 'remote',
        remoteDirectoryComplete: true,
        models: [
          { upstreamModel: 'MiniMax-H3', displayLabel: 'MiniMax-H3' },
          { upstreamModel: 'MiniMax-H3-Max', displayLabel: 'MiniMax-H3-Max' },
          { upstreamModel: 'unreviewed-model', displayLabel: 'unreviewed-model' },
        ],
      },
      {
        strategy: 'remote',
        remoteDirectoryComplete: true,
        models: [
          { upstreamModel: 'MiniMax-H3', displayLabel: 'MiniMax-H3' },
          { upstreamModel: 'MiniMax-H3-Max', displayLabel: 'MiniMax-H3-Max' },
          { upstreamModel: 'unreviewed-model', displayLabel: 'unreviewed-model' },
        ],
      },
    ])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(
      new URL('https://api.minimax.cn/v1/models'),
      expect.objectContaining({
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: 'Bearer minimax-test-key',
        },
        redirect: 'error',
        signal: expect.any(AbortSignal),
      }),
    )
  })

  it('rejects malformed and oversized responses without exposing the upstream body', async () => {
    const oversized = new Uint8Array(1_048_577)
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [{ id: 'valid' }] }), {
          headers: { 'content-length': '1048577', 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(new Response(oversized, { headers: { 'content-type': 'application/json' } }))
    const resolveTransport = async () => ({
      endpoint: 'https://api.openai.com/v1',
      headers: { Authorization: 'Bearer private-test-key' },
    })
    const [adapter] = createOpenAiModelDiscoveryAdapters(fetch, resolveTransport)
    if (!adapter) throw new Error('Expected OpenAI discovery adapter.')

    await expect(adapter.discover(request('text-connection'))).rejects.toMatchObject({
      reasonCode: 'provider_model_discovery_response_too_large',
    })
    await expect(adapter.discover(request('text-connection'))).rejects.toMatchObject({
      reasonCode: 'provider_model_discovery_response_too_large',
    })
  })

  it('retains the response-too-large classification when stream cancellation rejects', async () => {
    const cancel = vi.fn(async () => {
      throw new Error('stream cancellation failed')
    })
    const fetch = vi.fn(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new Uint8Array(1_048_577))
            },
            cancel,
          }),
          { headers: { 'content-type': 'application/json' } },
        ),
    )
    const resolveTransport = async () => ({
      endpoint: 'https://api.openai.com/v1',
      headers: { Authorization: 'Bearer private-test-key' },
    })
    const [adapter] = createOpenAiModelDiscoveryAdapters(fetch, resolveTransport)
    if (!adapter) throw new Error('Expected OpenAI discovery adapter.')

    await expect(adapter.discover(request('text-connection'))).rejects.toMatchObject({
      reasonCode: 'provider_model_discovery_response_too_large',
    })
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('aborts the shared request only after every discovery consumer cancels', async () => {
    let sharedSignal: AbortSignal | undefined
    const fetch = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          sharedSignal = init?.signal ?? undefined
          init?.signal?.addEventListener('abort', () => reject(new Error('request aborted')), { once: true })
        }),
    )
    const resolveTransport = async () => ({
      endpoint: 'https://relay.example.test/openai/v1',
      headers: { Authorization: 'Bearer private-test-key' },
    })
    const [textAdapter, imageAdapter] = createOpenAiModelDiscoveryAdapters(fetch, resolveTransport)
    if (!textAdapter || !imageAdapter) throw new Error('Expected OpenAI discovery adapters.')
    const textController = new AbortController()
    const imageController = new AbortController()
    const removeTextAbortListener = vi.spyOn(textController.signal, 'removeEventListener')
    const removeImageAbortListener = vi.spyOn(imageController.signal, 'removeEventListener')

    const text = textAdapter.discover({ ...request('text-connection'), signal: textController.signal })
    const image = imageAdapter.discover({ ...request('image-connection'), signal: imageController.signal })
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    expect(sharedSignal?.aborted).toBe(false)

    textController.abort()
    await expect(text).rejects.toMatchObject({ reasonCode: 'provider_model_discovery_cancelled' })
    expect(sharedSignal?.aborted).toBe(false)

    imageController.abort()
    await expect(image).rejects.toMatchObject({ reasonCode: 'provider_model_discovery_cancelled' })
    expect(sharedSignal?.aborted).toBe(true)
    expect(removeTextAbortListener).toHaveBeenCalledTimes(1)
    expect(removeImageAbortListener).toHaveBeenCalledTimes(1)
  })

  it('removes a caller abort listener when the shared request settles', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ data: [{ id: 'gpt-5.5' }] }), {
          headers: { 'content-type': 'application/json' },
        }),
    )
    const resolveTransport = async () => ({
      endpoint: 'https://api.openai.com/v1',
      headers: { Authorization: 'Bearer private-test-key' },
    })
    const [adapter] = createOpenAiModelDiscoveryAdapters(fetch, resolveTransport)
    if (!adapter) throw new Error('Expected OpenAI discovery adapter.')
    const controller = new AbortController()
    const removeAbortListener = vi.spyOn(controller.signal, 'removeEventListener')

    await expect(adapter.discover({ ...request('text-connection'), signal: controller.signal })).resolves.toEqual({
      strategy: 'remote',
      remoteDirectoryComplete: true,
      models: [{ upstreamModel: 'gpt-5.5', displayLabel: 'gpt-5.5' }],
    })
    expect(removeAbortListener).toHaveBeenCalledTimes(1)
  })
})

it('retains explicit output and operation directory evidence without inferring from an ID', async () => {
  const fetch = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          data: [
            { id: 'neutral-1', output_modalities: ['image'], input_modalities: ['text'] },
            { id: 'neutral-2', type: 'embedding', output_modalities: ['text'] },
            { id: 'neutral-3' },
          ],
        }),
      ),
  )
  const [adapter] = createOpenAiModelDiscoveryAdapters(fetch, async () => ({
    endpoint: 'https://relay.example.test',
    headers: {},
  }))
  const result = await adapter!.discover(request('text-connection'))
  expect(result.models[0]?.directory).toMatchObject({ mediaKind: 'image', responseModalities: ['Image'] })
  expect(result.models[1]?.directory?.capabilities).toEqual(['ME'])
  expect(result.models[2]?.directory).toBeUndefined()
})

it('normalizes declared operations and retains mixed non-text evidence without interpreting model names', async () => {
  const [adapter] = createOpenAiModelDiscoveryAdapters(async () => new Response(JSON.stringify({
    data: [
      { id: 'Org/New-Text.2026', type: ' TEXT_GENERATION ' },
      { id: 'neutral-mixed', capabilities: ['text_generation', 'embedding'], output_modalities: ['Text', 'Image'] },
      { id: 'neutral-audio', type: 'audio_generation' },
      { id: 'neutral-rerank', type: 'reranking' },
      { id: 'looks-like-an-image' },
    ],
  })), async () => ({ endpoint: 'https://relay.example.test', headers: {} }))
  const result = await adapter!.discover(request('text-connection'))
  const rows = new Map(result.models.map(model => [model.upstreamModel, model]))
  expect(rows.get('Org/New-Text.2026')?.directory).toMatchObject({ mediaKind: 'text', capabilities: ['TG'] })
  expect(rows.get('neutral-mixed')?.directory).toMatchObject({ capabilities: ['TG', 'ME'], responseModalities: ['Text', 'Image'] })
  expect(rows.get('neutral-audio')?.directory).toMatchObject({ mediaKind: 'audio', audioCategory: 'audio_output', capabilities: [] })
  expect(rows.get('neutral-rerank')?.directory).toMatchObject({ capabilities: ['TR'] })
  expect(rows.get('looks-like-an-image')?.directory).toBeUndefined()
})
