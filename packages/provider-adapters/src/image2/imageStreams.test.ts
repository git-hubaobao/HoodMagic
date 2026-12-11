import { describe, expect, it, vi } from 'vitest'
import {
  buildVolcengineArkImageGenerationRequestBody,
  generateVolcengineArkImage,
} from '../providers/volcengineArkImageProvider'
import { BoundedImageSseDecoder } from './boundedSse'
import { generateImageEditWithImage2, generateImageWithImage2 } from './client'
import type { Image2GenerateRequest, Image2RequestOptions } from './types'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADElEQVR42mNk+M/wHwAF/gL+fM6uewAAAABJRU5ErkJggg=='
const request: Image2GenerateRequest = {
  provider: { baseUrl: 'https://api.openai.com/v1', apiKey: 'test-secret' },
  model: 'gpt-image-2',
  prompt: 'Image',
  size: '1024x1024',
  stream: true,
  partialImages: 2,
}
const partial = { type: 'image_generation.partial_image', partial_image_index: 0, b64_json: png }
const final = {
  type: 'image_generation.completed',
  b64_json: png,
  usage: { input_tokens: 1, output_tokens: 2, total_tokens: 3 },
}
const event = (value: Record<string, unknown>, name = String(value.type)) =>
  `event: ${name}\ndata: ${JSON.stringify(value)}\n\n`
const response = (body: string, headers: Record<string, string> = {}) =>
  new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8', ...headers } })
const encoder = new TextEncoder()
const { partialImages: _partialImages, ...arkBase } = request
const ark = {
  ...arkBase,
  provider: { baseUrl: 'https://ark.cn-beijing.volces.com', apiKey: 'ark-secret' },
  model: 'doubao-seedream-4-0-250828',
  n: 3,
}
const arkEvent = (type: string, extra: Record<string, unknown> = {}) => ({
  type: `image_generation.${type}`,
  model: ark.model,
  ...extra,
})

