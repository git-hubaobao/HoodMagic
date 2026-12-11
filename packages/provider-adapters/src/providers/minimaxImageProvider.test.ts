import { describe, expect, it, vi } from 'vitest'

import { Image2AdapterError, type Image2GenerateRequest, type Image2RequestOptions } from '../image2/types'
import {
  buildMiniMaxImageGenerationRequestBody,
  generateMiniMaxImage,
  getMiniMaxImageGenerationUrl,
} from './minimaxImageProvider'

const jpegBase64 = '/9j/4AAQSkZJRgABAQAAAQABAAD/2w=='

const request: Image2GenerateRequest = {
  provider: {
    baseUrl: 'https://api.minimax.cn',
    apiKey: 'minimax-test-secret',
  },
  model: 'image-01',
  prompt: 'A quiet mountain lake at sunrise',
  size: '1024x576',
  n: 2,
  responseFormat: 'b64_json',
}

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

describe('MiniMax image provider contract', () => {
  it('sends fixed 1344x576 dimensions without conflicting aspect ratio', () => {
    expect(buildMiniMaxImageGenerationRequestBody({ ...request, size: '1344x576' })).toMatchObject({
      width: 1344,
      height: 576,
    })
  })
  it.each(['api.minimax.cn', 'api.minimaxi.com', 'api.minimax.io'])('uses %s documented JSON generation path, bearer authorization, and only verified body fields', async host => {
    const calls: Array<[RequestInfo | URL, RequestInit | undefined]> = []
    const fetch: NonNullable<Image2RequestOptions['fetch']> = vi.fn(async (input, init) => {
      calls.push([input, init])
      return jsonResponse({
        base_resp: { status_code: 0 },
        data: { image_urls: ['https://cdn.example.test/generated.jpeg'] },
      })
    })

    const result = await generateMiniMaxImage({ ...request, provider: { ...request.provider, baseUrl: `https://${host}/v1` } }, { fetch, timeoutMs: 1_234, maxResponseBytes: 2_048 })

    expect(fetch).toHaveBeenCalledTimes(1)
    const call = calls[0]
    if (!call) throw new Error('Expected one MiniMax image request.')
    const [url, init] = call
    if (!init) throw new Error('Expected MiniMax image request options.')
    expect(String(url)).toBe(`https://${host}/v1/image_generation`)
    expect(init).toMatchObject({
      method: 'POST',
      headers: {
        Authorization: 'Bearer minimax-test-secret',
        'Content-Type': 'application/json',
      },
    })
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(JSON.parse(String(init.body))).toEqual({
      model: 'image-01',
      prompt: 'A quiet mountain lake at sunrise',
      width: 1024,
      height: 576,
      response_format: 'base64',
      n: 2,
    })
    expect(result.images).toEqual([
      {
        outputIndex: 0,
        url: 'https://cdn.example.test/generated.jpeg',
        revisedPrompt: undefined,
        width: undefined,
        height: undefined,
      },
    ])
    expect(result.request).toEqual({
      model: 'image-01',
      size: '1024x576',
      responseFormat: 'b64_json',
      n: 2,
    })
  })

  it('normalizes documented base64 output without retaining the provider response', async () => {
    const result = await generateMiniMaxImage(
      { ...request, responseFormat: 'url' },
      {
        fetch: async () =>
          jsonResponse({
            base_resp: { status_code: 0 },
            data: { image_base64: [jpegBase64] },
          }),
      },
    )

    expect(result.images).toEqual([
      { outputIndex: 0, b64Json: jpegBase64, revisedPrompt: undefined, width: undefined, height: undefined },
    ])
    expect(JSON.stringify(result)).not.toContain('base_resp')
  })

  it('rejects dimensions outside the fixed-pixel contract instead of silently falling back to ratio', () => {
    expect(() => buildMiniMaxImageGenerationRequestBody({ ...request, size: '3840x2160' })).toThrowError(
      Image2AdapterError,
    )
  })

  it('uses the selected fixed-pixel protocol for a configured upstream alias', async () => {
    const fetch = vi.fn(async (_input, init) => {
      const body = JSON.parse(String(init?.body))
      // Simulate documented precedence: sending aspect_ratio would cause 1280x720.
      const actualSize = body.aspect_ratio ? '1280x720' : `${body.width}x${body.height}`
      expect(actualSize).toBe('1024x576')
      expect(body).not.toHaveProperty('aspect_ratio')
      return jsonResponse({ base_resp: { status_code: 0 }, data: { image_base64: [jpegBase64] } })
    })
    const result = await generateMiniMaxImage({ ...request, model: 'configured-image-alias' }, { fetch })
    expect(result.requestSummary).toMatchObject({ size: '1024x576', responseFormat: 'base64', httpStatus: 200 })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['unsupported aspect ratio', { size: '1000x900' }],
    ['unsupported quality', { quality: 'high' as const }],
    ['unsupported output format', { outputFormat: 'png' as const }],
    ['invalid n', { n: 10 }],
  ])('rejects %s without sending a request', async (_case, overrides) => {
    const fetch = vi.fn()

    await expect(generateMiniMaxImage({ ...request, ...overrides }, { fetch })).rejects.toBeInstanceOf(
      Image2AdapterError,
    )
    expect(fetch).not.toHaveBeenCalled()
  })

  it('rejects reference, image, and mask inputs instead of reinterpreting them as an edit request', async () => {
    const fetch = vi.fn()
    const unsupportedRequest = {
      ...request,
      images: [{ name: 'reference.png' }],
      mask: { name: 'mask.png' },
    } as unknown as Image2GenerateRequest

    await expect(generateMiniMaxImage(unsupportedRequest, { fetch })).rejects.toMatchObject({
      code: 'minimax_image_edit_unsupported',
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('checks base_resp status_code and does not expose raw provider fields or API keys', async () => {
    const error = await generateMiniMaxImage(request, {
      fetch: async () =>
        jsonResponse({
          base_resp: {
            status_code: 1004,
            status_msg: 'Authorization Bearer minimax-test-secret was rejected',
          },
          data: { image_urls: [] },
        }),
    }).catch((caught: unknown) => caught)

    expect(error).toMatchObject({
      code: 'minimax_image_upstream_error',
      upstreamCode: '1004',
      status: 200,
    })
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).not.toContain('minimax-test-secret')
    expect(JSON.stringify(error)).not.toContain('minimax-test-secret')
    expect(JSON.stringify(error)).not.toContain('status_msg')
  })

  it.each([
    ['https://user:secret@api.minimax.cn', 'embedded credentials'],
    ['http://api.minimax.cn', 'insecure protocol'],
    ['https://api.minimax.cn?secret=query', 'query parameters'],
    ['https://api.minimax.cn#fragment', 'fragment'],
  ])('rejects an unsafe base URL: %s', (baseUrl) => {
    expect(() => getMiniMaxImageGenerationUrl(baseUrl)).toThrowError(Image2AdapterError)
  })

  it('normalizes a terminal v1 service path without duplicating the documented route', () => {
    expect(getMiniMaxImageGenerationUrl('https://relay.example.test/gateway/v1/')).toBe(
      'https://relay.example.test/gateway/v1/image_generation',
    )
  })
})

