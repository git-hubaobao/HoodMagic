import { describe, expect, it } from 'vitest'
import { generateVolcengineArkImage, buildVolcengineArkImageGenerationRequestBody } from './volcengineArkImageProvider'
const request = { provider: { baseUrl: 'https://ark.cn-beijing.volces.com', apiKey: 'fixture' }, model: 'doubao-seedream-5-0-pro-260628', prompt: '', size: '2048x2048', n: 1, layerDecomposition: true, referenceImageDataUrls: ['data:image/png;base64,aGVsbG8='] } as const
const base = { url: 'https://example.test/base.png', z_index: 0, name: 'base', description: '' }
const layer = { url: 'https://example.test/layer.png', z_index: 1, name: 'subject', description: 'foreground', bounding_box: { absolute: [20, 30, 800, 900], normalized: [20, 30, 800, 900] } }
describe('official Seedream layer decomposition', () => {
  it.each(['auto','1K','1.5K','2K'] as const)('sends native %s tier and preserves layer placement', async layerResolution => {
    let calls = 0
    const result = await generateVolcengineArkImage({ ...request, layerResolution }, { fetch: async (_url, init) => {
      calls++
      expect(JSON.parse(String(init?.body))).toMatchObject({ prompt: '', size: layerResolution, layer_decomposition: true, image: request.referenceImageDataUrls })
      return Response.json({ data: [base, layer] })
    } })
    expect(calls).toBe(1)
    expect(result.images).toHaveLength(2)
    expect(result.images[1]?.layer).toEqual({ zIndex: 1, name: 'subject', description: 'foreground', boundingBox: layer.bounding_box })
  })
  it.each([
    { referenceImageDataUrls: [] }, { referenceImageDataUrls: [...request.referenceImageDataUrls, ...request.referenceImageDataUrls] },
    { model: 'doubao-seedream-4-5-251128' }, { n: 2 },
    { referenceImageDataUrls: ['data:image/webp;base64,aGVsbG8='] },
    { layerDecomposition: false, layerResolution: '2K' as const, prompt: 'edit' },
  ])('rejects unsupported decomposition combination before submission', patch => {
    expect(() => buildVolcengineArkImageGenerationRequestBody({ ...request, ...patch })).toThrow()
  })
  it.each([[base,{ ...layer, error: { code: 'failed' } }], [layer], [base,{ ...layer, bounding_box: { absolute: [0,0,20,20], normalized: [0,0,1001,1000] } }], [base,{ ...layer, z_index: 0 }]].map(data => ({ data })))('rejects incomplete or unsafe layer metadata', async ({ data }) => {
    await expect(generateVolcengineArkImage(request, { fetch: async () => Response.json({ data }) })).rejects.toMatchObject({ code: 'volcengine_ark_layer_response_invalid' })
  })
  it('restricts transparent reference edits to native PNG contract', () => {
    expect(buildVolcengineArkImageGenerationRequestBody({ ...request, layerDecomposition: false, prompt: 'edit', background: 'transparent', outputFormat: 'png' })).toMatchObject({ background: 'transparent' })
    expect(() => buildVolcengineArkImageGenerationRequestBody({ ...request, layerDecomposition: false, prompt: 'edit', background: 'transparent', outputFormat: 'jpeg' })).toThrow()
  })
})
