import { describe, expect, it, vi } from 'vitest'
import { generateImageEditWithImage2, generateImageWithImage2 } from './client'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNGQAAAAASUVORK5CYII='
describe('configured image-2.5 model identity uses the existing Images contract', () => {
  it.each(['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst'])(
    'keeps %s exact across generate and reference edit',
    async (model) => {
      const fetch = vi.fn(async (input, init) => {
        const encoded = new Request(input, init)
        if (new URL(String(input)).pathname.endsWith('/edits')) {
          const body = await encoded.formData()
          expect(body.get('model')).toBe(model)
          expect(body.get('size')).toBe('1536x2048')
          expect(body.get('quality')).toBe('high')
        } else {
          expect(await encoded.json()).toMatchObject({ model, size: '1536x2048', quality: 'high', n: 1 })
        }
        return Response.json({ data: [{ b64_json: png }] })
      })
      const base = {
        provider: { baseUrl: 'https://fixture.example/v1', apiKey: 'fixture-key' },
        model,
        prompt: 'A teapot.',
        size: '1536x2048',
        quality: 'high' as const,
        n: 1,
      }
      const generated = await generateImageWithImage2(base, { fetch })
      const edited = await generateImageEditWithImage2(
        { ...base, images: [{ name: 'reference.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') }] },
        { fetch },
      )
      expect(generated.request.model).toBe(model)
      expect(edited.request.model).toBe(model)
      expect(fetch).toHaveBeenCalledTimes(2)
    },
  )
})
