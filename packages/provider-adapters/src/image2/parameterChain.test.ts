import { describe, expect, it, vi } from 'vitest'
import { generateImageEditWithImage2, generateImageWithImage2 } from './client'
import { Image2AdapterError, type Image2GenerateRequest, type Image2RequestSummary } from './types'

const request: Image2GenerateRequest = {
  provider: { baseUrl: 'https://gateway.example.test', apiKey: 'test-secret' },
  model: 'gpt-image-2',
  prompt: 'private-prompt',
  size: '1536x2048',
}
const sizes = [
  '1024x1024',
  '1536x1024',
  '1024x1536',
  '2016x864',
  '2048x1152',
  '2016x1344',
  '2048x1536',
  '1920x1920',
  '1536x2048',
  '1344x2016',
  '1152x2048',
  '3808x1632',
  '3840x2160',
  '3216x2144',
  '2880x2160',
  '2160x2160',
  '2160x2880',
  '2144x3216',
  '2160x3840',
]
const response = (
  status = 200,
  data: unknown = [{ url: 'https://cdn.example.test/image.png' }],
  requestId = 'req_123-abc',
) =>
  new Response(JSON.stringify({ data }), {
    status,
    headers: { 'Content-Type': 'application/json', 'x-request-id': requestId },
  })
const image = { name: 'private-reference.png', mimeType: 'image/png', buffer: new Uint8Array([1, 2, 3]) }

describe('image2 final parameter evidence', () => {
  it('counts malformed response slots and retains original positions without letting extra images fill them', async () => {
    const fetch = vi.fn(async () =>
      response(200, [null, { url: 'https://cdn.example.test/two.png' }, { url: 'https://cdn.example.test/extra.png' }]),
    )
    const result = await generateImageWithImage2({ ...request, n: 2 }, { fetch })
    expect(result.requestSummary?.returnedImageCount).toBe(3)
    expect(result.images.map((image) => image.outputIndex)).toEqual([1, 2])
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('retains the constructed request evidence on timeout without resubmission', async () => {
    const fetch = vi.fn(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
        }),
    )
    await expect(generateImageWithImage2(request, { fetch, timeoutMs: 5 })).rejects.toMatchObject({
      code: 'image2_request_timeout',
      requestSummary: { size: '1536x2048', mode: 'generation' },
      retryHint: 'manual_retry',
    })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each(sizes)('records the actual JSON and reference multipart size %s before submitting once', async (size) => {
    for (const mode of ['generation', 'reference'] as const) {
      let submitted: Image2RequestSummary | undefined
      const fetch = vi.fn(async (_input, init) => {
        const actual =
          mode === 'generation' ? JSON.parse(String(init?.body)).size : (init?.body as FormData).get('size')
        expect(actual).toBe(size)
        expect(submitted).toMatchObject({ mode, size })
        return response()
      })
      const options = {
        fetch,
        onRequestSummary: (summary: Image2RequestSummary) => {
          submitted = { ...summary }
        },
      }
      const result =
        mode === 'generation'
          ? await generateImageWithImage2({ ...request, size }, options)
          : await generateImageEditWithImage2({ ...request, size, images: [image] }, options)
      expect(result.requestSummary).toMatchObject({
        size,
        httpStatus: 200,
        responseRequestId: 'req_123-abc',
        returnedImageCount: 1,
      })
      expect(fetch).toHaveBeenCalledTimes(1)
    }
  })

  it.each(['auto', 'low', 'medium', 'high'] as const)('sends quality %s in both transports', async (quality) => {
    for (const mode of ['generation', 'reference'] as const) {
      const fetch = vi.fn(async (_input, init) => {
        expect(
          mode === 'generation' ? JSON.parse(String(init?.body)).quality : (init?.body as FormData).get('quality'),
        ).toBe(quality)
        return response()
      })
      const result =
        mode === 'generation'
          ? await generateImageWithImage2({ ...request, quality }, { fetch })
          : await generateImageEditWithImage2({ ...request, quality, images: [image] }, { fetch })
      expect(result.requestSummary?.quality).toBe(quality)
    }
  })

  it.each(['png', 'jpeg', 'webp'] as const)(
    'sends output_format %s with n=1/2/3/4/10 in both transports',
    async (outputFormat) => {
      for (const n of [1, 2, 3, 4, 10])
        for (const mode of ['generation', 'reference'] as const) {
          const fetch = vi.fn(async (_input, init) => {
            const body =
              mode === 'generation'
                ? JSON.parse(String(init?.body))
                : Object.fromEntries((init?.body as FormData).entries())
            expect(body.output_format).toBe(outputFormat)
            expect(Number(body.n)).toBe(n)
            return response()
          })
          const result =
            mode === 'generation'
              ? await generateImageWithImage2({ ...request, outputFormat, n }, { fetch })
              : await generateImageEditWithImage2({ ...request, outputFormat, n, images: [image, image] }, { fetch })
          expect(result.requestSummary).toMatchObject({ outputFormat, n })
          if (mode === 'reference') expect(result.requestSummary).toMatchObject({ imageCount: 2, hasMask: false })
        }
    },
  )

  it('lets Main reject a frozen/serialized contract discrepancy before any network use', async () => {
    const fetch = vi.fn()
    await expect(
      generateImageWithImage2(request, {
        fetch,
        onRequestSummary: (summary) => {
          if (summary.size !== '2048x1536')
            throw new Image2AdapterError({ code: 'image_request_contract_mismatch', message: 'Frozen size differs.' })
        },
      }),
    ).rejects.toMatchObject({ code: 'image_request_contract_mismatch' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['quality', 'ultra'],
    ['outputFormat', 'gif'],
    ['responseFormat', 'raw'],
    ['n', 0],
    ['n', 11],
  ])('rejects invalid %s=%s before network use', async (field, value) => {
    const fetch = vi.fn()
    const invalid = { ...request, [field as string]: value } as Image2GenerateRequest
    await expect(generateImageWithImage2(invalid, { fetch })).rejects.toBeInstanceOf(Image2AdapterError)
    await expect(generateImageEditWithImage2({ ...invalid, images: [image] }, { fetch })).rejects.toBeInstanceOf(
      Image2AdapterError,
    )
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([400, 503, 200])('retains request evidence on HTTP or empty image response at status %s', async (status) => {
    await expect(generateImageWithImage2(request, { fetch: async () => response(status, []) })).rejects.toMatchObject({
      requestSummary: { size: '1536x2048', httpStatus: status, responseRequestId: 'req_123-abc' },
    })
  })

  it('omits a response request-id outside the safe alphabet', async () => {
    const result = await generateImageWithImage2(request, {
      fetch: async () =>
        response(200, [{ url: 'https://cdn.example.test/image.png' }], 'https://secret.example/request'),
    })
    expect(result.requestSummary).not.toHaveProperty('responseRequestId')
  })
})

it('supports the documented 16 reference boundary in one multipart submit and rejects 17 before HTTP', async () => {
  const fetch = vi.fn(async (_input, init) => {
    expect((init?.body as FormData).getAll('image[]')).toHaveLength(16)
    return response()
  })
  await generateImageEditWithImage2({ ...request, images: Array.from({ length: 16 }, () => image) }, { fetch })
  expect(fetch).toHaveBeenCalledTimes(1)
  await expect(
    generateImageEditWithImage2({ ...request, images: Array.from({ length: 17 }, () => image) }, { fetch }),
  ).rejects.toMatchObject({ code: 'too_many_image2_edit_images' })
  expect(fetch).toHaveBeenCalledTimes(1)
})
