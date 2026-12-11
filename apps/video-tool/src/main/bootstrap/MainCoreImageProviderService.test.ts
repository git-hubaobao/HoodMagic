import {
  type CreateImageTaskRequest,
  GPT_IMAGE_PRODUCT_SIZES,
  type ImageTaskRuntimeBindingSnapshot,
} from '@hoodmagic/image-core'
import type { ProviderFetch } from '@hoodmagic/provider-adapters'
import { describe, expect, it, vi } from 'vitest'
import { mkdir, writeFile, unlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import sharp from 'sharp'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../media/mediaConfigurationV5Service'
import { freezeImageOutputContractForPersistence, imageOutputWarnings } from '../images/imageOutputContract'
import { cloneImageTask, toPublicImageTaskRequest } from '../images/imageTaskCoordinatorContracts'
import { createMainCoreImageProviderService } from './MainCoreImageProviderService'
import { imageCapabilityFingerprint } from './MainCoreRuntimeSupport'

const runtimeBinding: MainOnlyResolvedProviderRuntimeBinding = {
  modelConfigId: 'image-model-1',
  providerProfileId: 'profile-1',
  providerConnectionId: 'connection-1',
  adapterId: 'openai.images',
  contractVersion: 1,
  mediaKind: 'image',
  upstreamModel: 'gpt-image-1',
  endpointSchemaId: 'endpoint.openai-compatible.v1',
  endpointConfig: { baseUrl: 'https://images.example.test/v1' },
  credentials: { apiKey: 'provider-secret' },
  capabilitySchemaId: 'capability.openai.images.v1',
  capabilityValues: {
    textToImage: true,
    referenceImage: true,
    maskedEdit: true,
    supportedSizes: ['1024x1024', '1536x2048'],
    defaultSize2k: '1024x1024',
  },
}

const runtimeSnapshot = (binding: MainOnlyResolvedProviderRuntimeBinding): ImageTaskRuntimeBindingSnapshot => ({
  providerProfileId: binding.providerProfileId,
  modelConfigId: binding.modelConfigId,
  providerConnectionId: binding.providerConnectionId,
  adapterId: binding.adapterId as ImageTaskRuntimeBindingSnapshot['adapterId'],
  contractVersion: 1,
  upstreamModel: binding.upstreamModel,
  capabilityFingerprint: imageCapabilityFingerprint(binding.capabilitySchemaId, binding.capabilityValues),
})

const request: CreateImageTaskRequest = {
  providerProfileId: 'profile-1',
  modelConfigId: 'image-model-1',
  runtimeBinding: runtimeSnapshot(runtimeBinding),
  prompt: 'A lantern in a snowy forest',
  size: '1024x1024',
  quality: 'auto',
  outputFormat: 'png',
  count: 1,
  origin: { kind: 'workflow', workflowId: 'workflow-1', nodeId: 'node-1', runId: 'run-1' },
}

describe('createMainCoreImageProviderService', () => {
  it.each(['chat', 'workflow'] as const)('uploads Seedream references in Main before one %s generation submission', async kind => {
    const binding: MainOnlyResolvedProviderRuntimeBinding = {
      ...runtimeBinding, providerDefinitionId: 'third-party-compatible', adapterId: 'volcengine.ark-images', upstreamModel: 'doubao-seedream-5-0-260128',
      endpointConfig: { baseUrl: 'https://gateway.example/proxy/v1' }, capabilitySchemaId: 'capability.volcengine.ark-images.v1',
      capabilityValues: { textToImage: true, referenceImage: true, maskedEdit: false, supportedSizes: ['2048x2048'] },
    }
    const png = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#ff0000' } }).png().toBuffer()
    const directory = resolve(process.cwd(), '../../tmp/third-party-image-binding-test')
    await mkdir(directory, { recursive: true })
    const filePath = resolve(directory, `${kind}.png`)
    await writeFile(filePath, png)
    const uploadReferenceImages = vi.fn(async references => {
      expect(Buffer.from(references[0].bytes)).toEqual(png)
      return ['https://cdn.example.com/verified.png']
    })
    const fetch = vi.fn(async (input, init) => {
      expect(uploadReferenceImages).toHaveBeenCalledTimes(1)
      expect(String(input)).toBe('https://gateway.example/proxy/v1/images/generations')
      expect(JSON.parse(String(init?.body)).image).toEqual(['https://cdn.example.com/verified.png'])
      return Response.json({ data: [{ b64_json: png.toString('base64') }] })
    })
    const service = createMainCoreImageProviderService({ dataStore: { read: vi.fn() }, credentialStore: {} as never, resolveRuntimeBinding: async () => binding, providerFetch: fetch, uploadReferenceImages })
    const prepared = await service.prepare({ ...request, runtimeBinding: runtimeSnapshot(binding), size: '2048x2048', referenceImages: [{ source: 'staged_file', referenceId: 'reference-1' }], origin: kind === 'chat' ? { kind: 'chat', workspaceItemId: 'workspace-1' } : request.origin }, { taskId: `third-party-seedream-${kind}`, resolvedReferences: [{ source: 'staged_file', referenceId: 'reference-1', name: 'private.png', mimeType: 'image/png', size: png.length, width: 1, height: 1, bytes: png, filePath }] })
    await service.execute(prepared)
    expect(fetch).toHaveBeenCalledTimes(1)
    await unlink(filePath)
  })
  it.each(['chat', 'workflow'] as const)('executes third-party native Gemini for %s with the frozen Main transport and native size contract', async kind => {
    const binding: MainOnlyResolvedProviderRuntimeBinding = {
      ...runtimeBinding, providerDefinitionId: 'third-party-compatible', adapterId: 'google.gemini-images', upstreamModel: 'gemini-3-pro-image-preview',
      endpointConfig: { baseUrl: 'https://gateway.example/proxy/v1' }, capabilitySchemaId: 'capability.google.gemini-images.v1',
      capabilityValues: { textToImage: true, referenceImage: true, maskedEdit: false, supportedSizes: ['1792x2400'], defaultSize2k: '1792x2400' },
    }
    const fetch = vi.fn(async (input, init) => {
      expect(String(input)).toBe('https://gateway.example/proxy/v1beta/models/gemini-3-pro-image-preview:generateContent')
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer provider-secret')
      expect(new Headers(init?.headers).has('x-goog-api-key')).toBe(false)
      expect(JSON.parse(String(init?.body)).generationConfig.imageConfig).toEqual({ aspectRatio: '3:4', imageSize: '2K' })
      return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNGQAAAAASUVORK5CYII=' } }] } }] })
    })
    const service = createMainCoreImageProviderService({ dataStore: { read: vi.fn() }, credentialStore: {} as never, resolveRuntimeBinding: async () => binding, providerFetch: fetch })
    const prepared = await service.prepare({ ...request, runtimeBinding: runtimeSnapshot(binding), size: '1792x2400', parameterSelection: { aspectRatio: '3:4', resolutionTier: '2k' }, origin: kind === 'chat' ? { kind: 'chat', workspaceItemId: 'workspace-1' } : request.origin }, { taskId: `third-party-${kind}`, resolvedReferences: [] })
    expect(prepared.execution.thirdPartyProtocol).toBe('gemini-generate-content')
    expect(freezeImageOutputContractForPersistence(prepared.task)).toMatchObject({ kind: 'native_ratio_tier', aspectRatio: '3:4', resolutionTier: '2k' })
    await service.execute(prepared)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(cloneImageTask(prepared.task))).not.toContain('provider-secret')
  })
  it.each(['chat', 'workflow'] as const)(
    'freezes a native Google binding for %s through storage and execution preparation',
    async (kind) => {
      const binding: MainOnlyResolvedProviderRuntimeBinding = {
        ...runtimeBinding,
        adapterId: 'google.gemini-images',
        upstreamModel: 'gemini-3-pro-image-preview',
        endpointSchemaId: 'endpoint.google-gemini.v1',
        endpointConfig: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta' },
        capabilitySchemaId: 'capability.google.gemini-images.v1',
        capabilityValues: {
          textToImage: true,
          referenceImage: true,
          maskedEdit: false,
          supportedSizes: ['1792x2400'],
          defaultSize2k: '1792x2400',
        },
      }
      const resolver = vi.fn(async () => binding)
      const service = createMainCoreImageProviderService({
        dataStore: { read: vi.fn() },
        credentialStore: {} as never,
        resolveRuntimeBinding: resolver,
      })
      const { runtimeBinding: _oldSnapshot, ...withoutSnapshot } = request
      const input: CreateImageTaskRequest = {
        ...withoutSnapshot,
        size: '1792x2400',
        parameterSelection: { aspectRatio: '3:4', resolutionTier: '2k' },
        origin: kind === 'chat' ? { kind: 'chat', workspaceItemId: 'workspace-1' } : request.origin,
        ...(kind === 'workflow' ? { runtimeBinding: runtimeSnapshot(binding) } : {}),
      }
      const prepared = await service.prepare(input, { taskId: `google-${kind}`, resolvedReferences: [] })
      expect(resolver).toHaveBeenCalledTimes(1)
      expect(prepared.task.request.runtimeBinding).toEqual(runtimeSnapshot(binding))
      expect(Object.isFrozen(prepared.task.request.runtimeBinding)).toBe(true)
      // cloneImageTask invokes the production storage sanitizer, including during coordinator.create.
      const persisted = cloneImageTask(JSON.parse(JSON.stringify(prepared.task)))
      expect(persisted.request.runtimeBinding).toEqual(runtimeSnapshot(binding))
      const executionRequest = toPublicImageTaskRequest(persisted)
      expect(executionRequest.runtimeBinding).toEqual(runtimeSnapshot(binding))
      const execution = await service.prepare(executionRequest, { taskId: persisted.id, resolvedReferences: [] })
      expect(execution.execution.adapterId).toBe('google.gemini-images')
      const contract = freezeImageOutputContractForPersistence(persisted)
      expect(contract).toMatchObject({ kind: 'native_ratio_tier', aspectRatio: '3:4', resolutionTier: '2k' })
      expect(imageOutputWarnings(contract, { width: 1792, height: 2400, mimeType: 'image/png' }, 0)).toEqual([])
      expect(JSON.stringify(persisted)).not.toContain('provider-secret')
      expect(JSON.stringify(persisted)).not.toContain('generativelanguage.googleapis.com')
      await expect(
        service.prepare(
          { ...executionRequest, runtimeBinding: { ...executionRequest.runtimeBinding!, adapterId: 'openai.images' } },
          { taskId: persisted.id, resolvedReferences: [] },
        ),
      ).rejects.toMatchObject({ code: 'model_runtime_binding_changed' })
    },
  )
  it('accepts the reviewed 2160 square and rejects nonpreset legacy squares for the current official preset', async () => {
    const binding = {
      ...runtimeBinding,
      endpointConfig: { baseUrl: 'https://api.openai.com/v1' },
      capabilityValues: { ...runtimeBinding.capabilityValues, supportedSizes: [...GPT_IMAGE_PRODUCT_SIZES] },
    }
    const fetch = vi.fn()
    const service = createMainCoreImageProviderService({
      dataStore: { read: vi.fn() },
      credentialStore: {} as never,
      resolveRuntimeBinding: async () => binding,
      providerFetch: fetch,
    })
    const prepared = await service.prepare(
      {
        ...request,
        runtimeBinding: runtimeSnapshot(binding),
        size: '2160x2160',
        parameterSelection: { aspectRatio: '1:1', resolutionTier: '4k' },
      },
      { taskId: 'reviewed-official-square', resolvedReferences: [] },
    )
    expect(prepared.resolvedRequest.size).toBe('2160x2160')
    await expect(
      service.prepare(
        { ...request, runtimeBinding: runtimeSnapshot(binding), size: '3840x3840' },
        { taskId: 'rejected-official-size', resolvedReferences: [] },
      ),
    ).rejects.toMatchObject({ code: 'image_size_unsupported' })
    expect(fetch).not.toHaveBeenCalled()
  })
  it('uses only the injected V5 resolver and retains the safe binding on the prepared durable task', async () => {
    const resolveRuntimeBinding = vi.fn(async () => runtimeBinding)
    const service = createMainCoreImageProviderService({
      dataStore: { read: vi.fn() },
      credentialStore: {} as never,
      resolveRuntimeBinding,
    })

    const prepared = await service.prepare(request, { taskId: 'task-1', resolvedReferences: [] })

    expect(resolveRuntimeBinding).toHaveBeenCalledWith('image-model-1')
    expect(prepared.task.request.runtimeBinding).toEqual(request.runtimeBinding)
    expect(prepared.resolvedRequest.runtimeBinding).toEqual(request.runtimeBinding)
    const serialized = JSON.stringify(prepared.task)
    expect(serialized).not.toContain('provider-secret')
    expect(serialized).not.toContain('https://images.example.test')
    expect(serialized).not.toContain('credentialBindingId')
  })

  it('accepts reviewed Canvas image-2 dimensions while rejecting sizes outside that contract', async () => {
    const service = createMainCoreImageProviderService({
      dataStore: { read: vi.fn() },
      credentialStore: {} as never,
      resolveRuntimeBinding: vi.fn(async () => runtimeBinding),
    })

    const prepared = await service.prepare(
      { ...request, size: '1536x2048' },
      { taskId: 'task-reviewed-size', resolvedReferences: [] },
    )

    expect(prepared.resolvedRequest.size).toBe('1536x2048')
    await expect(
      service.prepare({ ...request, size: '999x999' }, { taskId: 'task-unsupported-size', resolvedReferences: [] }),
    ).rejects.toMatchObject({ code: 'image_size_unsupported' })
  })

  it.each([
    {
      adapterId: 'minimax.images' as const,
      endpoint: 'https://api.minimax.cn/v1/image_generation',
      response: { base_resp: { status_code: 0 }, data: { image_urls: ['https://cdn.example.test/image.png'] } },
      expected: {
        width: 1280,
        height: 720,
        n: 2,
      },
      maxOutputCount: 9,
      formats: [],
    },
    {
      adapterId: 'volcengine.ark-images' as const,
      endpoint: 'https://ark.cn-beijing.volces.com/api/v3/images/generations',
      response: { data: [{ url: 'https://cdn.example.test/image.png' }] },
      expected: { size: '1024x1024', output_format: 'jpeg' },
      maxOutputCount: 1,
      formats: ['png', 'jpeg'],
    },
  ])(
    'projects and dispatches the exact $adapterId text-to-image contract without OpenAI edit capabilities',
    async ({ adapterId, endpoint, response, expected, maxOutputCount, formats }) => {
      const binding: MainOnlyResolvedProviderRuntimeBinding = {
        ...runtimeBinding,
        adapterId,
        endpointSchemaId: adapterId === 'minimax.images' ? 'endpoint.minimax-h3.v1' : 'endpoint.volcengine-seedance-url.v1',
        upstreamModel: adapterId === 'minimax.images' ? 'image-01' : 'doubao-seedream-5-0-pro-260628',
        endpointConfig: {
          baseUrl: adapterId === 'minimax.images' ? 'https://api.minimax.cn' : 'https://ark.cn-beijing.volces.com',
        },
        capabilityValues: {
          textToImage: true,
          referenceImage: true,
          maskedEdit: true,
          supportedSizes: [adapterId === 'minimax.images' ? '1280x720' : '1024x1024'],
        },
      }
      const calls: Array<[RequestInfo | URL, RequestInit | undefined]> = []
      const providerFetch: ProviderFetch = async (input, init) => {
        calls.push([input, init])
        return new Response(JSON.stringify(response), {
          headers: { 'Content-Type': 'application/json' },
        })
      }
      const service = createMainCoreImageProviderService({
        dataStore: { read: vi.fn() },
        credentialStore: {} as never,
        resolveRuntimeBinding: vi.fn(async () => binding),
        providerFetch,
      })
      const nativeRequest: CreateImageTaskRequest = {
        ...request,
        runtimeBinding: runtimeSnapshot(binding),
        size: adapterId === 'minimax.images' ? '1280x720' : '1024x1024',
        quality: 'auto',
        // This is a persisted generic request field. MiniMax does not expose
        // a caller-selectable output encoding, so Main must ignore it rather
        // than reject or send it.
        outputFormat: adapterId === 'minimax.images' ? 'webp' : 'jpeg',
        count: adapterId === 'minimax.images' ? 2 : 1,
      }

      const prepared = await service.prepare(nativeRequest, { taskId: `task-${adapterId}`, resolvedReferences: [] })

      expect(prepared.execution.adapterId).toBe(adapterId)
      expect(prepared.resolvedRequest.runtimeBinding).toEqual(nativeRequest.runtimeBinding)
      expect(prepared.resolvedRequest).not.toHaveProperty('referenceImages')
      await service.execute(prepared)
      expect(calls).toHaveLength(1)
      const call = calls[0]
      if (!call) throw new Error('Expected a provider request.')
      expect(String(call[0])).toBe(endpoint)
      expect(JSON.parse(String(call[1]?.body))).toMatchObject({
        model: binding.upstreamModel,
        prompt: request.prompt,
        ...expected,
      })
      if (adapterId === 'minimax.images') {
        expect(JSON.parse(String(call[1]?.body))).not.toHaveProperty('output_format')
        expect(JSON.parse(String(call[1]?.body))).not.toHaveProperty('aspect_ratio')
      }
      expect(maxOutputCount).toBe(adapterId === 'minimax.images' ? 9 : 1)
      expect(formats).toEqual(adapterId === 'minimax.images' ? [] : ['png', 'jpeg'])
    },
  )

  it('rejects a mismatched immutable binding before any provider request', async () => {
    const providerFetch = vi.fn()
    const service = createMainCoreImageProviderService({
      dataStore: { read: vi.fn() },
      credentialStore: {} as never,
      resolveRuntimeBinding: vi.fn(async () => runtimeBinding),
      providerFetch,
    })

    await expect(
      service.prepare(
        {
          ...request,
          runtimeBinding: { ...runtimeSnapshot(runtimeBinding), upstreamModel: 'changed-upstream-model' },
        },
        { taskId: 'task-mismatched', resolvedReferences: [] },
      ),
    ).rejects.toMatchObject({ code: 'model_runtime_binding_changed' })
    expect(providerFetch).not.toHaveBeenCalled()
  })
})
