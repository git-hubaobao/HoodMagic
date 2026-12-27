import type { ImageTask, ResolvedImageProviderRequest } from '@hoodmagic/image-core'
import type { Image2Fetch } from '@hoodmagic/provider-adapters'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { executePreparedImageRequest } from './imageProviderService.transport'
import type { ImageProviderGateway, PreparedImageProviderRequest } from './imageProviderService.types'

const resolvedRequest = (overrides: Partial<ResolvedImageProviderRequest> = {}): ResolvedImageProviderRequest => ({
  providerProfileId: 'profile-1',
  modelConfigId: 'model-1',
  prompt: 'A precise test image',
  size: '1024x1024',
  quality: 'high',
  outputFormat: 'png',
  count: 1,
  origin: { kind: 'chat', workspaceItemId: 'item-1' },
  upstreamModel: 'image-model-1',
  configurationFingerprint: 'sha256:test',
  ...overrides,
})

const prepared = (
  adapterId: PreparedImageProviderRequest['execution']['adapterId'],
  request: ResolvedImageProviderRequest = resolvedRequest(),
): PreparedImageProviderRequest => ({
  task: {} as ImageTask,
  resolvedRequest: request,
  execution: {
    adapterId,
    baseUrl: adapterId === 'minimax.images' ? 'https://api.minimax.cn' : 'https://ark.cn-beijing.volces.com',
    credentialId: 'credential-1',
    timeoutMs: 30_000,
    sendOutputFormat: true,
    sendResponseFormat: false,
  },
})

const gateway: ImageProviderGateway = {
  generate: vi.fn(async () => ({ images: [], request: { model: 'openai-model', size: '1024x1024' } })),
  edit: vi.fn(async () => ({ images: [], request: { model: 'openai-model', size: '1024x1024' } })),
}

beforeEach(() => {
  vi.clearAllMocks()
})

const jsonResponse = (body: unknown): Response =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })

