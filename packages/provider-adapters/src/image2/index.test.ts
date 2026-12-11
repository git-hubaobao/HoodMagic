import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  generateImageEditWithImage2,
  generateImageWithImage2,
  Image2AdapterError,
  type Image2EditRequest,
  type Image2GenerateRequest,
  type Image2RequestOptions,
} from './index'

const jpegBase64 = '/9j/4AAQSkZJRgABAQAAAQABAAD/2w=='
const jpegDataUrl = `data:image/jpeg;base64,${jpegBase64}`

const baseRequest: Image2GenerateRequest = {
  provider: {
    baseUrl: 'https://api.openai.com',
    apiKey: 'test-api-key',
  },
  model: 'gpt-image-2',
  prompt: 'A quiet mountain lake',
  size: '3840x2160',
}

const createPngHeader = (width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array(33)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  bytes.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8)
  new DataView(bytes.buffer).setUint32(16, width)
  new DataView(bytes.buffer).setUint32(20, height)
  bytes.set([0x08, 0x06, 0x00, 0x00, 0x00], 24)
  return bytes
}

const pngBytes = createPngHeader(3840, 2160)
const maskBytes = createPngHeader(3840, 2160)

const baseEditRequest: Image2EditRequest = {
  provider: {
    baseUrl: 'https://api.openai.com',
    apiKey: 'test-api-key',
  },
  model: 'gpt-image-2',
  prompt: 'Make this cyberpunk while preserving the subject composition.',
  images: [
    {
      name: 'reference.png',
      mimeType: 'image/png',
      buffer: pngBytes,
    },
  ],
  size: '1024x1024',
  quality: 'low',
  outputFormat: 'png',
  responseFormat: 'b64_json',
  sendOutputFormat: true,
  sendResponseFormat: true,
}

const baseEditMask = {
  name: 'mask.png',
  mimeType: 'image/png',
  buffer: maskBytes,
} satisfies Image2EditRequest['mask']

const createJsonResponse = (body: unknown, status = 200): Response => {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
    },
  })
}

