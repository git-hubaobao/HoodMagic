import { describe, expect, it } from 'vitest'
import { buildKlingImageServiceRequest, generateKlingImageService, type KlingImageServiceRequest } from './klingImageServiceProvider'
const request = (model = 'image-expand'): KlingImageServiceRequest => ({ provider: { baseUrl: 'https://api-beijing.klingai.com', apiKey: 'fixture' }, model, prompt: '', size: '1024x1024', n: 1, images: [{ name: 'source.png', mimeType: 'image/png', buffer: new Uint8Array([1,2,3]) }], ...(model === 'image-expand' ? { expansionUp: .2, expansionLeft: .1 } : {}) })
describe('model-less Kling image services', () => {
  it('sends expansion ratios but never model_name, resolution, quality or size', () => {
    expect(buildKlingImageServiceRequest(request())).toMatchObject({ path: '/v1/images/editing/expand', operation: 'kling-image-expand', body: { image: 'AQID', up_expansion_ratio: .2, down_expansion_ratio: 0, left_expansion_ratio: .1, right_expansion_ratio: 0, prompt: '', n: 1 } })
    expect(Object.keys(buildKlingImageServiceRequest(request()).body)).not.toContain('model_name')
    expect(Object.keys(buildKlingImageServiceRequest(request()).body)).not.toContain('size')
  })
  it.each([{ expansionUp: 3 }, { expansionUp: 2, expansionLeft: 1 }, { expansionUp: 0, expansionLeft: 0 }, { n: 10 }, { model: 'kling-v3' }])('rejects unsupported expansion before submission', patch => expect(() => buildKlingImageServiceRequest({ ...request(), ...patch })).toThrow())
  it('awaits durable receipt before returning completed subject views', async () => {
    const events: string[] = []
    const result = await generateKlingImageService(request('subject-completion'), {
      onSubmitted: async task => { expect(task).toEqual({ providerTaskId: 'task-1', operation: 'kling-subject-completion' }); events.push('persist') },
      fetch: async (url, init) => {
        events.push('POST')
        expect(String(url)).toBe('https://api-beijing.klingai.com/v1/general/ai-multi-shot')
        expect(JSON.parse(String(init?.body))).toEqual({ element_frontal_image: 'AQID' })
        return Response.json({ code: 0, data: { task_id: 'task-1', task_status: 'succeed', task_result: { images: [{ index: 0, url_1: 'https://example.test/a.png', url_2: 'https://example.test/b.png', url_3: 'https://example.test/c.png' }] } } })
      },
    })
    expect(events).toEqual(['POST','persist'])
    expect(result.images.map(image => image.outputIndex)).toEqual([0,1,2])
  })
  it('resumes expansion by GET only and rejects operation-crossed identities', async () => {
    const resumeTask = { providerTaskId: 'accepted', operation: 'kling-image-expand' }
    let calls = 0
    const options = { resumeTask, fetch: async (url: RequestInfo | URL, init?: RequestInit) => { calls++; expect(init?.method).toBe('GET'); expect(String(url)).toContain('/v1/images/editing/expand/accepted'); return Response.json({ code: 0, data: { task_id: 'accepted', task_status: 'succeed', task_result: { images: [{ url: 'https://example.test/out.png' }] } } }) } }
    await generateKlingImageService(request(), options)
    expect(calls).toBe(1)
    await expect(generateKlingImageService(request('subject-completion'), options)).rejects.toMatchObject({ code: 'kling_image_task_scope_invalid' })
    expect(calls).toBe(1)
  })
  it('rejects ignored prompts for the no-prompt subject service', () => expect(() => buildKlingImageServiceRequest({ ...request('subject-completion'), prompt: 'not silently ignored' })).toThrow())
})
