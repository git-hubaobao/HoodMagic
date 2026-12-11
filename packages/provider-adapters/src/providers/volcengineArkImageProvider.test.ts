import { describe, expect, it, vi } from 'vitest'

import { Image2AdapterError, type Image2GenerateRequest, type Image2RequestOptions } from '../image2/types'
import {
  buildVolcengineArkImageGenerationRequestBody,
  generateVolcengineArkImage,
  getVolcengineArkImageGenerationUrl,
} from './volcengineArkImageProvider'

const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADElEQVR42mNk+M/wHwAF/gL+fM6uewAAAABJRU5ErkJggg=='

const request: Image2GenerateRequest = {
  provider: {
    baseUrl: 'https://ark.cn-beijing.volces.com',
    apiKey: 'ark-test-secret',
  },
  model: 'doubao-seedream-5-0-pro-260628',
  prompt: 'A paper lantern in a misty forest',
  size: '1024x1024',
  responseFormat: 'b64_json',
  outputFormat: 'jpeg',
}

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

describe('Volcengine Ark image provider contract', () => {
  it.each([
    'https://ark.cn-beijing.volces.com',
    'https://ark.cn-beijing.volces.com/api/v3',
    'https://ark.cn-beijing.volces.com/api/v3/',
  ])('uses the documented Ark image route and verified JSON fields from %s', async (baseUrl) => {
    const calls: Array<[RequestInfo | URL, RequestInit | undefined]> = []
    const fetch: NonNullable<Image2RequestOptions['fetch']> = vi.fn(async (input, init) => {
      calls.push([input, init])
      return jsonResponse({ data: [{ outputIndex: 0, url: 'https://cdn.example.test/ark-image.jpeg' }] })
    })

    const result = await generateVolcengineArkImage(
      { ...request, provider: { ...request.provider, baseUrl } },
      { fetch, timeoutMs: 1_234, maxResponseBytes: 2_048 },
    )

    const call = calls[0]
    if (!call) throw new Error('Expected one Volcengine Ark image request.')
    const [url, init] = call
    if (!init) throw new Error('Expected Volcengine Ark image request options.')
    expect(String(url)).toBe('https://ark.cn-beijing.volces.com/api/v3/images/generations')
    expect(init).toMatchObject({
      method: 'POST',
      headers: {
        Authorization: 'Bearer ark-test-secret',
        'Content-Type': 'application/json',
      },
    })
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(JSON.parse(String(init.body))).toEqual({
      model: 'doubao-seedream-5-0-pro-260628',
      prompt: 'A paper lantern in a misty forest',
      size: '1024x1024',
      response_format: 'b64_json',
      output_format: 'jpeg',
    })
    expect(result.images).toEqual([
      {
        outputIndex: 0,
        url: 'https://cdn.example.test/ark-image.jpeg',
        revisedPrompt: undefined,
        width: undefined,
        height: undefined,
      },
    ])
  })

  it('normalizes documented b64_json output', async () => {
    const result = await generateVolcengineArkImage(
      {
        provider: request.provider,
        model: request.model,
        prompt: request.prompt,
        size: request.size,
      },
      { fetch: async () => jsonResponse({ data: [{ b64_json: pngBase64 }] }) },
    )

    expect(result.images).toEqual([
      { outputIndex: 0, b64Json: pngBase64, revisedPrompt: undefined, width: undefined, height: undefined },
    ])
  })

  it.each([
    ['quality', { quality: 'high' as const }],
    ['webp output format', { outputFormat: 'webp' as const }],
  ])('rejects unsupported %s rather than sending an unverified Ark field', async (_case, overrides) => {
    const fetch = vi.fn()

    await expect(generateVolcengineArkImage({ ...request, ...overrides }, { fetch })).rejects.toMatchObject({
      code: 'volcengine_ark_image_parameter_unsupported',
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('accepts explicit single output and rejects unreviewed pro group counts', () => {
    expect(buildVolcengineArkImageGenerationRequestBody({ ...request, n: 1 })).not.toHaveProperty('n')
    expect(() => buildVolcengineArkImageGenerationRequestBody({ ...request, n: 2 })).toThrowError()
  })

  it('rejects reference and mask inputs rather than treating them as OpenAI multipart edits', async () => {
    const fetch = vi.fn()
    const unsupportedRequest = {
      ...request,
      referenceImages: [{ name: 'reference.png' }],
      mask: { name: 'mask.png' },
    } as unknown as Image2GenerateRequest

    await expect(generateVolcengineArkImage(unsupportedRequest, { fetch })).rejects.toMatchObject({
      code: 'volcengine_ark_image_edit_unsupported',
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('uses the shared bounded transport error path without exposing an upstream API key', async () => {
    const error = await generateVolcengineArkImage(request, {
      fetch: async () =>
        jsonResponse(
          {
            error: {
              message: 'Bearer ark-test-secret rejected',
              type: 'authentication_error',
            },
          },
          401,
        ),
    }).catch((caught: unknown) => caught)

    expect(error).toMatchObject({
      code: 'image2_upstream_error',
      status: 401,
    })
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).not.toContain('ark-test-secret')
    expect(JSON.stringify(error)).not.toContain('ark-test-secret')
  })

  it.each([
    ['https://ark.cn-beijing.volces.com/api/v3/images/generations', 'operation URL'],
    ['https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks', 'another media operation URL'],
    ['https://ark.cn-beijing.volces.com/api/v3/models', 'models operation URL'],
    ['https://relay.example.test/ark/api/v3/chat/completions', 'operation URL behind a relay prefix'],
    ['https://user:secret@ark.cn-beijing.volces.com', 'embedded credentials'],
    ['http://ark.cn-beijing.volces.com', 'insecure protocol'],
    ['https://ark.cn-beijing.volces.com?token=secret', 'query parameter'],
  ])('rejects an unsafe or non-root Ark base URL: %s', (baseUrl) => {
    expect(() => getVolcengineArkImageGenerationUrl(baseUrl)).toThrowError(Image2AdapterError)
  })

  it.each([
    'https://relay.example.test/ark',
    'https://relay.example.test/ark/api/v3',
    'https://relay.example.test/ark/api/v3/',
  ])('preserves the relay prefix and appends the Ark image operation once for %s', (baseUrl) => {
    expect(getVolcengineArkImageGenerationUrl(baseUrl)).toBe('https://relay.example.test/ark/api/v3/images/generations')
  })

  it('does not serialize unsupported fields when building the documented request body', () => {
    expect(
      buildVolcengineArkImageGenerationRequestBody({
        ...request,
        responseFormat: 'url',
        outputFormat: 'png',
      }),
    ).toEqual({
      model: 'doubao-seedream-5-0-pro-260628',
      prompt: 'A paper lantern in a misty forest',
      size: '1024x1024',
      response_format: 'url',
      output_format: 'png',
    })
  })
})