const mockFetchResponse = (body: unknown, status = 200) => {
  const fetchMock = vi.fn().mockResolvedValue(createJsonResponse(body, status))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const readRequestBody = (fetchMock: ReturnType<typeof mockFetchResponse>) => {
  const init = fetchMock.mock.calls[0]?.[1] as RequestInit
  return JSON.parse(String(init.body)) as Record<string, unknown>
}

const readFormDataBody = (fetchMock: ReturnType<typeof mockFetchResponse>) => {
  const init = fetchMock.mock.calls[0]?.[1] as RequestInit
  return init.body as FormData
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('generateImageWithImage2', () => {
  it('passes 3840x2160 through to request body.size', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    await generateImageWithImage2({
      ...baseRequest,
      size: '3840x2160',
    })

    expect(readRequestBody(fetchMock).size).toBe('3840x2160')
  })

  it.each([
    ['2k', '21:9', '2016x864'],
    ['2k', '16:9', '2048x1152'],
    ['2k', '3:2', '2016x1344'],
    ['2k', '4:3', '2048x1536'],
    ['2k', '1:1', '1920x1920'],
    ['2k', '3:4', '1536x2048'],
    ['2k', '2:3', '1344x2016'],
    ['2k', '9:16', '1152x2048'],
    ['4k', '21:9', '3808x1632'],
    ['4k', '16:9', '3840x2160'],
    ['4k', '3:2', '3216x2144'],
    ['4k', '4:3', '2880x2160'],
    ['4k', '1:1', '2160x2160'],
    ['4k', '3:4', '2160x2880'],
    ['4k', '2:3', '2144x3216'],
    ['4k', '9:16', '2160x3840'],
  ] as const)('sends the compiled %s %s fixed size %s in the image-2 request body', async (_tier, _ratio, size) => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    await generateImageWithImage2({ ...baseRequest, size })

    expect(readRequestBody(fetchMock).size).toBe(size)
  })

  it('does not send response_format by default', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    await generateImageWithImage2(baseRequest)

    expect(readRequestBody(fetchMock)).not.toHaveProperty('response_format')
  })

  it('sends response_format only when responseFormat is b64_json', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    await generateImageWithImage2({
      ...baseRequest,
      responseFormat: 'b64_json',
    })

    expect(readRequestBody(fetchMock).response_format).toBe('b64_json')
  })

  it('sends response_format only when responseFormat is url', async () => {
    const fetchMock = mockFetchResponse({ data: [{ url: 'https://cdn.example.com/image.jpeg' }] })

    await generateImageWithImage2({
      ...baseRequest,
      responseFormat: 'url',
    })

    expect(readRequestBody(fetchMock).response_format).toBe('url')
  })

  it('does not send output_format when outputFormat is omitted', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    await generateImageWithImage2(baseRequest)

    expect(readRequestBody(fetchMock)).not.toHaveProperty('output_format')
  })

  it('sends output_format only when outputFormat is provided', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    await generateImageWithImage2({
      ...baseRequest,
      outputFormat: 'jpeg',
    })

    expect(readRequestBody(fetchMock).output_format).toBe('jpeg')
  })

  it('passes 2160x3840 through to request body.size', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    await generateImageWithImage2({
      ...baseRequest,
      size: '2160x3840',
    })

    expect(readRequestBody(fetchMock).size).toBe('2160x3840')
  })

  it('fails on empty size without falling back to 1024x1024', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      generateImageWithImage2({
        ...baseRequest,
        size: '',
      }),
    ).rejects.toMatchObject({
      code: 'invalid_image2_size',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each(['3:4', '9:16', '2k', '4k', 'smart', 'auto', '2048X1152'])(
    'rejects a non-pixel provider size %s',
    async (size) => {
      const fetchMock = vi.fn()
      vi.stubGlobal('fetch', fetchMock)

      await expect(
        generateImageWithImage2({
          ...baseRequest,
          size,
        }),
      ).rejects.toMatchObject({
        code: 'invalid_image2_size',
      })
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )

  it('does not create a double slash endpoint when baseUrl ends with a slash', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    await generateImageWithImage2({
      ...baseRequest,
      provider: {
        ...baseRequest.provider,
        baseUrl: 'https://api.openai.com/',
      },
    })

    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.openai.com/v1/images/generations')
  })

  it('does not duplicate v1 when baseUrl already names the API root', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    await generateImageWithImage2({
      ...baseRequest,
      provider: {
        ...baseRequest.provider,
        baseUrl: 'https://api.openai.com/v1/',
      },
      size: '3840x2160',
    })

    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.openai.com/v1/images/generations')
    expect(readRequestBody(fetchMock)).toMatchObject({
      size: '3840x2160',
    })
    expect(readRequestBody(fetchMock)).not.toHaveProperty('output_format')
    expect(readRequestBody(fetchMock)).not.toHaveProperty('response_format')
  })

  it('throws a structured adapter error for upstream non-2xx responses', async () => {
    mockFetchResponse(
      {
        error: {
          type: 'invalid_request_error',
          code: 'invalid_size',
          message: 'The requested size is not supported.',
        },
      },
      400,
    )

    await expect(generateImageWithImage2(baseRequest)).rejects.toMatchObject({
      code: 'image2_upstream_error',
      message: 'The requested size is not supported.',
      status: 400,
      upstreamType: 'invalid_request_error',
      upstreamCode: 'invalid_size',
      requestSummary: {
        model: 'gpt-image-2',
        size: '3840x2160',
        quality: 'auto',
        outputFormat: 'not_sent',
        responseFormat: 'not_sent',
      },
    })
  })

  it('does not leak apiKey in upstream error requestSummary', async () => {
    mockFetchResponse(
      {
        error: {
          message: "Unknown parameter: 'response_format'.",
        },
      },
      400,
    )

    try {
      await generateImageWithImage2(baseRequest)
      throw new Error('Expected generateImageWithImage2 to fail.')
    } catch (error) {
      expect(error).toBeInstanceOf(Image2AdapterError)
      expect(error).toMatchObject({
        requestSummary: {
          responseFormat: 'not_sent',
        },
      })
      expect(JSON.stringify(error)).not.toContain(baseRequest.provider.apiKey)
    }
  })

  it('throws no_image_returned when upstream returns no image payload', async () => {
    mockFetchResponse({ data: [{}] })

    try {
      await generateImageWithImage2(baseRequest)
      throw new Error('Expected generateImageWithImage2 to fail.')
    } catch (error) {
      expect(error).toBeInstanceOf(Image2AdapterError)
      expect(error).toMatchObject({
        code: 'no_image_returned',
      })
    }
  })

  it('normalizes b64_json JPEG base64 as b64Json', async () => {
    mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    const result = await generateImageWithImage2(baseRequest)

    expect(result.images[0]?.b64Json).toBe(jpegBase64)
    expect(result.images[0]?.url).toBeUndefined()
  })

  it('normalizes image data URLs as b64Json', async () => {
    mockFetchResponse({ data: [{ b64_json: jpegDataUrl }] })

    const result = await generateImageWithImage2(baseRequest)

    expect(result.images[0]?.b64Json).toBe(jpegDataUrl)
    expect(result.images[0]?.url).toBeUndefined()
  })

  it('normalizes HTTPS URLs as url', async () => {
    mockFetchResponse({ data: [{ url: 'https://cdn.example.com/image.jpeg' }] })

    const result = await generateImageWithImage2(baseRequest)

    expect(result.images[0]?.url).toBe('https://cdn.example.com/image.jpeg')
    expect(result.images[0]?.b64Json).toBeUndefined()
  })

  it('rejects plain text image payloads without treating them as b64Json', async () => {
    mockFetchResponse({ data: [{ b64_json: 'this is not image base64' }] })

    await expect(generateImageWithImage2(baseRequest)).rejects.toMatchObject({
      code: 'invalid_image_payload',
    })
  })

  it('rejects JSON text image payloads without treating them as b64Json', async () => {
    mockFetchResponse({ data: [{ b64_json: '{"error":"not an image"}' }] })

    await expect(generateImageWithImage2(baseRequest)).rejects.toMatchObject({
      code: 'invalid_image_payload',
    })
  })
})

