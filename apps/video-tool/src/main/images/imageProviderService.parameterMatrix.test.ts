import { GOOGLE_GEMINI_IMAGE_INTENT_SIZES } from '../media/registry/googleGeminiImageContract'
import { seedreamCapabilities } from '../media/registry/seedreamImageContract'
import { resolveMainImageSizingCapabilities } from '../media/imageSizingCapabilities'
import {
  buildImageSizeSelections,
  type CreateImageTaskRequest,
  GPT_IMAGE_PRODUCT_SIZES,
  IMAGE_2_SUPPORTED_SIZES,
  type ImageProviderProfile,
  type ResolvedImageReferenceInput,
} from '@hoodmagic/image-core'
import { generateImageEditWithImage2, generateImageWithImage2 } from '@hoodmagic/provider-adapters'
import type { VideoToolData } from '@hoodmagic/storage'
import sharp from 'sharp'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { ImageProviderService } from './imageProviderService'
import { validateRequest } from './imageProviderService.validation'

const profile: ImageProviderProfile = {
  id: 'parameter-profile',
  name: 'Parameter matrix',
  adapterKind: 'openai-images-compatible',
  baseUrl: 'https://image.example.test',
  credentialId: 'synthetic-credential',
  defaultModelConfigId: 'parameter-model',
  timeoutMs: 20000,
  concurrency: 1,
  sendOutputFormat: true,
  sendResponseFormat: false,
  enabled: true,
  modelConfigs: [
    {
      id: 'parameter-model',
      label: 'Image2',
      upstreamModel: 'gpt-image-2',
      enabled: true,
      capabilities: { textToImage: true, referenceImage: true, maskedEdit: true },
      supportedSizes: [...IMAGE_2_SUPPORTED_SIZES],
      supportedQualities: ['auto', 'low', 'medium', 'high'],
      supportedFormats: ['png', 'jpeg', 'webp'],
      maxOutputCount: 10,
      maxReferenceImages: 15,
    },
  ],
}
const request: CreateImageTaskRequest = {
  providerProfileId: profile.id,
  modelConfigId: 'parameter-model',
  prompt: 'private fixture',
  size: '1536x2048',
  quality: 'auto',
  outputFormat: 'png',
  count: 1,
  origin: { kind: 'chat', workspaceItemId: 'matrix-item' },
}
let png: Buffer
beforeAll(async () => {
  png = await sharp({ create: { width: 2, height: 2, channels: 4, background: { r: 51, g: 68, b: 85, alpha: 0 } } })
    .png()
    .toBuffer()
})
const handle = (referenceId: string) => ({ source: 'staged_file' as const, referenceId })
const reference = (referenceId: string): ResolvedImageReferenceInput => ({
  ...handle(referenceId),
  name: `${referenceId}.png`,
  mimeType: 'image/png',
  size: png.byteLength,
  width: 2,
  height: 2,
  filePath: `C:\\synthetic\\${referenceId}.png`,
})
const serviceFor = (fetch: typeof globalThis.fetch) =>
  new ImageProviderService({
    readData: () => ({ imageProviderProfiles: [profile], imageArtifacts: [] }) as unknown as VideoToolData,
    credentialStore: { get: async () => 'synthetic-only' },
    readReferenceFile: async () => png,
    gateway: { generate: generateImageWithImage2, edit: generateImageEditWithImage2 },
    providerFetch: fetch,
  })
const ok = () =>
  new Response(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })

const cases: Array<Partial<CreateImageTaskRequest>> = [
  ...IMAGE_2_SUPPORTED_SIZES.map((size) => ({ size })),
  ...(['auto', 'low', 'medium', 'high'] as const).map((quality) => ({ quality })),
  ...(['png', 'jpeg', 'webp'] as const).map((outputFormat) => ({ outputFormat })),
  ...[1, 2, 3, 4, 10].map((count) => ({ count })),
]

