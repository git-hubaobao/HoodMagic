import { describe, expect, it } from 'vitest'
import { generateVolcengineArkImage } from './volcengineArkImageProvider'

describe('Seedream exact-model wire contracts', () => {
  it.each([
    ['doubao-seedream-5-0-pro-260628', '1024x1024'],
    ['doubao-seedream-5-0-pro-260628', '1728x2304'],
    ['doubao-seedream-5-0-pro-260628', '2560x1440'],
    ['doubao-seedream-5-0-260128', '2048x2048'],
    ['doubao-seedream-5-0-lite-260128', '3456x4608'],
    ['doubao-seedream-5-0-lite-260128', '5120x2880'],
  ])('sends exact %s size %s with original reference bytes', async (model, size) => {
    const reference = 'data:image/png;base64,aGVsbG8='
    let calls = 0
    const result = await generateVolcengineArkImage({ provider: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', apiKey: 'fixture' }, model: model!, size: size!, prompt: 'Edit reference', referenceImageDataUrls: [reference] }, {
      fetch: async (url, init) => {
        calls++
        expect(String(url)).toBe('https://ark.cn-beijing.volces.com/api/v3/images/generations')
        expect(JSON.parse(String(init?.body))).toEqual({ model, size, prompt: 'Edit reference', image: [reference] })
        return new Response(JSON.stringify({ data: [{ url: 'https://example.test/result.png' }] }), { headers: { 'content-type': 'application/json' } })
      },
    })
    expect(calls).toBe(1)
    expect(result.images[0]?.url).toBe('https://example.test/result.png')
  })
  it.each([
    ['doubao-seedream-5-0-pro-260628', '4096x4096', 0],
    ['doubao-seedream-5-0-lite-260128', '1024x1024', 0],
    ['doubao-seedream-5-0-pro-260628', '2048x2048', 11],
    ['doubao-seedream-5-0-lite-260128', '2048x2048', 15],
  ] as const)('rejects invalid %s/%s/%s before transport', async (model, size, count) => {
    let calls = 0
    await expect(generateVolcengineArkImage({ provider: { baseUrl: 'https://ark.cn-beijing.volces.com', apiKey: 'fixture' }, model, size, prompt: 'Test', referenceImageDataUrls: Array(count).fill('data:image/png;base64,aGVsbG8=') }, { fetch: async () => { calls++; throw new Error('must not call') } })).rejects.toBeDefined()
    expect(calls).toBe(0)
  })
})