describe('executePreparedImageRequest', () => {
  it.each([
    ['volcengine.ark-images', 'doubao-seedream-5-0-pro-260628', '2048x2048', 'https://ark.cn-beijing.volces.com/api/v3', '/images/generations'],
    ['bailian.images', 'qwen-image-2.1-turbo', '1024x1024', 'https://workspace.cn-beijing.maas.aliyuncs.com/api/v1', '/services/aigc/multimodal-generation/generation'],
  ] as const)('sends one native PNG request for %s / %s with no quality field', async (adapter, model, size, root, operation) => {
    const p = prepared(adapter, resolvedRequest({ upstreamModel: model, size, quality: 'auto' }))
    p.execution.baseUrl = root
    const image = 'https://cdn.example.test/image.png'
    const fetch = vi.fn<Image2Fetch>(async () => jsonResponse(adapter === 'bailian.images'
      ? { output: { choices: [{ message: { content: [{ image }] } }] } }
      : { data: [{ url: image }] }))
    await executePreparedImageRequest(gateway, p, 'fixture', {}, fetch)
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0]!
    expect(String(url)).toBe(root + operation)
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture')
    const body = JSON.parse(String(init?.body))
    expect(body).not.toHaveProperty('quality')
    if (adapter === 'bailian.images') {
      expect(body).toMatchObject({ model, parameters: { size: '1024*1024', n: 1 } })
      expect(body.parameters).not.toHaveProperty('quality')
    } else expect(body).toMatchObject({ model, size, output_format: 'png' })
  })

  it('omits unsupported GPT Image response_format even when a legacy profile requested URL delivery', async () => {
    const gptPrepared = prepared('openai.images', resolvedRequest({ upstreamModel: 'gpt-image-2' }))
    gptPrepared.execution.baseUrl = 'https://images.example.test/v1'
    gptPrepared.execution.sendResponseFormat = true
    gptPrepared.execution.responseFormat = 'url'
    await executePreparedImageRequest(gateway, gptPrepared, 'secret', {}, vi.fn())
    expect(gateway.generate).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'gpt-image-2', responseFormat: undefined }),
      expect.any(Object),
    )
  })
  it('keeps OpenAI generation on the existing gateway with its quality and output values', async () => {
    const openAiPrepared = prepared('openai.images')
    openAiPrepared.execution.baseUrl = 'https://images.example.test/v1'

    await executePreparedImageRequest(gateway, openAiPrepared, 'secret', {}, vi.fn())

    expect(gateway.generate).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: { baseUrl: 'https://images.example.test/v1', apiKey: 'secret' },
        quality: 'high',
        n: 1,
        outputFormat: 'png',
      }),
      expect.any(Object),
    )
  })

  it('routes MiniMax only to its documented text-to-image endpoint and omits ignored OpenAI fields', async () => {
    const calls: Array<[RequestInfo | URL, RequestInit | undefined]> = []
    const fetch: Image2Fetch = async (input, init) => {
      calls.push([input, init])
      return jsonResponse({
        base_resp: { status_code: 0 },
        data: { image_urls: ['https://cdn.example.test/image.png'] },
      })
    }

    await executePreparedImageRequest(
      gateway,
      prepared('minimax.images', resolvedRequest({ upstreamModel: 'image-01', size: '1280x720', count: 2 })),
      'minimax-secret',
      {},
      fetch,
    )

    expect(gateway.generate).not.toHaveBeenCalled()
    expect(calls).toHaveLength(1)
    const call = calls[0]
    if (!call) throw new Error('Expected a MiniMax provider request.')
    expect(String(call[0])).toBe('https://api.minimax.cn/v1/image_generation')
    expect(JSON.parse(String(call[1]?.body))).toEqual({
      model: 'image-01',
      prompt: 'A precise test image',
      width: 1280,
      height: 720,
      n: 2,
    })
  })

  it('routes Ark only to its documented text-to-image endpoint and never sends n or quality', async () => {
    const calls: Array<[RequestInfo | URL, RequestInit | undefined]> = []
    const fetch: Image2Fetch = async (input, init) => {
      calls.push([input, init])
      return jsonResponse({ data: [{ url: 'https://cdn.example.test/image.png' }] })
    }

    await executePreparedImageRequest(
      gateway,
      prepared('volcengine.ark-images', resolvedRequest({ upstreamModel: 'doubao-seedream-5-0-pro-260628', count: 1, outputFormat: 'jpeg' })),
      'ark-secret',
      {},
      fetch,
    )

    expect(gateway.generate).not.toHaveBeenCalled()
    expect(calls).toHaveLength(1)
    const call = calls[0]
    if (!call) throw new Error('Expected an Ark provider request.')
    expect(String(call[0])).toBe('https://ark.cn-beijing.volces.com/api/v3/images/generations')
    expect(JSON.parse(String(call[1]?.body))).toEqual({
      model: 'doubao-seedream-5-0-pro-260628',
      prompt: 'A precise test image',
      size: '1024x1024',
      output_format: 'jpeg',
    })
  })

  it.each(['minimax.images'] as const)(
    'rejects mask input for %s before any provider request',
    async (adapterId) => {
      const fetch = vi.fn()
      const request = resolvedRequest({
        mask: { source: 'staged_file', referenceId: 'mask-1', name: 'mask.png', mimeType: 'image/png', size: 1, bytes: new Uint8Array([1]) },
        referenceImages: [
          {
            source: 'staged_file',
            referenceId: 'reference-1',
            name: 'reference.png',
            mimeType: 'image/png',
            size: 1,
            bytes: new Uint8Array([1]),
          },
        ],
      })

      await expect(
        executePreparedImageRequest(gateway, prepared(adapterId, request), 'secret', {}, fetch),
      ).rejects.toMatchObject({
        code: 'image_adapter_parameter_unsupported',
      })
      expect(fetch).not.toHaveBeenCalled()
      expect(gateway.edit).not.toHaveBeenCalled()
    },
  )
})