describe('Main prepare to final HTTP image2 parameter matrix', () => {
  it.each(cases)('preserves %j in frozen generation and reference requests', async (overrides) => {
    for (const mode of ['generation', 'reference'] as const) {
      const input = {
        ...request,
        ...overrides,
        ...(mode === 'reference' ? { referenceImages: [handle('source')] } : {}),
      }
      const fetch = vi.fn(async (_input, init) => {
        const body =
          init?.body instanceof FormData ? Object.fromEntries(init.body.entries()) : JSON.parse(String(init?.body))
        expect(body).toMatchObject({ size: input.size, quality: input.quality, output_format: input.outputFormat })
        expect(Number(body.n)).toBe(input.count)
        expect(body).not.toHaveProperty('response_format')
        if (mode === 'reference') expect((init?.body as FormData).getAll('image')).toHaveLength(1)
        return ok()
      })
      const service = serviceFor(fetch)
      const prepared = await service.prepare(input, {
        taskId: 'matrix-task',
        resolvedReferences: mode === 'reference' ? [reference('source')] : [],
      })
      expect(prepared.task.request).toMatchObject({
        size: input.size,
        quality: input.quality,
        outputFormat: input.outputFormat,
        count: input.count,
      })
      const result = await service.execute(prepared)
      expect(result.requestSummary).toMatchObject({
        size: input.size,
        quality: input.quality,
        outputFormat: input.outputFormat,
        n: input.count,
      })
      expect(fetch).toHaveBeenCalledTimes(1)
    }
  })

  it.each(['1536x2048'])('preserves masked edit size override %s and count', async (editSizeOverride) => {
    const fetch = vi.fn(async (_input, init) => {
      const form = init?.body as FormData
      expect(form.get('size')).toBe(editSizeOverride ?? null)
      expect(form.get('n')).toBe(String(request.count))
      expect(form.getAll('image')).toHaveLength(1)
      expect(form.get('mask')).toBeInstanceOf(Blob)
      return ok()
    })
    const service = serviceFor(fetch)
    const prepared = await service.prepare(
      {
        ...request,
        referenceImages: [handle('source')],
        mask: handle('mask'),
        ...(editSizeOverride ? { editSizeOverride } : {}),
      },
      {
        taskId: 'matrix-edit',
        resolvedReferences: [reference('source')],
        resolvedMask: reference('mask'),
      },
    )
    await service.execute(prepared)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([{ size: '2k' }, { quality: 'ultra' }, { outputFormat: 'gif' }, { count: 0 }, { count: 11 }])(
    'rejects unsupported parameters %j during Main preparation',
    async (overrides) => {
      const fetch = vi.fn()
      await expect(
        serviceFor(fetch).prepare({ ...request, ...overrides } as CreateImageTaskRequest, {
          taskId: 'invalid',
          resolvedReferences: [],
        }),
      ).rejects.toBeInstanceOf(Error)
      expect(fetch).not.toHaveBeenCalled()
    },
  )
})

describe('Main user size selection validation', () => {
  const model = profile.modelConfigs[0]
  if (!model) throw new Error('Missing model fixture')
  it.each([
    ['2k', '1024x1024'],
    ['4k', '3840x3840'],
  ] as const)('uses the Main catalog default for smart %s', (resolutionTier, size) => {
    const input = { ...request, size, parameterSelection: { aspectRatio: 'smart' as const, resolutionTier } }
    expect(() =>
      validateRequest(input, model, 'openai-images-compatible', {
        defaultSize2k: '1024x1024',
        defaultSize4k: '3840x3840',
      }),
    ).not.toThrow()
    expect(() =>
      validateRequest({ ...input, size: '1536x2048' }, model, 'openai-images-compatible', {
        defaultSize2k: '1024x1024',
        defaultSize4k: '3840x3840',
      }),
    ).toThrow()
  })
  it('rejects mismatched declared intent for every image adapter', () => {
    const input = {
      ...request,
      size: '1024x1024',
      parameterSelection: { aspectRatio: '3:4' as const, resolutionTier: '2k' as const },
    }
    expect(() => validateRequest(input, model, 'openai-images-compatible')).toThrow()
    expect(() => validateRequest(input, model, 'minimax-images')).toThrow()
  })
  it('validates masked override and leaves unspecified edit output provider-defined', () => {
    const input = {
      ...request,
      size: '1024x1024',
      editMode: 'masked_edit' as const,
      referenceImages: [handle('source')],
      mask: handle('mask'),
      parameterSelection: { aspectRatio: '3:4' as const, resolutionTier: '2k' as const },
    }
    expect(() => validateRequest(input, model, 'openai-images-compatible')).not.toThrow()
    expect(() =>
      validateRequest({ ...input, editSizeOverride: '1536x2048' }, model, 'openai-images-compatible'),
    ).not.toThrow()
    expect(() =>
      validateRequest({ ...input, editSizeOverride: '1024x1024' }, model, 'openai-images-compatible'),
    ).toThrow()
  })
})

describe('Main public ratio-tier selection reaches final HTTP fields', () => {
  const options = buildImageSizeSelections({ supportedSizes: GPT_IMAGE_PRODUCT_SIZES }).filter(
    (option) => option.aspectRatio !== 'smart',
  )
  it.each(options)('compiles $aspectRatio / $resolutionTier to $size independently of quality', async (selection) => {
    if (!selection.size) throw new Error('Missing projected size')
    for (const quality of ['auto', 'low', 'medium', 'high'] as const) {
      const fetch = vi.fn(async (_input, init) => {
        const body = JSON.parse(String(init?.body))
        expect(body.size).toBe(selection.size)
        expect(body.quality).toBe(quality)
        expect(Object.keys(body).sort()).toEqual(['model', 'n', 'output_format', 'prompt', 'quality', 'size'])
        return ok()
      })
      const service = serviceFor(fetch)
      const prepared = await service.prepare(
        {
          ...request,
          size: selection.size,
          quality,
          parameterSelection: { aspectRatio: selection.aspectRatio, resolutionTier: selection.resolutionTier },
        },
        { taskId: 'public-ratio', resolvedReferences: [] },
      )
      expect(prepared.task.request.size).toBe(selection.size)
      await service.execute(prepared)
      expect(fetch).toHaveBeenCalledTimes(1)
    }
  })
})

describe('masked source preservation uses validated pixels explicitly', () => {
  it.each([
    { width: 1344, height: 2016, accepted: true },
    { width: 1254, height: 1254, accepted: false },
  ])('checks source $width x $height before transport', async ({ width, height, accepted }) => {
    const bytes = await sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .png()
      .toBuffer()
    const fetch = vi.fn(async (_input, init) => {
      expect((init?.body as FormData).get('size')).toBe('1344x2016')
      expect((init?.body as FormData).get('n')).toBe('1')
      return ok()
    })
    const service = new ImageProviderService({
      readData: () => ({ imageProviderProfiles: [profile], imageArtifacts: [] }) as unknown as VideoToolData,
      credentialStore: { get: async () => 'synthetic-only' },
      readReferenceFile: async () => bytes,
      gateway: { generate: generateImageWithImage2, edit: generateImageEditWithImage2 },
      providerFetch: fetch,
    })
    const resolved = (id: string) => ({ ...reference(id), width, height, size: bytes.byteLength })
    const prepare = service.prepare(
      { ...request, referenceImages: [handle('source')], mask: handle('mask') },
      { taskId: 'preserve-source', resolvedReferences: [resolved('source')], resolvedMask: resolved('mask') },
    )
    if (!accepted) {
      await expect(prepare).rejects.toMatchObject({ code: 'image_size_unsupported' })
      expect(fetch).not.toHaveBeenCalled()
      return
    }
    const prepared = await prepare
    expect(prepared.resolvedRequest.editSizeOverride).toBe('1344x2016')
    expect(prepared.task.request.size).toBe('1536x2048')
    await service.execute(prepared)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('rejects an entirely opaque PNG mask before HTTP', async () => {
    const opaque = await sharp({ create: { width: 2, height: 2, channels: 4, background: '#123456' } })
      .png()
      .toBuffer()
    const fetch = vi.fn()
    const service = new ImageProviderService({
      readData: () => ({ imageProviderProfiles: [profile], imageArtifacts: [] }) as unknown as VideoToolData,
      credentialStore: { get: async () => 'synthetic' },
      readReferenceFile: async () => opaque,
      gateway: { generate: generateImageWithImage2, edit: generateImageEditWithImage2 },
      providerFetch: fetch,
    })
    await expect(
      service.prepare(
        { ...request, editSizeOverride: '1536x2048', referenceImages: [handle('source')], mask: handle('mask') },
        {
          taskId: 'opaque-mask',
          resolvedReferences: [{ ...reference('source'), size: opaque.byteLength }],
          resolvedMask: { ...reference('mask'), size: opaque.byteLength },
        },
      ),
    ).rejects.toMatchObject({ code: 'image_mask_content_invalid' })
    expect(fetch).not.toHaveBeenCalled()
  })
})

it.each([
  { upstreamModel: 'document-model', reviewed: true, accepted: true },
  { upstreamModel: 'gpt-image-2', reviewed: false, accepted: false },
])(
  'uses reviewed source-size contract rather than upstream spelling: $upstreamModel / $reviewed',
  async ({ upstreamModel, reviewed, accepted }) => {
    const bytes = await sharp({
      create: { width: 1536, height: 864, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer()
    const fetch = vi.fn(async (_input, init) => {
      expect((init?.body as FormData).get('model')).toBe('document-model')
      expect((init?.body as FormData).get('size')).toBe('1536x864')
      return ok()
    })
    const reviewedModel = profile.modelConfigs[0]
    if (!reviewedModel) throw new Error('Missing reviewed fixture')
    const service = new ImageProviderService({
      readData: () => ({ imageProviderProfiles: [], imageArtifacts: [] }) as unknown as VideoToolData,
      resolveMediaModel: () => ({
        provider: {
          id: profile.id,
          name: 'test',
          baseUrl: profile.baseUrl,
          credentialId: profile.credentialId,
          enabled: true,
          modelConfigs: [],
        },
        model: {
          ...reviewedModel,
          upstreamModel,
          providerId: profile.id,
          mediaKind: 'image' as const,
          protocol: 'openai-images' as const,
        },
        adapterId: 'openai.images' as const,
        sizing: reviewed ? { sourceSizeContract: 'gpt-image-2-arbitrary-v1' as const } : {},
      }),
      credentialStore: { get: async () => 'synthetic' },
      readReferenceFile: async () => bytes,
      gateway: { generate: generateImageWithImage2, edit: generateImageEditWithImage2 },
      providerFetch: fetch,
    })
    const resolved = (id: string) => ({ ...reference(id), width: 1536, height: 864, size: bytes.byteLength })
    const prepare = service.prepare(
      { ...request, referenceImages: [handle('source')], mask: handle('mask') },
      { taskId: 'alias-preserve', resolvedReferences: [resolved('source')], resolvedMask: resolved('mask') },
    )
    if (!accepted) {
      await expect(prepare).rejects.toMatchObject({ code: 'image_size_unsupported' })
      expect(fetch).not.toHaveBeenCalled()
      return
    }
    const prepared = await prepare
    expect(prepared.resolvedRequest.editSizeOverride).toBe('1536x864')
    await service.execute(prepared)
    expect(fetch).toHaveBeenCalledTimes(1)
  },
)


describe('exact model semantic controls through production HTTP', () => {
  const arkModels = ['doubao-seedream-5-0-pro-260628', 'doubao-seedream-5-0-260128', 'doubao-seedream-5-0-lite-260128']
  it.each(arkModels)('%s compiles the same Chat and Canvas tier, ratio and reference bytes', async upstreamModel => {
    const sizing = resolveMainImageSizingCapabilities(seedreamCapabilities(upstreamModel), 'volcengine.ark-images', upstreamModel)
    expect(sizing.ok).toBe(true)
    if (!sizing.ok) throw new Error('Missing fixture contract')
    const options = buildImageSizeSelections(sizing.value)
    for (const tier of ['2k', '4k'] as const) {
      const selected = options.find(option => option.aspectRatio === '3:4' && option.resolutionTier === tier)!
      if (upstreamModel.includes('-pro-') && tier === '4k') { expect(selected.available).toBe(false); continue }
      expect(selected.available).toBe(true)
      const testProfile: ImageProviderProfile = { ...profile, adapterKind: 'volcengine-ark-images', modelConfigs: [{ ...profile.modelConfigs[0]!, upstreamModel, supportedSizes: [...sizing.value.supportedSizes], supportedQualities: [], supportedFormats: ['png', 'jpeg'], maxOutputCount: 1, capabilities: { textToImage: true, referenceImage: true, maskedEdit: false } }] }
      for (const surface of ['chat', 'workflow'] as const) {
        const fetch = vi.fn(async (_input, init) => {
          expect(String(_input)).toMatch(/\/api\/v3\/images\/generations$/u)
          expect(JSON.parse(String(init?.body))).toEqual({ model: upstreamModel, prompt: request.prompt, size: selected.size, output_format: 'png', image: [`data:image/png;base64,${png.toString('base64')}`] })
          return ok()
        })
        const service = new ImageProviderService({ readData: () => ({ imageProviderProfiles: [testProfile], imageArtifacts: [] }) as unknown as VideoToolData, credentialStore: { get: async () => 'synthetic-only' }, readReferenceFile: async () => png, gateway: { generate: generateImageWithImage2, edit: generateImageEditWithImage2 }, providerFetch: fetch })
        const prepared = await service.prepare({ ...request, size: selected.size!, parameterSelection: { aspectRatio: '3:4', resolutionTier: tier }, referenceImages: [handle('source')], origin: surface === 'chat' ? request.origin : { kind: 'workflow', workflowId: 'wf', nodeId: 'image', runId: 'run' } }, { taskId: `test-${surface}`, resolvedReferences: [reference('source')] })
        const result = await service.execute(prepared)
        expect(result.images).toHaveLength(1)
        expect(fetch).toHaveBeenCalledTimes(1)
      }
    }
  })
  it.each(['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'gpt-image-2.5-flare-2026-09-08', 'gpt-image-2.5-sunburst-2026-09-08'])('%s uses native JSON references and mask without fallback', async upstreamModel => {
    const testProfile: ImageProviderProfile = { ...profile, modelConfigs: [{ ...profile.modelConfigs[0]!, upstreamModel }] }
    for (const masked of [false, true]) {
      const fetch = vi.fn(async (_input, init) => {
        expect(String(_input)).toMatch(/\/v1\/images\/edits$/u)
        expect(init?.body).not.toBeInstanceOf(FormData)
        const body = JSON.parse(String(init?.body))
        expect(body).toMatchObject({ model: upstreamModel, size: '1536x2048', images: [{ image_url: `data:image/png;base64,${png.toString('base64')}` }] })
        if (masked) expect(body.mask).toEqual({ image_url: `data:image/png;base64,${png.toString('base64')}` })
        else expect(body).not.toHaveProperty('mask')
        return ok()
      })
      const service = new ImageProviderService({ readData: () => ({ imageProviderProfiles: [testProfile], imageArtifacts: [] }) as unknown as VideoToolData, credentialStore: { get: async () => 'synthetic-only' }, readReferenceFile: async () => png, gateway: { generate: generateImageWithImage2, edit: generateImageEditWithImage2 }, providerFetch: fetch })
      const prepared = await service.prepare({ ...request, referenceImages: [handle('source')], ...(masked ? { mask: handle('mask'), editSizeOverride: '1536x2048' } : {}) }, { taskId: 'json-test', resolvedReferences: [reference('source')], ...(masked ? { resolvedMask: reference('mask') } : {}) })
      await service.execute(prepared)
      expect(fetch).toHaveBeenCalledTimes(1)
    }
  })
})


it.each(['smart', '3:4'] as const)('Gemini native %s intent survives Main without deriving a ratio from virtual pixels', async aspectRatio => {
  for (const resolutionTier of ['2k', '4k'] as const) {
    const sizing = resolveMainImageSizingCapabilities({ supportedSizes: [...GOOGLE_GEMINI_IMAGE_INTENT_SIZES], defaultSize2k: '2048x1152', defaultSize4k: '3840x2160' }, 'google.gemini-images', 'gemini-3-pro-image-preview')
    if (!sizing.ok) throw new Error('Missing native fixture')
    const selection = buildImageSizeSelections(sizing.value).find(item => item.aspectRatio === aspectRatio && item.resolutionTier === resolutionTier)!
    const testProfile: ImageProviderProfile = { ...profile, adapterKind: 'google-gemini-images', modelConfigs: [{ ...profile.modelConfigs[0]!, upstreamModel: 'gemini-3-pro-image-preview', supportedSizes: [...sizing.value.supportedSizes], supportedQualities: [], supportedFormats: [], maxOutputCount: 1 }] }
    const fetch = vi.fn(async (_input, init) => {
      expect(String(_input)).toMatch(/\/v1beta\/models\/gemini-3-pro-image-preview:generateContent$/u)
      const body = JSON.parse(String(init?.body))
      expect(body.generationConfig.imageConfig).toEqual({ ...(aspectRatio === 'smart' ? {} : { aspectRatio }), imageSize: resolutionTier === '4k' ? '4K' : '2K' })
      expect(body).not.toHaveProperty('size')
      expect(body).not.toHaveProperty('quality')
      expect(body.contents[0].parts[1].inlineData.data).toBe(png.toString('base64'))
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png.toString('base64') } }] } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    })
    const service = new ImageProviderService({ readData: () => ({ imageProviderProfiles: [testProfile], imageArtifacts: [] }) as unknown as VideoToolData, credentialStore: { get: async () => 'synthetic-only' }, readReferenceFile: async () => png, gateway: { generate: generateImageWithImage2, edit: generateImageEditWithImage2 }, providerFetch: fetch })
    const input = { ...request, size: selection.size!, referenceImages: [handle('source')] }
    const prepared = await service.prepare({ ...input, parameterSelection: { aspectRatio, resolutionTier } }, { taskId: 'gemini-native', resolvedReferences: [reference('source')] })
    const result = await service.execute(prepared)
    expect(result.images).toHaveLength(1)
    expect(fetch).toHaveBeenCalledTimes(1)
  }
})
