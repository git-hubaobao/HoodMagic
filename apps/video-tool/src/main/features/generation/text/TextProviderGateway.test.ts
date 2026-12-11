import type { GenerationRun } from '@hoodmagic/generation-core'
import type { ProviderHttpClient, ProviderHttpRequest, ProviderHttpResponse } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import {
  generateOpenAiTextConnectionTest,
  OpenAiTextProviderGateway,
  textProviderEndpoint,
} from './TextProviderGateway'
import { TextRequestMapper } from './TextRequestMapper'

const request = {
  runId: 'run-text-1',
  providerId: 'provider-1',
  model: 'model-1',
  runtimeBinding: {
    modelConfigId: 'model-config-1',
    providerProfileId: 'provider-1',
    providerConnectionId: 'connection-1',
    adapterId: 'openai.chat-completions' as const,
    contractVersion: 1 as const,
    upstreamModel: 'model-1',
  },
  messages: [{ role: 'user' as const, content: 'Hello' }],
  temperature: 0.6,
  maxTokens: 256,
  effectiveConfiguration: {
    providerId: 'provider-1',
    model: 'model-1',
    temperature: 0.6,
    maxTokens: 256,
  },
}

const response = (body: unknown, status = 200): ProviderHttpResponse => ({
  status,
  headers: { 'content-type': 'application/json' },
  body: new TextEncoder().encode(JSON.stringify(body)),
  elapsedMs: 12,
  providerRequestId: 'request-safe-1',
})

const v5Run = (): GenerationRun =>
  Object.freeze({
    id: 'run-text-v5-1',
    commandId: 'command-text-v5-1',
    commandFingerprint: 'fingerprint-text-v5-1',
    workflowId: 'workflow-text-v5-1',
    nodeId: 'node-text-v5-1',
    mediaKind: 'text',
    purpose: 'generation',
    status: 'accepted',
    revision: 0,
    submissionSequence: 0,
    inputSnapshot: { prompt: 'Hello from a V5 text run.' },
    configurationSnapshot: {
      providerId: 'provider-1',
      model: 'model-1',
      modelConfigId: 'model-config-1',
      providerProfileId: 'provider-1',
      providerConnectionId: 'connection-1',
      adapterId: 'openai.chat-completions',
      contractVersion: 1,
      upstreamModel: 'model-1',
      temperature: 0.6,
      maxTokens: 256,
    },
    submittedBy: 'user',
    expectedNodeRevision: 1,
    artifactIds: Object.freeze([]),
    acceptedAt: '2026-09-05T00:00:00.000Z',
    updatedAt: '2026-09-05T00:00:00.000Z',
  })