it('routes legacy Bailian sketches through verified public upload and native async submission', async () => {
  const p = prepared('bailian.images', resolvedRequest({ upstreamModel: 'wanx-sketch-to-image-lite', quality: 'auto', size: '768x768', referenceImages: [{ source: 'staged_file', referenceId: 'r', name: 'r.png', mimeType: 'image/png', size: 3, width: 300, height: 300, bytes: new Uint8Array([1,2,3]) }], advancedOptions: { sketchWeight: 5 } }))
  p.execution.baseUrl = 'https://dashscope.aliyuncs.com'
  const upload = vi.fn(async () => ['https://images.example/sketch.png'])
  const saved = vi.fn(async () => {})
  const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toMatchObject({ model: 'wanx-sketch-to-image-lite', input: { sketch_image_url: 'https://images.example/sketch.png' }, parameters: { sketch_weight: 5 } })
    return jsonResponse({ output: { task_id: 'accepted', task_status: 'SUCCEEDED', results: [{ url: 'https://images.example/out.png' }] } })
  })
  expect((await executePreparedImageRequest(gateway, p, 'secret', { onSubmitted: saved }, fetch, undefined, undefined, upload)).images).toHaveLength(1)
  expect(upload).toHaveBeenCalledOnce()
  expect(saved).toHaveBeenCalledWith({ providerTaskId: 'accepted', operation: 'bailian-image-sketch' })
  expect(gateway.generate).not.toHaveBeenCalled()
})
it('does not upload again or POST while resuming a known legacy Bailian task', async () => {
  const p = prepared('bailian.images', resolvedRequest({ upstreamModel: 'wanx-sketch-to-image-lite', size: '768x768' }))
  p.execution.baseUrl = 'https://dashscope.aliyuncs.com'
  const upload = vi.fn(async () => ['https://images.example/sketch.png'])
  const fetch = vi.fn(async (_url, init) => {
    expect(init?.method).toBe('GET')
    return jsonResponse({ output: { task_id: 'accepted', task_status: 'SUCCEEDED', results: [{ url: 'https://images.example/out.png' }] } })
  })
  await executePreparedImageRequest(gateway, p, 'secret', { resumeTask: { providerTaskId: 'accepted', operation: 'bailian-image-sketch' } }, fetch, undefined, undefined, upload)
  expect(upload).not.toHaveBeenCalled()
  expect(fetch).toHaveBeenCalledOnce()
})
it('rejects non-Beijing legacy image execution before exposing source images to storage', async () => {
  const p = prepared('bailian.images', resolvedRequest({ upstreamModel: 'wanx-sketch-to-image-lite', size: '768x768' }))
  p.execution.baseUrl = 'https://dashscope-intl.aliyuncs.com'
  const upload = vi.fn(), fetch = vi.fn()
  await expect(executePreparedImageRequest(gateway,p,'secret',{},fetch,undefined,undefined,upload)).rejects.toThrow()
  expect(upload).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it('checks Wan edit regions against decoded original dimensions before network', async () => {
  const p = prepared('bailian.images', resolvedRequest({ upstreamModel: 'wan2.7-image', advancedOptions: { boundingBoxes: [[[0,0,301,300]]] }, referenceImages: [{ source:'staged_file', referenceId:'r', name:'r.png',mimeType:'image/png',size:3,width:300,height:300,bytes:new Uint8Array([1,2,3]) }] }))
  p.execution.baseUrl = 'https://dashscope.aliyuncs.com'
  const fetch = vi.fn()
  await expect(executePreparedImageRequest(gateway,p,'secret',{},fetch)).rejects.toMatchObject({ code:'image_reference_dimensions_unsupported' })
  expect(fetch).not.toHaveBeenCalled()
})

it('transmits native layer tier while retaining the frozen UI size and all layer metadata', async () => {
  const input = resolvedRequest({ upstreamModel: 'doubao-seedream-5-0-pro-260628', prompt: '', size: '2048x2048', advancedOptions: { layerDecomposition: true, layerResolution: '1.5K' }, referenceImages: [{ source: 'staged_file', referenceId: 'ref', name: 'source.png', mimeType: 'image/png', size: 5, width: 1024, height: 1024, bytes: new Uint8Array([1,2,3]) }] })
  const fetch = vi.fn(async (_url, init) => {
    expect(JSON.parse(String(init?.body))).toMatchObject({ size: '1.5K', prompt: '', layer_decomposition: true })
    return jsonResponse({ data: [{ url: 'https://provider/base.png', z_index: 0, name: 'base', description: '' }, { url: 'https://provider/layer.png', z_index: 1, name: 'subject', description: '', bounding_box: { absolute: [0,0,100,100], normalized: [0,0,500,500] } }] })
  })
  const result = await executePreparedImageRequest(gateway, prepared('volcengine.ark-images', input), 'fixture', {}, fetch)
  expect(result.images[1]?.layer?.zIndex).toBe(1)
  expect(input.size).toBe('2048x2048')
})

it.each(['image-expand', 'subject-completion'] as const)('routes native Kling %s service without fabricated model or output size', async service => {
  const adapter = service === 'image-expand' ? 'kling.image-expand' : 'kling.subject-completion'
  const p = prepared(adapter, resolvedRequest({ upstreamModel: service, prompt: '', referenceImages: [{ source: 'staged_file', referenceId: 'r', name: 'source.jpg', mimeType: 'image/jpeg', size: 3, width: 512, height: 512, bytes: new Uint8Array([1,2,3]) }], ...(service === 'image-expand' ? { advancedOptions: { expansionLeft: 0.5 } } : {}) }))
  p.execution.baseUrl = 'https://api-beijing.klingai.com'
  const saved = vi.fn(async () => {})
  const fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(init?.method).toBe('POST')
    expect(String(url)).toContain(service === 'image-expand' ? '/v1/images/editing/expand' : '/v1/general/ai-multi-shot')
    const body = JSON.parse(String(init?.body))
    expect(body).not.toHaveProperty('model')
    expect(body).not.toHaveProperty('model_name')
    expect(body).not.toHaveProperty('size')
    const images = service === 'image-expand' ? [{ index: 0, url: 'https://output.example/image.png' }] : [{ index: 0, url_1: 'https://output.example/front.png', url_2: 'https://output.example/back.png', url_3: 'https://output.example/side.png' }]
    return jsonResponse({ code: 0, data: { task_id: 'accepted-service', task_status: 'succeed', task_result: { images } } })
  })
  const result = await executePreparedImageRequest(gateway, p, 'fixture', { onSubmitted: saved }, fetch)
  expect(result.images).toHaveLength(service === 'image-expand' ? 1 : 3)
  expect(saved).toHaveBeenCalledOnce()
  expect(gateway.generate).not.toHaveBeenCalled()
  expect(gateway.edit).not.toHaveBeenCalled()
})