describe('official image streaming', () => {
  it('awaits a preview before reading completion and records usage only after terminal stream validation', async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>
    let previewSeen!: () => void
    const preview = new Promise<void>((resolve) => {
      previewSeen = resolve
    })
    let allowPreview!: () => void
    const previewGate = new Promise<void>((resolve) => {
      allowPreview = resolve
    })
    const onUsage = vi.fn(async () => undefined)
    const onPreview = vi.fn(async () => {
      previewSeen()
      await previewGate
    })
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.redirect).toBe('error')
      expect(JSON.parse(String(init?.body))).toMatchObject({ stream: true, partial_images: 2 })
      return new Response(
        new ReadableStream<Uint8Array>({
          start(value) {
            controller = value
            value.enqueue(encoder.encode(event(partial)))
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      )
    })
    let settled = false
    const result = generateImageWithImage2(request, { fetch, onPreview, onUsage }).finally(() => {
      settled = true
    })
    await preview
    expect(settled).toBe(false)
    expect(onUsage).not.toHaveBeenCalled()
    controller.enqueue(encoder.encode(event(final)))
    controller.close()
    await Promise.resolve()
    expect(settled).toBe(false)
    allowPreview()
    expect((await result).images).toEqual([expect.objectContaining({ b64Json: png, outputIndex: 0 })])
    expect(onPreview).toHaveBeenCalledWith({ b64Json: png, outputIndex: 0, partialIndex: 0, kind: 'partial' })
    expect(onUsage).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each(['json-images', undefined] as const)(
    'streams image edits through %s and inspects real final HTTP fields',
    async (encoding) => {
      const summaries: unknown[] = []
      const fetch: NonNullable<Image2RequestOptions['fetch']> = async (url, init) => {
        const encoded = new Request(url, init)
        const body = encoding ? await encoded.json() : Object.fromEntries((await encoded.formData()).entries())
        expect(body).toMatchObject(
          encoding ? { stream: true, partial_images: 2 } : { stream: 'true', partial_images: '2' },
        )
        return response(
          event({ ...partial, type: 'image_edit.partial_image' }) + event({ ...final, type: 'image_edit.completed' }),
        )
      }
      const result = await generateImageEditWithImage2(
        {
          ...request,
          ...(encoding ? { encoding } : {}),
          images: [{ name: 'image.png', mimeType: 'image/png', buffer: Uint8Array.from(Buffer.from(png, 'base64')) }],
        },
        { fetch, onRequestSummary: (summary) => summaries.push(structuredClone(summary)) },
      )
      expect(result.images).toHaveLength(1)
      expect(summaries.at(-1)).toMatchObject({
        transport: { stream: true, partialImages: 2, imageCount: 1, encoding: encoding ? 'json' : 'multipart' },
      })
    },
  )

  it.each([
    ['truncated after preview', event(partial)],
    ['missing event terminator', event(final).trimEnd()],
    ['duplicate partial index', event(partial) + event(partial) + event(final)],
    ['late event', event(final) + event(partial)],
    ['duplicate completion', event(final) + event(final)],
    ['unexpected event', event({ type: 'image_generation.progress' })],
    ['mismatched event type', event(partial, 'image_edit.partial_image')],
    ['provider secret', event({ type: 'error', error: { message: 'test-secret Authorization: bearer-private' } })],
    ['invalid final payload', event({ ...final, b64_json: 'not an image' })],
  ])('never promotes partial images or usage to success: %s', async (_name, body) => {
    const onUsage = vi.fn()
    const fetch = vi.fn(async () => response(body))
    const error = await generateImageWithImage2(request, { fetch, onUsage }).catch((error) => error)
    expect(error).toBeInstanceOf(Error)
    expect(error.message).not.toContain('test-secret')
    expect(onUsage).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([
    { model: 'gpt-image-2-unknown' },
    { model: 'gpt-image-1.5' },
    { n: 2 },
    { partialImages: 4 },
    { stream: false, partialImages: 1 },
    { responseFormat: 'b64_json' as const },
    { provider: { ...request.provider, baseUrl: 'https://relay.example.test' } },
  ])('rejects an unreviewed stream combination before fetch: %j', async (override) => {
    const fetch = vi.fn()
    await expect(generateImageWithImage2({ ...request, ...override }, { fetch })).rejects.toBeInstanceOf(Error)
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([{ maxResponseBytes: 20 }, { maxStreamEventBytes: 20 }, { maxStreamEvents: 1 }])(
    'enforces explicit byte and event bounds: %j',
    async (options) => {
      await expect(
        generateImageWithImage2(request, { ...options, fetch: async () => response(event(partial) + event(final)) }),
      ).rejects.toMatchObject({ code: 'image2_protocol_error' })
    },
  )

  it('rejects bad MIME, paid redirects and malformed UTF-8 without credential replay', async () => {
    for (const value of [
      response(event(final), { 'content-type': 'application/json' }),
      new Response(null, { status: 307, headers: { location: 'https://other.example.test' } }),
      new Response(new Uint8Array([0xff]), { headers: { 'content-type': 'text/event-stream' } }),
    ]) {
      const fetch = vi.fn(async () => value)
      await expect(generateImageWithImage2(request, { fetch })).rejects.toMatchObject({ code: 'image2_protocol_error' })
      expect(fetch).toHaveBeenCalledTimes(1)
    }
  })

  it('does not dispatch an already canceled request', async () => {
    const controller = new AbortController()
    controller.abort()
    const fetch = vi.fn()
    await expect(generateImageWithImage2(request, { fetch, signal: controller.signal })).rejects.toMatchObject({
      code: 'image2_request_aborted',
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('honors cancellation from a preview callback without processing queued events', async () => {
    const controller = new AbortController()
    const onPreview = vi.fn(async () => {
      controller.abort()
    })
    await expect(
      generateImageWithImage2(request, {
        fetch: async () => response(event(partial) + event(final)),
        signal: controller.signal,
        onPreview,
      }),
    ).rejects.toMatchObject({ code: 'image2_request_aborted' })
    expect(onPreview).toHaveBeenCalledTimes(1)
  })

  it('cancels a stalled reader and times out a non-cooperative fetch without retrying', async () => {
    const controller = new AbortController()
    let reading!: () => void
    const started = new Promise<void>((resolve) => {
      reading = resolve
    })
    const cancel = vi.fn()
    const fetch = vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start() {
              reading()
            },
            cancel,
          }),
          { headers: { 'content-type': 'text/event-stream' } },
        ),
    )
    const pending = generateImageWithImage2(request, { fetch, signal: controller.signal })
    await started
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'image2_request_aborted', retryHint: 'manual_retry' })
    expect(fetch).toHaveBeenCalledTimes(1)
    const neverFetch = vi.fn(() => new Promise<Response>(() => undefined))
    await expect(generateImageWithImage2(request, { fetch: neverFetch, timeoutMs: 10 })).rejects.toMatchObject({
      code: 'image2_request_timeout',
    })
    expect(neverFetch).toHaveBeenCalledTimes(1)
  })

  it('times out an awaited preview callback and never reports success', async () => {
    await expect(
      generateImageWithImage2(request, {
        fetch: async () => response(event(partial) + event(final)),
        timeoutMs: 10,
        onPreview: () => new Promise<void>(() => undefined),
      }),
    ).rejects.toMatchObject({ code: 'image2_request_timeout' })
  })

  it('does not emit late previews after a timed-out callback eventually resolves', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const onPreview = vi.fn(async () => {
      await gate
    })
    const wire = event(partial) + event({ ...partial, partial_image_index: 1 }) + event(final)
    await expect(
      generateImageWithImage2(request, { fetch: async () => response(wire), timeoutMs: 10, onPreview }),
    ).rejects.toMatchObject({ code: 'image2_request_timeout' })
    release()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(onPreview).toHaveBeenCalledTimes(1)
  })

  it('handles large image events split into bounded chunks without per-character buffers', async () => {
    const value = { type: 'large', data: 'a'.repeat(1024 * 1024) }
    const seen: unknown[] = []
    const decoder = new BoundedImageSseDecoder(
      async (item) => {
        seen.push(item.data)
      },
      2 * 1024 * 1024,
    )
    const wire = encoder.encode(event(value))
    for (let offset = 0; offset < wire.length; offset += 16384)
      await decoder.write(wire.subarray(offset, offset + 16384))
    decoder.finish()
    expect(seen).toEqual([value])
  })

  it('checks the final serialized stream fields before any network dispatch', async () => {
    const fetch = vi.fn()
    await expect(
      generateImageWithImage2(request, {
        fetch,
        onRequestSummary: (summary) => {
          if (!summary.transport) summary.partialImages = 1
        },
      }),
    ).rejects.toMatchObject({ code: 'image_request_contract_mismatch' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('decodes arbitrary UTF-8 and CRLF boundaries, comments, and multiline data', async () => {
    const seen: unknown[] = []
    const decoder = new BoundedImageSseDecoder(async (value) => {
      seen.push(value)
    })
    const wire = encoder.encode(
      ': comment\r\nevent: hello\r\ndata: {"type":"hello",\r\ndata: "message":"图片😀"}\r\n\r\n',
    )
    for (const byte of wire) await decoder.write(new Uint8Array([byte]))
    decoder.finish()
    expect(seen).toEqual([{ event: 'hello', data: { type: 'hello', message: '图片😀' } }])
  })

  it('preserves Seedream indexes across failed outputs and emits only final usage once', async () => {
    const onPreview = vi.fn<NonNullable<Image2RequestOptions['onPreview']>>(async () => undefined)
    const onUsage = vi.fn(async () => undefined)
    const body = [
      arkEvent('partial_succeeded', { image_index: 2, b64_json: png, size: '1024x1024' }),
      arkEvent('partial_failed', { image_index: 1, error: { code: 'filtered', message: 'secret' } }),
      arkEvent('partial_succeeded', { image_index: 0, b64_json: png, size: '1024x1024' }),
      arkEvent('completed', { usage: { generated_images: 2, output_tokens: 8192, total_tokens: 8192 } }),
    ]
      .map((value) => event(value))
      .join('')
    const result = await generateVolcengineArkImage(ark, {
      fetch: async (_url, init) => {
        expect(JSON.parse(String(init?.body))).toMatchObject({
          stream: true,
          response_format: 'b64_json',
          sequential_image_generation_options: { max_images: 3 },
        })
        return response(body)
      },
      onPreview,
      onUsage,
    })
    expect(result.images.map((image) => image.outputIndex)).toEqual([0, 2])
    expect(onPreview.mock.calls.map(([value]) => value)).toEqual([
      { b64Json: png, outputIndex: 2, kind: 'completed_output' },
      { b64Json: png, outputIndex: 0, kind: 'completed_output' },
    ])
    expect(onUsage).toHaveBeenCalledTimes(1)
  })

  it.each([['doubao-seedream-5-0-pro-260628'], ['doubao-seedream-5-0-flash-260915'], ['doubao-seedream-5-0-260128']])(
    'does not inherit streaming for unsupported Seedream model %s',
    (model) => {
      expect(() => buildVolcengineArkImageGenerationRequestBody({ ...ark, model, n: 1 })).toThrowError()
    },
  )

  it.each([
    ['truncated', [arkEvent('partial_succeeded', { image_index: 0, b64_json: png })]],
    [
      'duplicate',
      [
        arkEvent('partial_succeeded', { image_index: 0, b64_json: png }),
        arkEvent('partial_succeeded', { image_index: 0, b64_json: png }),
      ],
    ],
    [
      'gap',
      [
        arkEvent('partial_succeeded', { image_index: 2, b64_json: png }),
        arkEvent('completed', { usage: { generated_images: 1 } }),
      ],
    ],
    [
      'wrong count',
      [
        arkEvent('partial_succeeded', { image_index: 0, b64_json: png }),
        arkEvent('completed', { usage: { generated_images: 2 } }),
      ],
    ],
    [
      'unexpected URL',
      [arkEvent('partial_succeeded', { image_index: 0, url: 'https://untrusted.example.test/x.png' })],
    ],
    [
      'late',
      [
        arkEvent('partial_succeeded', { image_index: 0, b64_json: png }),
        arkEvent('completed', { usage: { generated_images: 1 } }),
        arkEvent('partial_failed', { image_index: 1, error: {} }),
      ],
    ],
  ])('rejects malformed Seedream stream: %s', async (_name, values) => {
    const onUsage = vi.fn()
    await expect(
      generateVolcengineArkImage(ark, {
        onUsage,
        fetch: async () => response(values.map((value) => event(value)).join('')),
      }),
    ).rejects.toBeInstanceOf(Error)
    expect(onUsage).not.toHaveBeenCalled()
  })
})