describe('OpenAiTextProviderGateway', () => {
  it('rejects Responses on a text adapter that has no implemented Responses codec before HTTP', async () => {
    const invoke = vi.fn<ProviderHttpClient['request']>()
    const gateway = new OpenAiTextProviderGateway({
      httpClient: { request: invoke },
      resolveBinding: async () => ({
        baseUrl: 'https://provider.example/v1',
        apiKey: 'fixture-only',
        accountScope: 'fixture',
        capabilities: { protocol: 'responses', tokenParameter: 'max_output_tokens', supportsTemperature: false },
      }),
    })
    await expect(
      gateway.generate(
        {
          ...request,
          runtimeBinding: { ...request.runtimeBinding, adapterId: 'minimax.chat-completions' },
        },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'text_protocol_unsupported' })
    expect(invoke).not.toHaveBeenCalled()
  })
  it.each([
    ['openai.chat-completions', 'https://provider.example/v1', 'https://provider.example/v1/chat/completions'],
    ['minimax.chat-completions', 'https://api.minimax.cn', 'https://api.minimax.cn/v1/chat/completions'],
    [
      'volcengine.ark-chat-completions',
      'https://ark.cn-beijing.volces.com',
      'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
    ],
    [
      'volcengine.ark-chat-completions',
      'https://ark.cn-beijing.volces.com/api/v3/',
      'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
    ],
  ] as const)('selects the reviewed %s endpoint', (adapterId, baseUrl, endpoint) => {
    expect(textProviderEndpoint(adapterId, baseUrl)).toBe(endpoint)
  })

  it('runs billable connection checks through the same bounded HttpClient contract', async () => {
    const invoke = vi.fn(async (_request: ProviderHttpRequest) =>
      response({ choices: [{ message: { content: 'HoodMagic connection OK' } }] }),
    )

    await expect(
      generateOpenAiTextConnectionTest(
        { request: invoke },
        {
          correlationId: 'media-connection-test:correlation-1',
          providerId: 'provider-1',
          baseUrl: 'https://provider.example/v1',
          apiKey: 'top-secret',
          model: 'model-1',
          capabilities: { tokenParameter: 'max_tokens', supportsTemperature: true },
          input: 'Reply with exactly: HoodMagic connection OK',
          maxOutputTokens: 32,
        },
      ),
    ).resolves.toEqual({ text: 'HoodMagic connection OK', model: 'model-1', warnings: [] })
    expect(invoke).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: new URL('https://provider.example/v1/chat/completions'),
        correlationId: 'media-connection-test:correlation-1',
        timeoutMs: 600_000,
        maxResponseBytes: 1_048_576,
        expectedContent: 'json',
        headers: {
          Authorization: 'Bearer top-secret',
          'Content-Type': 'application/json',
        },
      }),
    )
    const submitted = JSON.parse(String(invoke.mock.calls[0]?.[0].body)) as Record<string, unknown>
    expect(submitted).toMatchObject({
      model: 'model-1',
      messages: [{ role: 'user', content: 'Reply with exactly: HoodMagic connection OK' }],
      max_tokens: 32,
    })
    expect(
      JSON.stringify(
        await generateOpenAiTextConnectionTest(
          { request: invoke },
          {
            correlationId: 'media-connection-test:correlation-2',
            providerId: 'provider-1',
            baseUrl: 'https://provider.example/v1',
            apiKey: 'top-secret',
            model: 'model-1',
            capabilities: { tokenParameter: 'max_tokens', supportsTemperature: true },
            input: 'Reply with exactly: HoodMagic connection OK',
            maxOutputTokens: 32,
          },
        ),
      ),
    ).not.toContain('top-secret')
  })

  it('uses the unified bounded provider HttpClient and returns only decoded safe fields', async () => {
    const invoke = vi.fn(async (_request: ProviderHttpRequest) =>
      response({ model: 'model-1', choices: [{ message: { content: 'Generated text' } }] }),
    )
    const httpClient: ProviderHttpClient = { request: invoke }
    const gateway = new OpenAiTextProviderGateway({
      httpClient,
      resolveBinding: async () => ({
        providerId: 'provider-1',
        baseUrl: 'https://provider.example/v1',
        apiKey: 'top-secret',
        accountScope: 'account-1',
        capabilities: { tokenParameter: 'max_tokens', supportsTemperature: true },
      }),
    })

    await expect(gateway.generate(request, new AbortController().signal)).resolves.toEqual({
      text: 'Generated text',
      model: 'model-1',
      requestId: 'request-safe-1',
      warnings: [],
      effectiveConfiguration: {
        timings: { totalMs: expect.any(Number) },
        model: 'model-1',
        tokenParameter: 'max_tokens',
        maxTokens: 256,
        temperatureApplied: true,
        temperature: 0.6,
      },
    })
    expect(invoke).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: new URL('https://provider.example/v1/chat/completions'),
        timeoutMs: 600_000,
        maxResponseBytes: 1_048_576,
        expectedContent: 'json',
        correlationId: 'run-text-1',
        headers: {
          Authorization: 'Bearer top-secret',
          'Content-Type': 'application/json',
        },
      }),
    )
    expect(JSON.stringify(await gateway.generate(request, new AbortController().signal))).not.toContain('top-secret')
  })

  it('keeps an audited V5 runtime binding from the immutable run snapshot through provider dispatch', async () => {
    const invoke = vi.fn(async (_request: ProviderHttpRequest) =>
      response({ model: 'model-1', choices: [{ message: { content: 'V5 mapped text' } }] }),
    )
    const mappedRequest = new TextRequestMapper().map(v5Run())
    const gateway = new OpenAiTextProviderGateway({
      httpClient: { request: invoke },
      resolveBinding: async () => ({
        modelConfigId: 'model-config-1',
        providerProfileId: 'provider-1',
        providerConnectionId: 'connection-1',
        adapterId: 'openai.chat-completions',
        contractVersion: 1,
        upstreamModel: 'model-1',
        baseUrl: 'https://provider.example/v1',
        apiKey: 'top-secret',
        accountScope: 'account-1',
        capabilities: { tokenParameter: 'max_tokens', supportsTemperature: true },
      }),
    })

    expect(mappedRequest.runtimeBinding).toEqual({
      modelConfigId: 'model-config-1',
      providerProfileId: 'provider-1',
      providerConnectionId: 'connection-1',
      adapterId: 'openai.chat-completions',
      contractVersion: 1,
      upstreamModel: 'model-1',
    })
    await expect(gateway.generate(mappedRequest, new AbortController().signal)).resolves.toMatchObject({
      text: 'V5 mapped text',
      model: 'model-1',
    })
    expect(invoke).toHaveBeenCalledOnce()
  })

  it('forwards immutable multimodal content only when the catalog binding explicitly permits images', async () => {
    const invoke = vi.fn(async (_request: ProviderHttpRequest) =>
      response({ model: 'model-1', choices: [{ message: { content: 'Generated text' } }] }),
    )
    const multimodalRequest = {
      ...request,
      attachments: [],
      content: [
        { type: 'text' as const, text: 'user: Describe the image.' },
        { type: 'image_url' as const, image_url: { url: 'data:image/png;base64,AA==' } },
      ],
    }
    const supported = new OpenAiTextProviderGateway({
      httpClient: { request: invoke },
      resolveBinding: async () => ({
        providerId: 'provider-1',
        baseUrl: 'https://provider.example/v1',
        apiKey: 'top-secret',
        accountScope: 'account-1',
        capabilities: { tokenParameter: 'max_tokens' as const, supportsTemperature: true, supportsImageInput: true },
      }),
    })
    await expect(supported.generate(multimodalRequest, new AbortController().signal)).resolves.toMatchObject({
      text: 'Generated text',
    })
    expect(JSON.parse(String(invoke.mock.calls[0]?.[0].body))).toMatchObject({
      messages: [{ role: 'user', content: multimodalRequest.content }],
    })

    const unsupported = new OpenAiTextProviderGateway({
      httpClient: { request: invoke },
      resolveBinding: async () => ({
        providerId: 'provider-1',
        baseUrl: 'https://provider.example/v1',
        apiKey: 'top-secret',
        accountScope: 'account-1',
        capabilities: { tokenParameter: 'max_tokens' as const, supportsTemperature: true },
      }),
    })
    await expect(unsupported.generate(multimodalRequest, new AbortController().signal)).rejects.toMatchObject({
      code: 'unsupported_image_input',
    })
  })

  it('maps non-success and malformed bodies without persisting raw response content', async () => {
    const rejected = new OpenAiTextProviderGateway({
      httpClient: { request: async () => response({ secret: 'provider raw body' }, 400) },
      resolveBinding: async () => ({
        providerId: 'provider-1',
        baseUrl: 'https://provider.example',
        apiKey: 'secret',
        accountScope: 'account-1',
        capabilities: { tokenParameter: 'max_completion_tokens', supportsTemperature: false },
      }),
    })
    await expect(rejected.generate(request, new AbortController().signal)).rejects.toMatchObject({
      code: 'http',
      status: 400,
      message: 'Text provider rejected the request.',
    })
  })

  it('refuses legacy snapshots and changed V5 binding identities before issuing a provider request', async () => {
    const invoke = vi.fn(async (_request: ProviderHttpRequest) =>
      response({ model: 'model-1', choices: [{ message: { content: 'Unexpected request' } }] }),
    )
    const gateway = new OpenAiTextProviderGateway({
      httpClient: { request: invoke },
      resolveBinding: async () => ({
        modelConfigId: 'model-config-1',
        providerProfileId: 'provider-1',
        providerConnectionId: 'different-connection',
        adapterId: 'openai.chat-completions',
        contractVersion: 1,
        upstreamModel: 'model-1',
        baseUrl: 'https://provider.example/v1',
        apiKey: 'top-secret',
        accountScope: 'account-1',
        capabilities: { tokenParameter: 'max_tokens', supportsTemperature: true },
      }),
    })

    const { runtimeBinding: _runtimeBinding, ...legacyRequest } = request
    await expect(gateway.generate(legacyRequest, new AbortController().signal)).rejects.toMatchObject({
      code: 'model_protocol_retired',
    })
    await expect(gateway.generate(request, new AbortController().signal)).rejects.toThrow('immutable run snapshot')
    expect(invoke).not.toHaveBeenCalled()
  })

  it.each([
    ['minimax.chat-completions', 'volcengine.ark-chat-completions'],
    ['volcengine.ark-chat-completions', 'minimax.chat-completions'],
  ] as const)(
    'rejects an immutable %s snapshot when Main resolves %s before issuing a provider request',
    async (snapshotAdapterId, resolvedAdapterId) => {
      const invoke = vi.fn(async (_request: ProviderHttpRequest) =>
        response({ model: 'model-1', choices: [{ message: { content: 'Unexpected request' } }] }),
      )
      const gateway = new OpenAiTextProviderGateway({
        httpClient: { request: invoke },
        resolveBinding: async () => ({
          modelConfigId: 'model-config-1',
          providerProfileId: 'provider-1',
          providerConnectionId: 'connection-1',
          adapterId: resolvedAdapterId,
          contractVersion: 1,
          upstreamModel: 'model-1',
          baseUrl: 'https://provider.example',
          apiKey: 'top-secret',
          accountScope: 'account-1',
          capabilities: { tokenParameter: 'max_tokens', supportsTemperature: true },
        }),
      })

      await expect(
        gateway.generate(
          {
            ...request,
            runtimeBinding: { ...request.runtimeBinding, adapterId: snapshotAdapterId },
          },
          new AbortController().signal,
        ),
      ).rejects.toThrow('immutable run snapshot')
      expect(invoke).not.toHaveBeenCalled()
    },
  )
})


it('rejects retired text snapshots before credentials or HTTP are resolved', async () => {
  const resolveBinding = vi.fn(), send = vi.fn(), stream = vi.fn()
  const gateway = new OpenAiTextProviderGateway({ resolveBinding, httpClient: { request: send } })
  await expect(gateway.generate({ ...request, runtimeBinding: { ...request.runtimeBinding, adapterId: 'moyu.openai-responses' } } as unknown as Parameters<typeof gateway.generate>[0], new AbortController().signal)).rejects.toMatchObject({ code: 'model_protocol_retired' })
  expect(resolveBinding).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled(); expect(stream).not.toHaveBeenCalled()
})
