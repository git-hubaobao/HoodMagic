import { afterEach, expect, it, vi } from 'vitest'
import { buildBailianLegacyImageRequest, generateBailianLegacyImage, getBailianLegacyImageEndpoint } from './bailianLegacyImageProvider'
const base = { provider: { baseUrl: 'https://workspace.cn-beijing.maas.aliyuncs.com', apiKey: 'fixture' }, model: 'wanx-sketch-to-image-lite', prompt: 'A tree', size: '768x768', referenceUrls: ['https://images.example/sketch.png'] }
const response = (output: unknown) => new Response(JSON.stringify({ output }), { status: 200, headers: { 'content-type': 'application/json' } })
afterEach(() => vi.useRealTimers())
it('compiles native sketch colors, extraction, weight and art style without OpenAI image fields', () => {
  expect(buildBailianLegacyImageRequest({ ...base, sketchWeight: 3, sketchColors: '#000000, #868686', artStyle: 'watercolor' })).toMatchObject({ input: { sketch_image_url: base.referenceUrls[0] }, parameters: { sketch_weight: 3, sketch_color: [[0,0,0],[134,134,134]], style: '<watercolor>', size: '768*768' } })
})
it('requires both original and converted mask URLs for inpainting', () => {
  expect(buildBailianLegacyImageRequest({ ...base, model: 'wanx-x-painting', size: '1024x1024', referenceUrls: ['https://images.example/original.png','https://images.example/mask.png'] })).toMatchObject({ input: { base_image_url: 'https://images.example/original.png', mask_image_url: 'https://images.example/mask.png' } })
  expect(() => buildBailianLegacyImageRequest({ ...base, model: 'wanx-x-painting', size: '1024x1024' })).toThrow()
})
it('rejects non-Beijing roots, URL credentials and invalid mode combinations before submit', () => {
  expect(() => getBailianLegacyImageEndpoint('https://dashscope-intl.aliyuncs.com')).toThrow()
  for (const overrides of [{ prompt: 'x'.repeat(76) }, { size: '1024x1024' }, { n: 5 }, { referenceUrls: ['data:image/png;base64,AQID'] }, { referenceUrls: ['https://secret@images.example/a'] }, { sketchExtraction: true, sketchColors: '#000000' }]) expect(() => buildBailianLegacyImageRequest({ ...base, ...overrides })).toThrow()
})
it('awaits durable acceptance then queries exact workspace without a second submission', async () => {
  vi.useFakeTimers()
  let saved = false
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    expect(init?.redirect).toBe('error')
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture')
    expect(new Headers(init?.headers).get('x-dashscope-workspace')).toBe('workspace')
    if (init?.method === 'POST') {
      expect(new Headers(init?.headers).get('x-dashscope-async')).toBe('enable')
      return response({ task_id: 'job', task_status: 'PENDING' })
    }
    expect(saved).toBe(true)
    expect(String(url)).toBe('https://workspace.cn-beijing.maas.aliyuncs.com/api/v1/tasks/job')
    return response({ task_id: 'job', task_status: 'SUCCEEDED', results: [{ url: 'https://images.example/out.png' }] })
  })
  const pending = generateBailianLegacyImage(base, { fetch, onSubmitted: async task => { expect(task.operation).toBe('bailian-image-sketch'); saved = true } })
  await vi.runAllTimersAsync()
  expect((await pending).images).toHaveLength(1)
  expect(fetch).toHaveBeenCalledTimes(2)
})
it('resumes by GET without uploading or needing expiring public reference URLs', async () => {
  const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    expect(init?.method).toBe('GET')
    return response({ task_id: 'job', task_status: 'SUCCEEDED', results: [{ url: 'https://images.example/out.png' }] })
  })
  const { referenceUrls: _refs, ...resume } = base
  await generateBailianLegacyImage(resume, { fetch, resumeTask: { providerTaskId: 'job', operation: 'bailian-image-sketch' } })
  expect(fetch).toHaveBeenCalledTimes(1)
  await expect(generateBailianLegacyImage(resume, { fetch, resumeTask: { providerTaskId: 'job', operation: 'bailian-image-inpaint' } })).rejects.toThrow()
  expect(fetch).toHaveBeenCalledTimes(1)
})
it('does not poll when acceptance persistence fails', async () => {
  const fetch = vi.fn(async () => response({ task_id: 'job', task_status: 'PENDING' }))
  await expect(generateBailianLegacyImage(base, { fetch, onSubmitted: async () => { throw Error('store failed') } })).rejects.toThrow('store failed')
  expect(fetch).toHaveBeenCalledTimes(1)
})
