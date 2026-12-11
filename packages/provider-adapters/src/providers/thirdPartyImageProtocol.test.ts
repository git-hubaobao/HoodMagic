import { describe, expect, it, vi } from 'vitest'
import { generateGeminiImage, generateGeminiInteractionsImage } from './geminiImageProvider'
import { generateVolcengineArkImage } from './volcengineArkImageProvider'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNGQAAAAASUVORK5CYII='
const request = {
  provider: { baseUrl: 'https://gateway.example/proxy/team/v1', apiKey: 'synthetic-only' },
  model: 'gemini-3-pro-image-preview', prompt: 'A teapot', size: '1536x2048',
  aspectRatio: '3:4', resolutionTier: '2k' as const, transportProtocol: 'third-party-generate-content' as const,
}
describe('explicit third-party image protocols', () => {
  it.each([
    'gemini-3-pro-image-preview(按次)',
    'gemini-3.1-flash-image-preview',
    'gemini-3.1-flash-image-preview(按次)',
    'neutral-candidate-742',
    'namespace/gemini-3-pro-image-preview',
    'MiniMax-H3',
    'speech-2.8-turbo',
    'music-3.0',
  ])('does not strip identity or infer a native image contract for %s', async model => {
    const fetch = vi.fn()
    await expect(generateGeminiImage({ ...request, model }, { fetch })).rejects.toMatchObject({ code: 'gemini_image_protocol_unsupported' })
    expect(fetch).not.toHaveBeenCalled()
  })
  it.each(['', '/v1', '/v1beta', '/api/v3', '/v1/'])('preserves proxy prefixes from root %s and sends one native Bearer request', async suffix => {
    const fetch = vi.fn(async (input, init) => {
      expect(String(input)).toBe('https://gateway.example/proxy/team/v1beta/models/gemini-3-pro-image-preview:generateContent')
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer synthetic-only')
      expect(new Headers(init?.headers).has('x-goog-api-key')).toBe(false)
      expect(init?.redirect).toBe('error')
      const body = JSON.parse(String(init?.body))
      expect(body.generationConfig).toEqual({ responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '3:4', imageSize: '2K' } })
      expect(body.contents[0].parts.slice(1).map((part: any) => part.inlineData.data)).toEqual(['YQ==', 'Yg=='])
      expect(body.size).toBeUndefined()
      return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } }] })
    })
    const result = await generateGeminiImage({ ...request, provider: { ...request.provider, baseUrl: `https://gateway.example/proxy/team${suffix}` }, images: ['a', 'b'].map(value => ({ name: 'private', mimeType: 'image/png', buffer: Buffer.from(value) })) }, { fetch })
    expect(result.images[0]?.b64Json).toBe(png)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it.each([503, 200])('reports safe channel failure at HTTP %s and never falls back', async status => {
    const fetch = vi.fn(async () => Response.json({ error: { code: 'model_not_found', message: 'private account channel synthetic-only' } }, { status }))
    await expect(generateGeminiImage(request, { fetch })).rejects.toMatchObject({ code: 'gemini_image_channel_unavailable', upstreamCode: 'model_not_found', status })
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('rejects undocumented Interactions and pasted operation paths before submission', async () => {
    const fetch = vi.fn()
    await expect(generateGeminiInteractionsImage(request, { fetch })).rejects.toThrow()
    await expect(generateGeminiImage({ ...request, provider: { ...request.provider, baseUrl: 'https://gateway.example/proxy/v1/images/generations' } }, { fetch })).rejects.toThrow()
    expect(fetch).not.toHaveBeenCalled()
  })
  it('routes Seedream generation through the declared compatibility path', async () => {
    const fetch = vi.fn(async (input, init) => {
      expect(String(input)).toBe('https://gateway.example/proxy/team/v1/images/generations')
      expect(JSON.parse(String(init?.body))).toMatchObject({ model: 'doubao-seedream-5-0-260128', size: '2048x2048' })
      expect(init?.redirect).toBe('error')
      return Response.json({ data: [{ b64_json: png }] })
    })
    const result = await generateVolcengineArkImage({ provider: request.provider, model: 'doubao-seedream-5-0-260128', prompt: 'A teapot', size: '2048x2048', transportProtocol: 'third-party-images' }, { fetch })
    expect(result.images).toHaveLength(1)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('rejects undocumented Seedream inline references without paying to probe them', async () => {
    const fetch = vi.fn()
    await expect(generateVolcengineArkImage({ provider: request.provider, model: 'doubao-seedream-5-0-260128', prompt: 'A teapot', size: '2048x2048', transportProtocol: 'third-party-images', referenceImageDataUrls: ['data:image/png;base64,YQ=='] }, { fetch })).rejects.toMatchObject({ code: 'volcengine_ark_image_reference_unsupported' })
    expect(fetch).not.toHaveBeenCalled()
  })
  it('serializes public Seedream references as ordered image URLs with no inline bytes', async () => {
    const fetch = vi.fn(async (_input, init) => {
      expect(JSON.parse(String(init?.body)).image).toEqual(['https://cdn.example.com/a.png', 'https://cdn.example.com/b.png'])
      return Response.json({ data: [{ b64_json: png }] })
    })
    await generateVolcengineArkImage({ provider: request.provider, model: 'doubao-seedream-5-0-260128', prompt: 'A teapot', size: '2048x2048', transportProtocol: 'third-party-images', referenceImageUrls: ['https://cdn.example.com/a.png', 'https://cdn.example.com/b.png'] }, { fetch })
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