it('resolves only opaque image element receipts against the frozen account and keeps GET recovery independent of resources',async()=>{
 const runtimeBinding={providerProfileId:'profile-1',modelConfigId:'model-1',providerConnectionId:'connection-1',adapterId:'kling.images' as const,contractVersion:1 as const,upstreamModel:'kling-v3-omni',capabilityFingerprint:'a'.repeat(64)}
 const input=prepared('kling.images',resolvedRequest({upstreamModel:'kling-v3-omni',runtimeBinding,advancedOptions:{elements:[{receiptId:'1fd8ea66-e21e-4bbf-aa9c-96a9fd9a4e80',alias:'hero'}]}}))
 input.execution.baseUrl='https://api-beijing.klingai.com'
 const calls:RequestInit[]=[]
 const fetch:Image2Fetch=async(_url,init)=>{calls.push(init??{});return jsonResponse({code:0,data:{task_id:'task',task_status:'succeed',task_result:{images:[{url:'https://cdn.example/image.png'}]}}})}
 const resolver=vi.fn(async()=>[{elementId:'829836802793406551',referenceType:'image_refer' as const}])
 await executePreparedImageRequest(gateway,input,'fixture-key',{},fetch,undefined,undefined,undefined,resolver)
 expect(resolver).toHaveBeenCalledWith('model-1',['1fd8ea66-e21e-4bbf-aa9c-96a9fd9a4e80'],{providerConnectionId:'connection-1',apiKey:'fixture-key',baseUrl:'https://api-beijing.klingai.com'})
 expect(calls[0]?.body).toContain('"element_id":829836802793406551');expect(calls[0]?.body).not.toContain('receiptId')
 resolver.mockClear()
 await executePreparedImageRequest(gateway,input,'fixture-key',{resumeTask:{providerTaskId:'task',operation:'kling-omni-image'}},fetch,undefined,undefined,undefined,resolver)
 expect(resolver).not.toHaveBeenCalled();expect(calls[1]?.method).toBe('GET')
})
