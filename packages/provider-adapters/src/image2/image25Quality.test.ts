import { describe, expect, it, vi } from 'vitest'
import { buildVolcengineArkImageGenerationRequestBody } from '../providers/volcengineArkImageProvider'
import { generateImageEditWithImage2, generateImageWithImage2 } from './client'
import { createImage2EditFormData, createImage2RequestBody } from './request'
import type { Image2GenerateRequest } from './types'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADElEQVR42mNk+M/wHwAF/gL+fM6uewAAAABJRU5ErkJggg=='
const images = [{ name: 'image.png', mimeType: 'image/png', buffer: Uint8Array.from(Buffer.from(png, 'base64')) }]
const base = {
  provider: { baseUrl: 'https://api.openai.com/v1', apiKey: 'synthetic' },
  prompt: 'A drawing',
  size: '1024x1024',
}
const models = [
  'gpt-image-2.5-sunburst',
  'gpt-image-2.5-sunburst-2026-09-08',
  'gpt-image-2.5-flare',
  'gpt-image-2.5-flare-2026-09-08',
]
const qualities = ['xhigh', 'max'] as const

describe('exact official GPT Image 2.5 extended quality', () => {
  it.each(models.flatMap((model) => qualities.map((quality) => ({ model, quality }))))(
    'compiles $model $quality in generation and edits',
    ({ model, quality }) => {
      expect(createImage2RequestBody({ ...base, model, quality }).quality).toBe(quality)
      const edit = createImage2EditFormData({ ...base, model, quality, images })
      expect(edit.formData.get('quality')).toBe(quality)
      expect(edit.requestSummary.quality).toBe(quality)
    },
  )

  it.each(qualities)('sends %s through the final JSON edit boundary', async (quality) => {
    const result = await generateImageEditWithImage2(
      { ...base, model: 'gpt-image-2.5-sunburst', quality, images, encoding: 'json-images' },
      {
        fetch: async (_url, init) => {
          expect(JSON.parse(String(init?.body))).toMatchObject({ quality })
          return new Response(JSON.stringify({ data: [{ b64_json: png }] }), {
            headers: { 'content-type': 'application/json' },
          })
        },
      },
    )
    expect(result.requestSummary?.transport?.quality).toBe(quality)
  })

  it.each(qualities)('sends %s in a reviewed stream without changing final-output semantics', async (quality) => {
    const result = await generateImageWithImage2(
      { ...base, model: 'gpt-image-2.5-flare', quality, stream: true, partialImages: 0 },
      {
        fetch: async (_url, init) => {
          expect(JSON.parse(String(init?.body))).toMatchObject({ quality, stream: true, partial_images: 0 })
          return new Response(
            `event: image_generation.completed\ndata: ${JSON.stringify({ type: 'image_generation.completed', b64_json: png })}\n\n`,
            { headers: { 'content-type': 'text/event-stream' } },
          )
        },
      },
    )
    expect(result.images[0]?.b64Json).toBe(png)
  })

  it.each([
    'gpt-image-2',
    'gpt-image-2-2026-04-21',
    'gpt-image-2.5',
    'gpt-image-2.5-flare-unknown',
    'gemini-3-pro-image',
    'image-01',
  ])('does not infer extended quality for %s', async (model) => {
    for (const quality of qualities) {
      const fetch = vi.fn()
      await expect(generateImageWithImage2({ ...base, model, quality }, { fetch })).rejects.toMatchObject({
        code: 'invalid_image2_quality',
      })
      expect(() => createImage2EditFormData({ ...base, model, quality, images })).toThrowError()
      expect(fetch).not.toHaveBeenCalled()
    }
  })

  it.each(qualities)('does not inherit %s on a relay or another provider', async (quality) => {
    const fetch = vi.fn()
    const relay: Image2GenerateRequest = {
      ...base,
      provider: { ...base.provider, baseUrl: 'https://relay.example.test/v1' },
      model: 'gpt-image-2.5-sunburst',
      quality,
    }
    await expect(generateImageWithImage2(relay, { fetch })).rejects.toMatchObject({ code: 'invalid_image2_quality' })
    expect(fetch).not.toHaveBeenCalled()
    expect(() =>
      buildVolcengineArkImageGenerationRequestBody({ ...base, model: 'doubao-seedream-5-0-pro-260628', quality }),
    ).toThrowError()
  })
})
