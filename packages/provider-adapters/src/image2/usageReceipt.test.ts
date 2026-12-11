import { describe, expect, it, vi } from 'vitest'
import { generateImageEditWithImage2, generateImageWithImage2 } from './client'
import { captureImageUsage } from './usageReceipt'
import { generateGeminiImage } from '../providers/geminiImageProvider'
import { generateVolcengineArkImage } from '../providers/volcengineArkImageProvider'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNGQAAAAASUVORK5CYII='
const provider = { baseUrl: 'https://api.example.test', apiKey: 'placeholder-image-provider-key' }

describe('image request usage before materialization', () => {
  it('awaits one scrubbed receipt for multiple outputs and never sends another request', async () => {
    const fetch = vi.fn(async () => Response.json({ data: [{ b64_json: png }, { b64_json: png }], usage: { input_tokens: 0, output_tokens: 20, total_tokens: 20, apiKey: 'must-not-persist', cost: 999 } }))
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const onUsage = vi.fn(async () => gate)
    let finished = false
    const result = generateImageWithImage2({ provider, model: 'gpt-image-2', prompt: 'fixture', size: '1024x1024', n: 2 }, { fetch, onUsage }).then(value => { finished = true; return value })
    await vi.waitFor(() => expect(onUsage).toHaveBeenCalledOnce())
    expect(finished).toBe(false)
    expect(onUsage.mock.calls[0]).toEqual([{ contract: 'openai-images', payload: { usage: { input_tokens: 0, output_tokens: 20, total_tokens: 20 } } }])
    release()
    expect((await result).images).toHaveLength(2)
    expect(fetch).toHaveBeenCalledOnce()
  })
  it('captures usage even when OpenAI output validation fails', async () => {
    const onUsage = vi.fn(async () => {})
    await expect(generateImageWithImage2({ provider, model: 'gpt-image-2', prompt: 'fixture', size: '1024x1024' }, { fetch: async () => Response.json({ data: [], usage: { total_tokens: 0 } }), onUsage })).rejects.toThrow()
    expect(onUsage).toHaveBeenCalledExactlyOnceWith({ contract: 'openai-images', payload: { usage: { total_tokens: 0 } } })
  })
  it('captures the editing request once, without copying image bytes into the receipt', async () => {
    const onUsage = vi.fn(async () => {})
    await generateImageEditWithImage2({ provider, model: 'gpt-image-2', prompt: 'fixture', size: '1024x1024', images: [{ name: 'fixture.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') }] }, { fetch: async () => Response.json({ data: [{ b64_json: png }], usage: { total_tokens: 12 } }), onUsage })
    expect(onUsage).toHaveBeenCalledExactlyOnceWith({ contract: 'openai-images', payload: { usage: { total_tokens: 12 } } })
  })
  it('preserves Ark output_tokens and generated_images with their declared units', async () => {
    const onUsage = vi.fn(async () => {})
    await generateVolcengineArkImage({ provider, model: 'doubao-seedream-5-0-260128', prompt: 'fixture', size: '2048x2048' }, { fetch: async () => Response.json({ data: [{ b64_json: png }], usage: { generated_images: 1, output_tokens: 16384 } }), onUsage })
    expect(onUsage).toHaveBeenCalledExactlyOnceWith({ contract: 'ark-images', payload: { usage: { generated_images: 1, output_tokens: 16384 } } })
  })
  it('captures Gemini usageMetadata before invalid image outputs are rejected', async () => {
    const onUsage = vi.fn(async () => {})
    await expect(generateGeminiImage({ provider, model: 'gemini-3-pro-image-preview', prompt: 'fixture', size: '1536x2048', aspectRatio: '3:4', resolutionTier: '2k', n: 1 }, { fetch: async () => Response.json({ candidates: [], usageMetadata: { totalTokenCount: 20, promptTokenCount: 0 } }), onUsage })).rejects.toThrow()
    expect(onUsage).toHaveBeenCalledExactlyOnceWith({ contract: 'gemini-generate-content', payload: { usageMetadata: { promptTokenCount: 0, totalTokenCount: 20 } } })
  })
  it('uses the Interactions usage schema without inventing missing components', async () => {
    const onUsage = vi.fn(async () => {})
    await captureImageUsage('gemini-interactions', { usage: { total_tokens: 0 }, credentials: provider }, { onUsage })
    expect(onUsage).toHaveBeenCalledExactlyOnceWith({ contract: 'gemini-interactions', payload: { usage: { total_tokens: 0 } } })
    await captureImageUsage('openai-images', { usage: { total_tokens: -1 } }, { onUsage })
    expect(onUsage).toHaveBeenCalledOnce()
  })
})