describe('Images-compatible transport boundaries', () => {
  const createInjectedFetch = (body: unknown, status = 200, headers?: HeadersInit) =>
    vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(body), {
        status,
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
      }),
    )

  it('sends an opaque upstream model verbatim for generation', async () => {
    const fetchImpl = createInjectedFetch({ data: [{ b64_json: jpegBase64 }] })

    await generateImageWithImage2(
      {
        ...baseRequest,
        model: 'vendor/custom-image-v7',
      },
      { fetch: fetchImpl },
    )

    const init = fetchImpl.mock.calls[0]?.[1]
    expect(JSON.parse(String(init?.body)).model).toBe('vendor/custom-image-v7')
  })

  it('sends an opaque upstream model verbatim for edits', async () => {
    const fetchImpl = createInjectedFetch({ data: [{ b64_json: jpegBase64 }] })

    await generateImageEditWithImage2(
      {
        ...baseEditRequest,
        model: 'vendor/reference-image@2026-07',
      },
      { fetch: fetchImpl },
    )

    const formData = fetchImpl.mock.calls[0]?.[1]?.body as FormData
    expect(formData.get('model')).toBe('vendor/reference-image@2026-07')
  })

  it('preserves leading and trailing whitespace in edit model and prompt fields', async () => {
    const fetchImpl = createInjectedFetch({ data: [{ b64_json: jpegBase64 }] })
    const model = '  vendor/reference-image@2026-07  '
    const prompt = '  Preserve intentional prompt whitespace.\n'

    await generateImageEditWithImage2(
      {
        ...baseEditRequest,
        model,
        prompt,
      },
      { fetch: fetchImpl },
    )

    const formData = fetchImpl.mock.calls[0]?.[1]?.body as FormData
    expect(formData.get('model')).toBe(model)
    expect(formData.get('prompt')).toBe(prompt)
  })

  it.each([
    ['https://provider.example', 'https://provider.example/v1/images/generations'],
    ['https://provider.example/', 'https://provider.example/v1/images/generations'],
    ['https://provider.example/v1', 'https://provider.example/v1/images/generations'],
    ['https://provider.example/v1/', 'https://provider.example/v1/images/generations'],
    ['https://provider.example/proxy/openai', 'https://provider.example/proxy/openai/v1/images/generations'],
    ['https://provider.example/proxy/openai/v1/', 'https://provider.example/proxy/openai/v1/images/generations'],
  ])('builds the fixed generation endpoint from %s', async (baseUrl, expectedEndpoint) => {
    const fetchImpl = createInjectedFetch({ data: [{ b64_json: jpegBase64 }] })

    await generateImageWithImage2(
      {
        ...baseRequest,
        provider: { ...baseRequest.provider, baseUrl },
      },
      { fetch: fetchImpl },
    )

    expect(fetchImpl.mock.calls[0]?.[0]).toBe(expectedEndpoint)
  })

  it.each([
    ['https://provider.example', 'https://provider.example/v1/images/edits'],
    ['https://provider.example/', 'https://provider.example/v1/images/edits'],
    ['https://provider.example/v1', 'https://provider.example/v1/images/edits'],
    ['https://provider.example/v1/', 'https://provider.example/v1/images/edits'],
    ['https://provider.example/proxy/openai', 'https://provider.example/proxy/openai/v1/images/edits'],
    ['https://provider.example/proxy/openai/v1/', 'https://provider.example/proxy/openai/v1/images/edits'],
  ])('builds the fixed edit endpoint from %s', async (baseUrl, expectedEndpoint) => {
    const fetchImpl = createInjectedFetch({ data: [{ b64_json: jpegBase64 }] })

    await generateImageEditWithImage2(
      {
        ...baseEditRequest,
        provider: { ...baseEditRequest.provider, baseUrl },
      },
      { fetch: fetchImpl },
    )

    expect(fetchImpl.mock.calls[0]?.[0]).toBe(expectedEndpoint)
  })

  it('ignores legacy endpoint override properties and keeps the fixed endpoint', async () => {
    const fetchImpl = createInjectedFetch({ data: [{ b64_json: jpegBase64 }] })
    const providerWithLegacyOverride = {
      ...baseRequest.provider,
      endpointPath: '/arbitrary/provider/script',
    }

    await generateImageWithImage2(
      {
        ...baseRequest,
        provider: providerWithLegacyOverride,
      },
      { fetch: fetchImpl },
    )

    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://api.openai.com/v1/images/generations')
  })

  it('removes signed query parameters and fragments from the configured base URL', async () => {
    const fetchImpl = createInjectedFetch({ data: [{ b64_json: jpegBase64 }] })

    const result = await generateImageWithImage2(
      {
        ...baseRequest,
        provider: {
          ...baseRequest.provider,
          baseUrl: 'https://provider.example/proxy?token=must-not-leak#fragment',
        },
      },
      { fetch: fetchImpl },
    )

    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://provider.example/proxy/v1/images/generations')
    expect(JSON.stringify(result.requestSummary)).not.toContain('must-not-leak')
  })

  it('rejects embedded URL credentials before making a request', async () => {
    const fetchImpl = createInjectedFetch({ data: [{ b64_json: jpegBase64 }] })

    await expect(
      generateImageWithImage2(
        {
          ...baseRequest,
          provider: { ...baseRequest.provider, baseUrl: 'https://user:password@provider.example' },
        },
        { fetch: fetchImpl },
      ),
    ).rejects.toMatchObject({ code: 'invalid_image2_base_url' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('uses only POST Bearer JSON transport for generation', async () => {
    const fetchImpl = createInjectedFetch({ data: [{ b64_json: jpegBase64 }] })

    await generateImageWithImage2(baseRequest, { fetch: fetchImpl })

    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-api-key',
        'Content-Type': 'application/json',
      },
    })
  })

  it('uses only POST Bearer multipart transport for edits without setting Content-Type', async () => {
    const fetchImpl = createInjectedFetch({ data: [{ b64_json: jpegBase64 }] })

    await generateImageEditWithImage2(baseEditRequest, { fetch: fetchImpl })

    const init = fetchImpl.mock.calls[0]?.[1]
    expect(init?.method).toBe('POST')
    expect(init?.headers).toEqual({ Authorization: 'Bearer test-api-key' })
    expect(init?.body).toBeInstanceOf(FormData)
  })

  it('uses the injected fetch with a combined timeout and caller AbortSignal', async () => {
    const fetchImpl = createInjectedFetch({ data: [{ b64_json: jpegBase64 }] })
    const controller = new AbortController()
    const options: Image2RequestOptions = {
      fetch: fetchImpl,
      signal: controller.signal,
    }

    await generateImageWithImage2(baseRequest, options)

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal)
    expect(fetchImpl.mock.calls[0]?.[1]?.signal).not.toBe(controller.signal)
  })

  it('aborts once on timeout and reports that automatic retry is unsafe', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation((_input, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('The operation was aborted.', 'AbortError')),
          { once: true },
        )
      })
    })

    await expect(
      generateImageWithImage2(baseRequest, {
        fetch: fetchImpl,
        timeoutMs: 5,
      }),
    ).rejects.toMatchObject({
      code: 'image2_request_timeout',
      retryHint: 'manual_retry',
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('keeps an earlier external abort as the request cause when fetch rejects after the timeout', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    let rejectFetch: ((reason?: unknown) => void) | undefined
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(
      () =>
        new Promise<Response>((_resolve, reject) => {
          rejectFetch = reject
        }),
    )

    try {
      const request = generateImageWithImage2(baseRequest, {
        fetch: fetchImpl,
        signal: controller.signal,
        timeoutMs: 5,
      })
      const rejection = expect(request).rejects.toMatchObject({
        code: 'image2_request_aborted',
        retryHint: 'manual_retry',
      })

      controller.abort(new DOMException('Caller cancelled.', 'AbortError'))
      await vi.advanceTimersByTimeAsync(5)
      rejectFetch?.(new DOMException('The operation was aborted.', 'AbortError'))

      await rejection
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not retry a transport failure after acceptance cannot be determined', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('socket closed after request upload'))

    await expect(generateImageWithImage2(baseRequest, { fetch: fetchImpl })).rejects.toMatchObject({
      code: 'image2_transport_error',
      retryHint: 'manual_retry',
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('rejects malformed successful JSON as a protocol error without retrying', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('{not-json', { status: 200, headers: { 'Content-Type': 'application/json' } }))

    await expect(generateImageWithImage2(baseRequest, { fetch: fetchImpl })).rejects.toMatchObject({
      code: 'image2_protocol_error',
      status: 200,
      retryHint: 'manual_retry',
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('rejects a successful HTML response before JSON decoding', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('<html>Bearer response-secret</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      }),
    )

    const error = await generateImageWithImage2(baseRequest, { fetch: fetchImpl }).catch((caught: unknown) => caught)

    expect(error).toMatchObject({ code: 'image2_protocol_error', retryHint: 'manual_retry' })
    expect(JSON.stringify(error)).not.toContain('response-secret')
  })

  it('maps an HTML upstream failure without retaining the response body', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('<html>Bearer upstream-secret</html>', {
        status: 502,
        headers: { 'Content-Type': 'text/html' },
      }),
    )

    const error = await generateImageWithImage2(baseRequest, { fetch: fetchImpl }).catch((caught: unknown) => caught)

    expect(error).toMatchObject({
      code: 'image2_upstream_error',
      status: 502,
      message: 'Image2 request failed with status 502.',
    })
    expect(JSON.stringify(error)).not.toContain('upstream-secret')
  })

  it('enforces the configured streaming response byte limit without retrying', async () => {
    const fetchImpl = createInjectedFetch({ data: [{ b64_json: jpegBase64 }] })

    await expect(
      generateImageWithImage2(baseRequest, { fetch: fetchImpl, maxResponseBytes: 16 }),
    ).rejects.toMatchObject({ code: 'image2_protocol_error', retryHint: 'manual_retry' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('parses numeric Retry-After without automatically retrying', async () => {
    const fetchImpl = createInjectedFetch({ error: { message: 'Rate limited.' } }, 429, { 'Retry-After': '1.5' })

    await expect(generateImageWithImage2(baseRequest, { fetch: fetchImpl })).rejects.toMatchObject({
      code: 'image2_upstream_error',
      status: 429,
      retryAfterMs: 1500,
      retryHint: 'retry_after',
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('parses HTTP-date Retry-After into milliseconds', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-17T00:00:00.000Z'))
    const fetchImpl = createInjectedFetch({ error: { message: 'Rate limited.' } }, 429, {
      'Retry-After': 'Fri, 17 Jul 2026 00:00:02 GMT',
    })

    try {
      await expect(generateImageWithImage2(baseRequest, { fetch: fetchImpl })).rejects.toMatchObject({
        retryAfterMs: 2000,
        retryHint: 'retry_after',
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    { retryAfter: '86400.001', expectedHint: 'retry_after', expectedDelay: 86_400_000 },
    { retryAfter: '9'.repeat(400), expectedHint: 'manual_retry', expectedDelay: undefined },
  ])('bounds or rejects unsafe Retry-After value $retryAfter', async ({ retryAfter, expectedHint, expectedDelay }) => {
    const fetchImpl = createInjectedFetch({ error: { message: 'Rate limited.' } }, 429, { 'Retry-After': retryAfter })

    const error = await generateImageWithImage2(baseRequest, { fetch: fetchImpl }).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(Image2AdapterError)
    expect(error).toMatchObject({
      code: 'image2_upstream_error',
      status: 429,
      retryHint: expectedHint,
    })
    expect(error).toHaveProperty('retryAfterMs', expectedDelay)
  })

  it('returns multiple valid URL and base64 outputs while skipping an invalid partial item', async () => {
    const fetchImpl = createInjectedFetch({
      data: [{ url: 'https://cdn.example.com/one.png' }, { b64_json: 'not-an-image' }, { b64_json: jpegBase64 }],
    })

    const result = await generateImageWithImage2(baseRequest, { fetch: fetchImpl })

    expect(result.images).toEqual([
      {
        outputIndex: 0,
        url: 'https://cdn.example.com/one.png',
        revisedPrompt: undefined,
        width: undefined,
        height: undefined,
      },
      { outputIndex: 2, b64Json: jpegBase64, revisedPrompt: undefined, width: undefined, height: undefined },
    ])
  })

  it('skips non-record data entries while retaining later valid URL and base64 images', async () => {
    const fetchImpl = createInjectedFetch({
      data: [
        null,
        42,
        [],
        'not-an-item',
        false,
        { url: 'https://cdn.example.com/later.png' },
        { b64_json: jpegBase64 },
      ],
    })

    const result = await generateImageWithImage2(baseRequest, { fetch: fetchImpl })

    expect(result.images).toEqual([
      {
        outputIndex: 5,
        url: 'https://cdn.example.com/later.png',
        revisedPrompt: undefined,
        width: undefined,
        height: undefined,
      },
      { outputIndex: 6, b64Json: jpegBase64, revisedPrompt: undefined, width: undefined, height: undefined },
    ])
  })

  it('returns a stable adapter error when all data entries are structurally invalid', async () => {
    const fetchImpl = createInjectedFetch({ data: [null, 42, [], 'not-an-item', false] })

    await expect(generateImageWithImage2(baseRequest, { fetch: fetchImpl })).rejects.toMatchObject({
      code: 'no_image_returned',
      message: 'Image2 response did not include b64_json or url image data.',
    })
  })

  it('does not expose credentials, authorization, raw bytes, or the upstream raw body', async () => {
    const fetchImpl = createInjectedFetch({
      data: [{ b64_json: jpegBase64 }],
      secretEcho: 'upstream-raw-marker',
    })

    const result = await generateImageWithImage2(baseRequest, { fetch: fetchImpl })
    const serialized = JSON.stringify(result)

    expect(result).not.toHaveProperty('raw')
    expect(result.requestSummary).not.toHaveProperty('apiKey')
    expect(serialized).not.toContain(baseRequest.provider.apiKey)
    expect(serialized).not.toContain('Authorization')
    expect(serialized).not.toContain('upstream-raw-marker')
    expect(serialized).not.toContain('buffer')
  })

  it('redacts an upstream error message that echoes authorization credentials', async () => {
    const fetchImpl = createInjectedFetch(
      {
        error: {
          message: 'Authorization: Bearer test-api-key is invalid.',
          type: 'Authorization',
          code: 'test-api-key',
        },
      },
      401,
    )

    try {
      await generateImageWithImage2(baseRequest, { fetch: fetchImpl })
      throw new Error('Expected the provider request to fail.')
    } catch (error) {
      const serialized = JSON.stringify(error)
      expect(serialized).not.toContain(baseRequest.provider.apiKey)
      expect(serialized).not.toContain('Authorization')
      expect(error).toMatchObject({
        code: 'image2_upstream_error',
        status: 401,
      })
    }
  })

  it('maps a null upstream error body to a generic adapter error', async () => {
    const fetchImpl = createInjectedFetch(null, 502)

    await expect(generateImageWithImage2(baseRequest, { fetch: fetchImpl })).rejects.toMatchObject({
      code: 'image2_upstream_error',
      status: 502,
      message: 'Image2 request failed with status 502.',
    })
  })

  it('ignores non-string upstream error fields without exposing their values', async () => {
    const rawMarker = 'malformed-upstream-raw-marker'
    const fetchImpl = createInjectedFetch(
      {
        error: {
          message: { rawMarker },
          type: [rawMarker],
          code: 123,
        },
      },
      502,
    )

    const error = await generateImageWithImage2(baseRequest, { fetch: fetchImpl }).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(Image2AdapterError)
    expect(error).toMatchObject({
      code: 'image2_upstream_error',
      status: 502,
      message: 'Image2 request failed with status 502.',
    })
    expect(error).toHaveProperty('upstreamType', undefined)
    expect(error).toHaveProperty('upstreamCode', undefined)
    expect(JSON.stringify(error)).not.toContain(rawMarker)
  })
})

describe('generateImageEditWithImage2', () => {
  it('uses the edits endpoint and multipart form data', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    await generateImageEditWithImage2(baseEditRequest)

    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.openai.com/v1/images/edits')
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit
    expect(init.headers).toEqual({
      Authorization: 'Bearer test-api-key',
    })
    expect(init.body).toBeInstanceOf(FormData)
  })

  it('appends image, prompt, model, size, quality, and n fields', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    await generateImageEditWithImage2({
      ...baseEditRequest,
      n: 2,
    })

    const formData = readFormDataBody(fetchMock)
    expect(formData.get('image')).toBeInstanceOf(File)
    expect(formData.get('prompt')).toBe(baseEditRequest.prompt)
    expect(formData.get('model')).toBe('gpt-image-2')
    expect(formData.get('size')).toBe('1024x1024')
    expect(formData.get('quality')).toBe('low')
    expect(formData.get('n')).toBe('2')
  })

  it('allows omitted optional fields at the raw adapter boundary without claiming source-size preservation', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    const result = await generateImageEditWithImage2({
      provider: baseEditRequest.provider,
      model: baseEditRequest.model,
      prompt: baseEditRequest.prompt,
      images: baseEditRequest.images,
      quality: 'low',
      mask: baseEditMask,
    })

    const formData = readFormDataBody(fetchMock)
    expect(formData.has('size')).toBe(false)
    expect(formData.has('n')).toBe(false)
    expect(result.requestSummary).toMatchObject({ mode: 'edit', size: 'not_sent', quality: 'low', hasMask: true })
    expect(result.requestSummary).not.toHaveProperty('n')
  })

  it('appends image, mask, prompt, and model fields for inpainting edits', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    const result = await generateImageEditWithImage2({
      ...baseEditRequest,
      mask: baseEditMask,
    })

    const formData = readFormDataBody(fetchMock)
    expect(formData.get('image')).toBeInstanceOf(File)
    expect(formData.get('mask')).toBeInstanceOf(File)
    expect(formData.get('prompt')).toBe(baseEditRequest.prompt)
    expect(formData.get('model')).toBe('gpt-image-2')
    expect(Array.from(formData.keys()).sort()).toEqual([
      'image',
      'mask',
      'model',
      'output_format',
      'prompt',
      'quality',
      'response_format',
      'size',
    ])
    expect(result.requestSummary).toMatchObject({
      mode: 'edit',
      hasMask: true,
    })
  })

  it('supports multiple image files with documented image array fields', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    await generateImageEditWithImage2({
      ...baseEditRequest,
      images: [
        baseEditRequest.images[0]!,
        {
          name: 'second.png',
          mimeType: 'image/png',
          buffer: pngBytes,
        },
      ],
    })

    const formData = readFormDataBody(fetchMock)
    expect(formData.getAll('image[]')).toHaveLength(2)
    expect(formData.getAll('image[]').every((item) => item instanceof File)).toBe(true)
    expect(formData.get('image')).toBeNull()
  })

  it('sends output_format for edit requests when enabled', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    await generateImageEditWithImage2({
      ...baseEditRequest,
      sendOutputFormat: true,
    })

    expect(readFormDataBody(fetchMock).get('output_format')).toBe('png')
  })

  it('sends response_format for edit requests when enabled', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    await generateImageEditWithImage2({
      ...baseEditRequest,
      sendResponseFormat: true,
      responseFormat: 'b64_json',
    })

    expect(readFormDataBody(fetchMock).get('response_format')).toBe('b64_json')
  })

  it('omits optional format fields for edit requests when disabled', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    const result = await generateImageEditWithImage2({
      ...baseEditRequest,
      sendOutputFormat: false,
      sendResponseFormat: false,
    })

    expect(readFormDataBody(fetchMock).get('output_format')).toBeNull()
    expect(readFormDataBody(fetchMock).get('response_format')).toBeNull()
    expect(result.requestSummary).toMatchObject({ outputFormat: 'not_sent', responseFormat: 'not_sent' })
  })

  it('passes 3840x2160 through without downgrading', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    await generateImageEditWithImage2({
      ...baseEditRequest,
      size: '3840x2160',
    })

    expect(readFormDataBody(fetchMock).get('size')).toBe('3840x2160')
  })

  it('includes edit submit compatibility metadata in summaries', async () => {
    mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    const result = await generateImageEditWithImage2({
      ...baseEditRequest,
      images: [
        {
          ...baseEditRequest.images[0]!,
          buffer: createPngHeader(1536, 864),
        },
      ],
      mask: {
        ...baseEditMask,
        buffer: createPngHeader(1536, 864),
      },
      size: '2016x864',
      quality: 'low',
      editSubmitMode: 'compatible',
      maskSemantic: 'transparent-edit',
      maskColorMode: 'white',
      originalImageWidth: 3840,
      originalImageHeight: 2160,
      submittedImageWidth: 1536,
      submittedImageHeight: 864,
      submittedMaskWidth: 1536,
      submittedMaskHeight: 864,
    })

    expect(result.requestSummary).toMatchObject({
      editSubmitMode: 'compatible',
      maskSemantic: 'transparent-edit',
      maskColorMode: 'white',
      imageBytes: 33,
      originalImageWidth: 3840,
      originalImageHeight: 2160,
      submittedImageWidth: 1536,
      submittedImageHeight: 864,
      submittedMaskWidth: 1536,
      submittedMaskHeight: 864,
      sourceImageWidth: 1536,
      sourceImageHeight: 864,
      maskWidth: 1536,
      maskHeight: 864,
    })
  })

  it('rejects a non-png mask', async () => {
    await expect(
      generateImageEditWithImage2({
        ...baseEditRequest,
        mask: {
          ...baseEditMask,
          mimeType: 'image/jpeg',
        },
      }),
    ).rejects.toMatchObject({
      code: 'invalid_image2_edit_mask',
    })
  })

  it('rejects a mask that is 4MB or larger', async () => {
    await expect(
      generateImageEditWithImage2({
        ...baseEditRequest,
        mask: {
          ...baseEditMask,
          buffer: new Uint8Array(4 * 1024 * 1024),
        },
      }),
    ).rejects.toMatchObject({
      code: 'image2_edit_mask_too_large',
    })
  })

  it('normalizes b64_json edit responses', async () => {
    mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    const result = await generateImageEditWithImage2(baseEditRequest)

    expect(result.images[0]?.b64Json).toBe(jpegBase64)
    expect(result.request).toMatchObject({
      model: 'gpt-image-2',
      size: '1024x1024',
      quality: 'low',
      n: 1,
    })
    expect(result.request.outputFormat).toBe('png')
    expect(result.request.responseFormat).toBe('b64_json')
    expect(result.requestSummary).toMatchObject({
      mode: 'reference',
      finalEndpoint: 'https://api.openai.com/v1/images/edits',
      multipartFields: ['image', 'prompt', 'model', 'size', 'quality', 'n', 'output_format', 'response_format'],
      referenceImageNames: ['reference.png'],
      referenceImageTotalBytes: pngBytes.byteLength,
      sourceImageMimeType: 'image/png',
      sourceImageWidth: 3840,
      sourceImageHeight: 2160,
    })
  })

  it('rejects a source image whose dimensions cannot be parsed before sending', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    await expect(
      generateImageEditWithImage2({
        ...baseEditRequest,
        images: [
          {
            ...baseEditRequest.images[0]!,
            buffer: new Uint8Array([1, 2, 3]),
          },
        ],
        mask: baseEditMask,
      }),
    ).rejects.toMatchObject({
      code: 'image_dimension_parse_failed',
      endpoint: 'https://api.openai.com/v1/images/edits',
      requestSummary: {
        sourceImageWidth: undefined,
        maskWidth: 3840,
        maskHeight: 2160,
      },
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects a mask whose dimensions cannot be parsed before sending', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    await expect(
      generateImageEditWithImage2({
        ...baseEditRequest,
        mask: {
          ...baseEditMask,
          buffer: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
        },
      }),
    ).rejects.toMatchObject({
      code: 'mask_dimension_parse_failed',
      endpoint: 'https://api.openai.com/v1/images/edits',
      requestSummary: {
        sourceImageWidth: 3840,
        sourceImageHeight: 2160,
        maskWidth: undefined,
      },
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects mismatched source and mask dimensions before sending', async () => {
    const fetchMock = mockFetchResponse({ data: [{ b64_json: jpegBase64 }] })

    await expect(
      generateImageEditWithImage2({
        ...baseEditRequest,
        mask: {
          ...baseEditMask,
          buffer: createPngHeader(1920, 1080),
        },
      }),
    ).rejects.toMatchObject({
      code: 'mask_dimension_mismatch',
      endpoint: 'https://api.openai.com/v1/images/edits',
      requestSummary: {
        sourceImageWidth: 3840,
        sourceImageHeight: 2160,
        maskWidth: 1920,
        maskHeight: 1080,
      },
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('normalizes object-shaped b64_json edit responses', async () => {
    mockFetchResponse({ data: { b64_json: jpegBase64 } })

    const result = await generateImageEditWithImage2(baseEditRequest)

    expect(result.images[0]?.b64Json).toBe(jpegBase64)
  })

  it('normalizes URL edit responses', async () => {
    mockFetchResponse({ data: [{ url: 'https://cdn.example.com/edited.png' }] })

    const result = await generateImageEditWithImage2({
      ...baseEditRequest,
      responseFormat: 'url',
    })

    expect(result.images[0]?.url).toBe('https://cdn.example.com/edited.png')
    expect(result.images[0]?.b64Json).toBeUndefined()
  })

  it('throws a structured upstream error without leaking apiKey', async () => {
    mockFetchResponse(
      {
        error: {
          type: 'invalid_request_error',
          code: 'invalid_image',
          message: 'The image field is invalid.',
        },
      },
      400,
    )

    try {
      await generateImageEditWithImage2(baseEditRequest)
      throw new Error('Expected generateImageEditWithImage2 to fail.')
    } catch (error) {
      expect(error).toBeInstanceOf(Image2AdapterError)
      expect(error).toMatchObject({
        code: 'image2_upstream_error',
        status: 400,
        upstreamType: 'invalid_request_error',
        upstreamCode: 'invalid_image',
        endpoint: 'https://api.openai.com/v1/images/edits',
        requestSummary: {
          mode: 'reference',
          model: 'gpt-image-2',
          size: '1024x1024',
          quality: 'low',
          outputFormat: 'png',
          responseFormat: 'b64_json',
          n: 1,
          imageCount: 1,
          referenceImageNames: ['reference.png'],
          referenceImageTotalBytes: pngBytes.byteLength,
          finalEndpoint: 'https://api.openai.com/v1/images/edits',
          multipartFields: ['image', 'prompt', 'model', 'size', 'quality', 'n', 'output_format', 'response_format'],
          sourceImageFileName: 'reference.png',
          sourceImageMimeType: 'image/png',
          sourceImageBytes: pngBytes.byteLength,
          sourceImageWidth: 3840,
          sourceImageHeight: 2160,
        },
      })
      expect(JSON.stringify(error)).not.toContain(baseEditRequest.provider.apiKey)
    }
  })
})
