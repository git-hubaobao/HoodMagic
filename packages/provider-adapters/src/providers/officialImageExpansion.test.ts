import { describe, expect, it, vi } from 'vitest'
import { buildBailianImageGenerationRequestBody, generateBailianImage, BAILIAN_IMAGE_MODELS, getBailianImageGenerationUrl } from './bailianImageProvider'
import { buildMiniMaxImageGenerationRequestBody } from './minimaxImageProvider'
import { buildVolcengineArkImageGenerationRequestBody } from './volcengineArkImageProvider'
import { buildGeminiInteractionsImageRequestBody } from './geminiImageProvider'
import { createImage2RequestBody, createImage2EditFormData } from '../image2/request'

const provider = { baseUrl: 'https://dashscope.aliyuncs.com', apiKey: 'fixture-key' }
const base = { provider, prompt: 'A mountain', size: '1024x1024' }
const image = { name: 'reference.png', mimeType: 'image/png', buffer: new Uint8Array([1,2,3]) }

describe('official image expansion', () => {
  it.each(BAILIAN_IMAGE_MODELS)('compiles exact Bailian model %s with ordered inline references', model => {
    const body = buildBailianImageGenerationRequestBody({ ...base, model, images: [image], n: 1 })
    expect(body).toMatchObject({ model, input: { messages: [{ role: 'user', content: [{ image: 'data:image/png;base64,AQID' }, { text: 'A mountain' }] }] }, parameters: { size: '1024*1024', n: 1 } })
  })
  it('honors regional workspace identity without redirect or cross-host credentials', async () => {
    const fetch = vi.fn(async (_url, init) => {
      expect(init.redirect).toBe('error')
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer fixture-key')
      return new Response(JSON.stringify({ output: { choices: [{ message: { content: [{ image: 'https://images.example/result.png' }] } }] } }), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    const result = await generateBailianImage({ ...base, model: 'qwen-image-3.0-pro' }, { fetch })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(String(fetch.mock.calls[0]![0])).toBe('https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation')
    expect(result.images[0]?.url).toBe('https://images.example/result.png')
    expect(getBailianImageGenerationUrl('https://workspace.eu-central-1.maas.aliyuncs.com')).toContain('workspace.eu-central-1')
    expect(() => getBailianImageGenerationUrl('https://workspace.cn-hongkong.maas.aliyuncs.com/api/v1')).toThrow()
    expect(() => getBailianImageGenerationUrl('https://evil.example')).toThrow()
    expect(() => getBailianImageGenerationUrl('https://dashscope.aliyuncs.com/api/v1/tasks')).toThrow()
  })
  it('rejects operation-specific dimensions and limits before network', () => {
    expect(() => buildBailianImageGenerationRequestBody({ ...base, model: 'wan2.7-image-pro', images: [image], size: '4096x4096' })).toThrow()
    expect(() => buildBailianImageGenerationRequestBody({ ...base, model: 'qwen-image-3.0-pro', images: [image,image,image,image] })).toThrow()
    expect(() => buildBailianImageGenerationRequestBody({ ...base, model: 'wan2.7-image', negativePrompt: 'bad' })).toThrow()
    expect(() => buildBailianImageGenerationRequestBody({ ...base, model: 'qwen-image-2.1-turbo', n: 7 })).toThrow()
    expect(buildBailianImageGenerationRequestBody({ ...base, model: 'wan2.7-image-pro', size: '4096x4096' }).parameters.size).toBe('4096*4096')
  })
  it('compiles MiniMax Live ratio and portrait reference, never ignored width fields', () => {
    expect(buildMiniMaxImageGenerationRequestBody({ ...base, model: 'image-01-live', images: [image], style: { type: '水彩', weight: 0.6 } })).toMatchObject({ aspect_ratio: '1:1', subject_reference: [{ type: 'character', image_file: 'data:image/png;base64,AQID' }], style: { style_type: '水彩', style_weight: 0.6 } })
    expect(buildMiniMaxImageGenerationRequestBody({ ...base, model: 'image-01-live' })).not.toHaveProperty('width')
    expect(() => buildMiniMaxImageGenerationRequestBody({ ...base, model: 'image-01-live', size: '2048x2048' })).toThrow()
    expect(() => buildMiniMaxImageGenerationRequestBody({ ...base, model: 'image-01', style: { type: '水彩' } })).toThrow()
  })
  it.each(['doubao-seedream-5-0-flash-260915','doubao-seedream-4-5-251128','doubao-seedream-4-0-250828'])('compiles exact Seedream %s', model => {
    expect(buildVolcengineArkImageGenerationRequestBody({ ...base, model, size: '2048x2048', referenceImageDataUrls: ['data:image/png;base64,AQID'], outputFormat: 'jpeg' })).toMatchObject({ model, image: ['data:image/png;base64,AQID'] })
  })
  it('compiles Seedream group counts without n and blocks pro groups', () => {
    expect(buildVolcengineArkImageGenerationRequestBody({ ...base, model: 'doubao-seedream-4-5-251128', size: '2048x2048', n: 3 })).toMatchObject({ sequential_image_generation: 'auto', sequential_image_generation_options: { max_images: 3 } })
    expect(() => buildVolcengineArkImageGenerationRequestBody({ ...base, model: 'doubao-seedream-5-0-flash-260915', n: 2 })).toThrow()
  })
  it.each(['gemini-3-pro-image','gemini-3.1-flash-lite-image'])('supports stable Gemini %s', model => {
    expect(buildGeminiInteractionsImageRequestBody({ ...base, model, resolutionTier: '1k', aspectRatio: '1:1' })).toMatchObject({ model, response_format: { type: 'image', mime_type: 'image/png', image_size: '1K' }, store: false })
  })
  it('serializes OpenAI snapshot advanced generation/edit fields with validation', () => {
    const request = { ...base, model: 'gpt-image-2-2026-04-21', background: 'transparent' as const, moderation: 'auto' as const, outputFormat: 'webp' as const, outputCompression: 75 }
    expect(createImage2RequestBody(request)).toMatchObject({ background: 'transparent', output_compression: 75, moderation: 'auto' })
    const { formData } = createImage2EditFormData({ ...request, images: [image], inputFidelity: 'high' })
    expect(formData.get('input_fidelity')).toBe('high')
    expect(formData.get('output_compression')).toBe('75')
    expect(() => createImage2RequestBody({ ...request, outputFormat: 'jpeg' })).toThrow()
    expect(() => createImage2RequestBody({ ...request, inputFidelity: 'high' })).toThrow()
  })
})

it('keeps Wan group maximum and Qwen agent prompt extension operation-specific', () => {
  expect(buildBailianImageGenerationRequestBody({ ...base, model: 'wan2.7-image', sequential: true, n: 12 }).parameters).toMatchObject({ enable_sequential: true, n: 12 })
  expect(() => buildBailianImageGenerationRequestBody({ ...base, model: 'wan2.7-image', n: 5 })).toThrow()
  expect(() => buildBailianImageGenerationRequestBody({ ...base, model: 'wan2.7-image', promptExtend: true })).toThrow()
  expect(() => buildBailianImageGenerationRequestBody({ ...base, model: 'wan2.7-image', images: [image], thinking: true })).toThrow()
  expect(() => buildBailianImageGenerationRequestBody({ ...base, model: 'qwen-image-3.0', images: [image], promptExtendMode: 'agent' })).toThrow()
  expect(buildBailianImageGenerationRequestBody({ ...base, model: 'qwen-image-3.0', promptExtendMode: 'agent' }).parameters).toHaveProperty('prompt_extend_mode', 'agent')
})

it('serializes native Wan color palettes and refuses incomplete or incompatible palettes', () => {
  const colorPalette = [{ hex: '#112233', ratio: 33.33 }, { hex: '#445566', ratio: 33.33 }, { hex: '#778899', ratio: 33.34 }]
  expect(buildBailianImageGenerationRequestBody({ ...base, model: 'wan2.7-image', colorPalette }).parameters.color_palette).toEqual(colorPalette.map(color => ({ hex: color.hex, ratio: color.ratio.toFixed(2) + '%' })))
  expect(() => buildBailianImageGenerationRequestBody({ ...base, model: 'wan2.7-image', colorPalette, sequential: true })).toThrow()
  expect(() => buildBailianImageGenerationRequestBody({ ...base, model: 'qwen-image-3.0', colorPalette })).toThrow()
  expect(() => buildBailianImageGenerationRequestBody({ ...base, model: 'wan2.7-image', colorPalette: [{ hex: '#fff000', ratio: 25 }] })).toThrow()
})
