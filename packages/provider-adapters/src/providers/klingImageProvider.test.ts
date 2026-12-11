import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildKlingImageRequest, generateKlingImage, KLING_IMAGE_MODELS } from './klingImageProvider'
const request = { provider: { baseUrl: 'https://api-beijing.klingai.com', apiKey: 'fixture-key' }, model: 'kling-v3', prompt: 'A tree', size: '1024x1024' }
const image = { name: 'reference.png', mimeType: 'image/png', buffer: new Uint8Array([1,2,3]) }
const response = (data: unknown) => new Response(JSON.stringify({ code: 0, data }), { status: 200, headers: { 'content-type': 'application/json' } })
afterEach(() => vi.useRealTimers())
describe('Kling official images', () => {
  it.each(KLING_IMAGE_MODELS)('compiles exact model %s and documented protocol', model => {
    const compiled = buildKlingImageRequest({ ...request, model, images: [image] })
    expect(compiled.body).toMatchObject({ model_name: model, resolution: '1k', aspect_ratio: '1:1' })
    expect(JSON.stringify(compiled.body)).not.toContain('data:image')
    expect(compiled.path).toBe(model === 'kling-image-o1' || model === 'kling-v3-omni' ? '/v1/images/omni-image' : '/v1/images/generations')
  })
  it('rejects model, operation, format and count overflow before sending', () => {
    for (const overrides of [{ model: 'kling-future' }, { n: 10 }, { outputFormat: 'png' as const }, { size: '4096x4096' }, { images: [image], negativePrompt: 'bad' }]) expect(() => buildKlingImageRequest({ ...request, ...overrides })).toThrow()
    expect(() => buildKlingImageRequest({ ...request, images: [image], imageFidelity: 0.5 })).toThrow()
    expect(buildKlingImageRequest({ ...request, model: 'kling-v3-omni', size: '4096x4096', resultType: 'series', n: 3 }).body).toMatchObject({ result_type: 'series', series_amount: 3 })
  })
  it('persists acceptance before polling and downloads without forwarding provider credentials', async () => {
    vi.useFakeTimers()
    let persisted = false
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect(init?.redirect).toBe('error')
      if (init?.method === 'POST') return response({ task_id: 'task-1', task_status: 'submitted' })
      expect(persisted).toBe(true)
      return response({ task_id: 'task-1', task_status: 'succeed', task_result: { images: [{ url: 'https://image.example/output.png' }] } })
    })
    const pending = generateKlingImage(request, { fetch, onSubmitted: async task => { expect(task).toEqual({ providerTaskId: 'task-1', operation: 'kling-image-generation' }); persisted = true } })
    await vi.runAllTimersAsync()
    expect((await pending).images).toMatchObject([{ url: 'https://image.example/output.png' }])
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it('resumes by GET only, with no duplicate generation', async () => {
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect(init?.method).toBe('GET')
      return response({ task_id: 'task-1', task_status: 'succeed', task_result: { images: [{ url: 'https://image.example/output.png' }] } })
    })
    await generateKlingImage(request, { fetch, resumeTask: { providerTaskId: 'task-1', operation: 'kling-image-generation' } })
    expect(fetch).toHaveBeenCalledTimes(1)
    await expect(generateKlingImage(request, { fetch, resumeTask: { providerTaskId: 'task-1', operation: 'kling-omni-image' } })).rejects.toThrow()
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('does not poll or repeat submission when durable acceptance storage fails', async () => {
    const fetch = vi.fn(async () => response({ task_id: 'task-1', task_status: 'submitted' }))
    await expect(generateKlingImage(request, { fetch, onSubmitted: async () => { throw new Error('storage failed') } })).rejects.toThrow('storage failed')
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

it('routes Kling 2.1 multi-reference with explicit subject, scene and style roles', () => {
  const compiled = buildKlingImageRequest({ ...request, model: 'kling-v2-1', images: [image,image,image,image,image,image], sceneReferenceIndex: 5, styleReferenceIndex: 6 })
  expect(compiled.path).toBe('/v1/images/multi-image2image')
  expect(compiled.operation).toBe('kling-multi-image')
  expect(compiled.body).toMatchObject({ subject_image_list: Array(4).fill({ subject_image: 'AQID' }), scene_image: 'AQID', style_image: 'AQID' })
  expect(compiled.body).not.toHaveProperty('resolution')
  expect(compiled.body).not.toHaveProperty('image_reference')
})
it('rejects unsupported multi-reference resolution or ambiguous roles before networking', () => {
  const multi = { ...request, model: 'kling-v2-1', images: [image,image] }
  for (const invalid of [{ size: '2048x2048' }, { sceneReferenceIndex: 1, styleReferenceIndex: 1 }, { sceneReferenceIndex: 3 }, { imageOperation: 'standard' as const }, { imageFidelity: 0.5 }]) expect(() => buildKlingImageRequest({ ...multi, ...invalid })).toThrow()
  expect(() => buildKlingImageRequest({ ...multi, images: Array(5).fill(image) })).toThrow()
})
it('resumes only the exact multi-image route without a second POST', async () => {
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    expect(String(url)).toBe('https://api-beijing.klingai.com/v1/images/multi-image2image/multi-1')
    expect(init?.method).toBe('GET')
    return response({ task_id: 'multi-1', task_status: 'succeed', task_result: { images: [{ url: 'https://image.example/output.png' }] } })
  })
  await generateKlingImage({ ...request, model: 'kling-v2-1', images: [image,image] }, { fetch, resumeTask: { providerTaskId: 'multi-1', operation: 'kling-multi-image' } })
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('uses scoped Omni elements as exact native int64 and maps prompt aliases simultaneously',async()=>{
  const calls:string[]=[]
  await generateKlingImage({...request,model:'kling-v3-omni',prompt:'<<<object_2>>> with <<<object_1>>>',elements:[{elementId:'829836802793406551',alias:'object_2'},{elementId:'829836802793406552',alias:'object_1'}]},{
    fetch:async(_url,init)=>{calls.push(String(init?.body));return response({task_id:'element-task',task_status:'succeed',task_result:{images:[{url:'https://cdn.example/output.png'}]}})}
  })
  expect(calls[0]).toContain('"element_id":829836802793406551')
  expect(calls[0]).toContain('"prompt":"<<<object_1>>> with <<<object_2>>>"')
  expect(calls[0]).not.toContain('"alias"')
  expect(()=>buildKlingImageRequest({...request,elements:[{elementId:'1',alias:'subject'}]})).toThrow()
  expect(()=>buildKlingImageRequest({...request,model:'kling-v3-omni',images:Array.from({length:10},()=>image),elements:[{elementId:'1',alias:'subject'}]})).toThrow()
})
