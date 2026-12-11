import { describe, expect, it, vi } from 'vitest'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import { KlingElementProvider, klingElementId, parseKlingElementResponse, stringifyKlingElementRequest } from './klingElementProvider'
const base = 'https://api-beijing.klingai.com'
const response = (body: string) => ({ status: 200, headers: {}, body: new TextEncoder().encode(body), elapsedMs: 1 })
describe('Kling native element resource contract', () => {
  it('roundtrips int64 IDs without precision loss while leaving quoted text intact', () => {
    const parsed = parseKlingElementResponse('{"code":0,"data":{"element_id":829836802793406551,"name":"a 829836802793406551 \\" x"}}')
    expect(parsed.data).toEqual({ element_id: '829836802793406551', name: 'a 829836802793406551 " x' })
    expect(stringifyKlingElementRequest({ prompt: 'unchanged 829836802793406551', element_list: [{ element_id: '829836802793406551' }] }))
      .toBe('{"prompt":"unchanged 829836802793406551","element_list":[{"element_id":829836802793406551}]}')
  })
  it.each([829836802793406551, '0', '-1', '01', '9223372036854775808', '1e12', '1,"other":true'])('rejects unsafe element identity %s', id => {
    expect(() => klingElementId(id)).toThrow()
  })
  it('sends a frontal image and distinct additional views to the resource endpoint, never a model', async () => {
    const request = vi.fn(async (_request: Parameters<ProviderHttpClient['request']>[0]) => response('{"code":0,"data":{"task_id":"created","task_status":"submitted"}}'))
    const provider = new KlingElementProvider({ request })
    await provider.create(base, 'fixture-key', { name: 'Subject', description: 'A subject', referenceType: 'image_refer', images: ['AQ==','Ag=='], externalTaskId: 'unique-local-id' })
    const call = request.mock.calls[0]![0] as Parameters<ProviderHttpClient['request']>[0]
    expect(call.url.toString()).toBe(base + '/v1/general/advanced-custom-elements')
    expect(JSON.parse(String(call.body))).toEqual({ element_name: 'Subject', element_description: 'A subject', reference_type: 'image_refer', element_image_list: { frontal_image: 'AQ==', refer_images: [{ image_url: 'Ag==' }] }, external_task_id: 'unique-local-id' })
  })
  it('bounds pagination, validates roots before auth and keeps delete ID string typed', async () => {
    const request = vi.fn(async (_request: Parameters<ProviderHttpClient['request']>[0]) => response('{"code":0,"data":[]}'))
    const provider = new KlingElementProvider({ request })
    await provider.list(base, 'fixture-key', 'official', 2, 50)
    expect(request.mock.calls[0]![0].url.toString()).toBe(base + '/v1/general/advanced-presets-elements?pageNum=2&pageSize=50')
    await provider.delete(base, 'fixture-key', '829836802793406551')
    expect(request.mock.calls[1]![0].body).toBe('{"element_id":"829836802793406551"}')
    await expect(provider.list('https://invalid.example', 'fixture-key', 'official')).rejects.toThrow()
    await expect(provider.list(base, 'fixture-key', 'official', 1001)).rejects.toThrow()
    expect(request).toHaveBeenCalledTimes(2)
  })
})
