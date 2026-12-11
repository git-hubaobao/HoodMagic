import { ReadableStream } from 'node:stream/web'

import type {
  ImageProviderProfile,
  MediaImageModelConfig,
  MediaProviderProfile,
  ResolvedImageReferenceInput,
} from '@hoodmagic/image-core'
import type { VideoToolData } from '@hoodmagic/storage'
import sharp from 'sharp'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
  createBoundedProviderFetch,
  type ImageProviderGateway,
  ImageProviderService,
  ImageProviderServiceError,
} from './imageProviderService'
import { toPublicImageTaskRequest } from './imageTaskCoordinatorContracts'

const profile: ImageProviderProfile = {
  id: 'profile-1',
  name: 'Images',
  adapterKind: 'openai-images-compatible',
  baseUrl: 'https://images.example',
  credentialId: 'credential-1',
  defaultModelConfigId: 'model-1',
  timeoutMs: 20_000,
  concurrency: 1,
  sendOutputFormat: false,
  sendResponseFormat: true,
  responseFormat: 'url',
  enabled: true,
  modelConfigs: [
    {
      id: 'model-1',
      label: 'Opaque',
      upstreamModel: 'vendor/custom-image-v7',
      enabled: true,
      capabilities: { textToImage: true, referenceImage: true, maskedEdit: true },
      supportedSizes: ['1024x1024', '1536x1024'],
      supportedQualities: ['auto', 'low', 'high'],
      supportedFormats: ['webp', 'png'],
      maxOutputCount: 2,
      maxReferenceImages: 2,
    },
  ],
}

const data = { imageProviderProfiles: [profile], imageArtifacts: [] } as unknown as VideoToolData
const gateway: ImageProviderGateway = {
  generate: vi.fn(async () => ({ images: [{ url: 'https://cdn/result.png' }], request: { model: 'x', size: 'x' } })),
  edit: vi.fn(async () => ({ images: [{ b64Json: 'abc' }], request: { model: 'x', size: 'x' } })),
}

let validPng: Buffer

beforeAll(async () => {
  validPng = await sharp({
    create: { width: 2, height: 2, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 0 } },
  })
    .png()
    .toBuffer()
})

const handle = (referenceId = 'staged-reference-1') => ({
  source: 'staged_file' as const,
  referenceId,
})

const resolvedReference = (referenceId = 'staged-reference-1'): ResolvedImageReferenceInput => ({
  source: 'staged_file',
  referenceId,
  name: `${referenceId}.png`,
  mimeType: 'image/png',
  size: validPng?.byteLength ?? 0,
  width: 2,
  height: 2,
  filePath: `C:\\private-staging\\${referenceId}.png`,
})

const createService = (overrides: Partial<ConstructorParameters<typeof ImageProviderService>[0]> = {}) =>
  new ImageProviderService({
    readData: async () => data,
    credentialStore: { get: vi.fn(async () => 'sk-secret') },
    readReferenceFile: vi.fn(async () => validPng),
    gateway,
    ...overrides,
  })

const request = {
  providerProfileId: 'profile-1',
  modelConfigId: 'model-1',
  prompt: 'A lighthouse',
  size: '1024x1024',
  quality: 'low' as const,
  outputFormat: 'png' as const,
  count: 1,
  origin: { kind: 'chat' as const, workspaceItemId: 'chat-1' },
}

const prepareText = (service: ImageProviderService, input = request, taskId = 'trusted-task-1') =>
  service.prepare(input, { taskId, resolvedReferences: [] })

describe('ImageProviderService preparation', () => {
  it.each([
    'http://images.example/v1',
    'https://user@images.example/v1',
    'https://images.example/v1?region=test',
    'https://images.example/v1#fragment',
    '',
    'not a URL',
  ])('rejects an unsafe persisted Base URL while creating an image connection snapshot: %s', (baseUrl) => {
    const model: MediaImageModelConfig = {
      id: 'model-1',
      providerId: 'profile-1',
      mediaKind: 'image',
      label: 'Image',
      upstreamModel: 'image-model',
      protocol: 'openai-images',
      enabled: true,
      capabilities: { textToImage: true, referenceImage: false, maskedEdit: false },
      supportedSizes: ['1024x1024'],
      supportedQualities: ['low'],
      supportedFormats: ['png'],
      maxOutputCount: 1,
      maxReferenceImages: 0,
    }
    const owner: MediaProviderProfile = {
      id: 'profile-1',
      name: 'Images',
      baseUrl,
      credentialId: 'credential-1',
      enabled: true,
      modelConfigs: [model],
    }

    expect(() => createService().createConnectionTestExecutionSnapshot(owner, model, 'credential')).toThrow(
      ImageProviderServiceError,
    )
  })

  it('uses the unified main-only resolver and rejects a hidden provider ownership mismatch', async () => {
    const model: MediaImageModelConfig = {
      id: 'model-1',
      providerId: 'profile-1',
      mediaKind: 'image',
      label: 'Opaque',
      upstreamModel: 'vendor/custom-image-v7',
      protocol: 'openai-images',
      enabled: true,
      capabilities: { textToImage: true, referenceImage: true, maskedEdit: true },
      supportedSizes: ['1024x1024'],
      supportedQualities: ['low'],
      supportedFormats: ['png'],
      maxOutputCount: 2,
      maxReferenceImages: 2,
    }
    const owner: MediaProviderProfile = {
      id: 'profile-1',
      name: 'Unified provider',
      baseUrl: 'https://images.example/v1',
      credentialId: 'credential-1',
      enabled: true,
      modelConfigs: [model],
    }
    const resolveMediaModel = vi.fn(async () => ({ provider: owner, model }))
    const service = createService({
      readData: async () => {
        throw new Error('legacy projection must not be read')
      },
      resolveMediaModel,
    })

    await expect(prepareText(service)).resolves.toMatchObject({
      resolvedRequest: {
        providerProfileId: owner.id,
        modelConfigId: model.id,
        upstreamModel: model.upstreamModel,
      },
      execution: { credentialId: owner.credentialId },
    })
    expect(resolveMediaModel).toHaveBeenCalledExactlyOnceWith(model.id, 'image')

    await expect(prepareText(service, { ...request, providerProfileId: 'forged-owner' })).rejects.toMatchObject({
      code: 'image_model_provider_mismatch',
    })
  })

  it('allows unified image generation requests to run for up to five minutes', async () => {
    const model: MediaImageModelConfig = {
      id: 'model-1',
      providerId: 'profile-1',
      mediaKind: 'image',
      label: 'GPT Image 2',
      upstreamModel: 'gpt-image-2',
      protocol: 'openai-images',
      enabled: true,
      capabilities: { textToImage: true, referenceImage: true, maskedEdit: true },
      supportedSizes: ['1024x1024'],
      supportedQualities: ['low'],
      supportedFormats: ['png'],
      maxOutputCount: 1,
      maxReferenceImages: 1,
    }
    const owner: MediaProviderProfile = {
      id: 'profile-1',
      name: 'Unified provider',
      baseUrl: 'https://images.example',
      credentialId: 'credential-1',
      enabled: true,
      modelConfigs: [model],
    }
    const service = createService({ resolveMediaModel: vi.fn(async () => ({ provider: owner, model })) })

    const prepared = await prepareText(service)

    expect(prepared.execution.timeoutMs).toBe(300_000)
  })

  it('uses a bounded internal execution override for packaged fixtures without changing the snapshot', async () => {
    const model: MediaImageModelConfig = {
      id: 'model-1',
      providerId: 'profile-1',
      mediaKind: 'image',
      label: 'GPT Image 2',
      upstreamModel: 'gpt-image-2',
      protocol: 'openai-images',
      enabled: true,
      capabilities: { textToImage: true, referenceImage: true, maskedEdit: true },
      supportedSizes: ['1024x1024'],
      supportedQualities: ['low'],
      supportedFormats: ['png'],
      maxOutputCount: 1,
      maxReferenceImages: 1,
    }
    const owner: MediaProviderProfile = {
      id: 'profile-1',
      name: 'Unified provider',
      baseUrl: 'https://images.example',
      credentialId: 'credential-1',
      enabled: true,
      modelConfigs: [model],
    }
    const generate = vi.fn(async () => ({
      images: [{ b64Json: 'abc' }],
      request: { model: 'gpt-image-2', size: '1024x1024' },
    }))
    const service = createService({
      resolveMediaModel: vi.fn(async () => ({ provider: owner, model })),
      unifiedRequestExecutionTimeoutMs: 30_000,
      gateway: { generate, edit: gateway.edit },
    })

    const prepared = await prepareText(service)
    expect(prepared.execution.timeoutMs).toBe(300_000)
    await service.execute(prepared)
    expect(generate).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ timeoutMs: 30_000 }))
  })

  it('resolves an opaque model and creates a stable non-secret fingerprint', async () => {
    const service = createService()
    const first = await prepareText(service, request, 'trusted-task-1')
    const second = await prepareText(service, request, 'trusted-task-2')

    expect(first.resolvedRequest.upstreamModel).toBe('vendor/custom-image-v7')
    expect(first.resolvedRequest.configurationFingerprint).toBe(second.resolvedRequest.configurationFingerprint)
    expect(first.task.id).toBe('trusted-task-1')
    expect(second.task.id).toBe('trusted-task-2')
    expect(JSON.stringify(first)).not.toContain('sk-secret')
  })

  it('fingerprints the profile and credential identity without including credential plaintext', async () => {
    const original = await prepareText(createService())
    const changedCredentialProfile = { ...profile, credentialId: 'credential-2' }
    const changedCredential = await createService({
      readData: async () => ({ ...data, imageProviderProfiles: [changedCredentialProfile] }) as VideoToolData,
    }).prepare(request, { taskId: 'trusted-task-2', resolvedReferences: [] })
    const changedIdProfile = { ...profile, id: 'profile-2' }
    const changedId = await createService({
      readData: async () => ({ ...data, imageProviderProfiles: [changedIdProfile] }) as VideoToolData,
    }).prepare({ ...request, providerProfileId: 'profile-2' }, { taskId: 'trusted-task-3', resolvedReferences: [] })

    expect(changedCredential.resolvedRequest.configurationFingerprint).not.toBe(
      original.resolvedRequest.configurationFingerprint,
    )
    expect(changedId.resolvedRequest.configurationFingerprint).not.toBe(
      original.resolvedRequest.configurationFingerprint,
    )
    expect(JSON.stringify([original, changedCredential, changedId])).not.toContain('sk-secret')
  })

  it.each([
    [{ ...data, imageProviderProfiles: [] }, 'image_provider_not_found'],
    [{ ...data, imageProviderProfiles: [{ ...profile, enabled: false }] }, 'image_provider_disabled'],
    [{ ...data, imageProviderProfiles: [{ ...profile, modelConfigs: [] }] }, 'image_model_not_found'],
    [
      {
        ...data,
        imageProviderProfiles: [{ ...profile, modelConfigs: [{ ...profile.modelConfigs[0]!, enabled: false }] }],
      },
      'image_model_disabled',
    ],
  ] as const)('rejects invalid provider/model ownership %#', async (nextData, code) => {
    const service = createService({ readData: async () => nextData as unknown as VideoToolData })
    await expect(prepareText(service)).rejects.toMatchObject({ code })
  })

  it('validates capabilities and configured limits before resolving credentials', async () => {
    const credentialStore = { get: vi.fn(async () => 'secret') }
    const service = createService({ credentialStore })
    await expect(prepareText(service, { ...request, count: 3 })).rejects.toMatchObject({
      code: 'image_output_count_unsupported',
    })
    await expect(prepareText(service, { ...request, size: '2048x2048' })).rejects.toMatchObject({
      code: 'image_size_unsupported',
    })
    expect(credentialStore.get).not.toHaveBeenCalled()
  })

  it('accepts exact ordered staged handles, rereads owned files, and persists only safe metadata', async () => {
    const readReferenceFile = vi.fn(async () => validPng)
    const service = createService({ readReferenceFile })
    const prepared = await service.prepare(
      { ...request, referenceImages: [handle('a'), handle('b')] },
      {
        taskId: 'trusted-edit-task',
        resolvedReferences: [resolvedReference('a'), resolvedReference('b')],
      },
    )

    expect(prepared.task.id).toBe('trusted-edit-task')
    expect(prepared.resolvedRequest.referenceImages?.map((item) => item.referenceId)).toEqual(['a', 'b'])
    expect(prepared.resolvedRequest.referenceImages?.[0]).toMatchObject({ bytes: validPng })
    expect(readReferenceFile).toHaveBeenNthCalledWith(1, 'C:\\private-staging\\a.png')
    expect(readReferenceFile).toHaveBeenNthCalledWith(2, 'C:\\private-staging\\b.png')
    expect(prepared.task.request.referenceImages).toEqual([
      expect.objectContaining({ source: 'staged_file', referenceId: 'a', name: 'a.png', size: validPng.byteLength }),
      expect.objectContaining({ source: 'staged_file', referenceId: 'b', name: 'b.png', size: validPng.byteLength }),
    ])
    expect(JSON.stringify(prepared.task.request)).not.toContain('private-staging')
    expect(JSON.stringify(prepared.task.request)).not.toContain('bytes')
  })

  it.each([
    ['missing', [handle('a')], []],
    ['extra', [handle('a')], [resolvedReference('a'), resolvedReference('b')]],
    ['reordered', [handle('a'), handle('b')], [resolvedReference('b'), resolvedReference('a')]],
    ['mismatched', [handle('a')], [resolvedReference('b')]],
    ['duplicated', [handle('a'), handle('a')], [resolvedReference('a'), resolvedReference('a')]],
  ] as const)('fails closed on %s resolved reference matching', async (_kind, publicHandles, resolvedReferences) => {
    const service = createService()
    await expect(
      service.prepare(
        { ...request, referenceImages: publicHandles },
        { taskId: 'trusted-edit-task', resolvedReferences },
      ),
    ).rejects.toMatchObject({ code: 'image_reference_resolution_mismatch' })
  })

  it('rejects public handle smuggling and mask presence/identity mismatches', async () => {
    const service = createService()
    await expect(
      service.prepare(
        {
          ...request,
          referenceImages: [{ ...handle('a'), filePath: 'C:\\forged\\a.png', size: 1 }],
        } as never,
        { taskId: 'trusted-edit-task', resolvedReferences: [resolvedReference('a')] },
      ),
    ).rejects.toMatchObject({ code: 'image_reference_handle_invalid' })
    await expect(
      service.prepare(
        { ...request, referenceImages: [handle('a')], mask: handle('mask') },
        { taskId: 'trusted-edit-task', resolvedReferences: [resolvedReference('a')] },
      ),
    ).rejects.toMatchObject({ code: 'image_mask_resolution_mismatch' })
    await expect(
      service.prepare(
        { ...request, referenceImages: [handle('a')], mask: handle('mask') },
        {
          taskId: 'trusted-edit-task',
          resolvedReferences: [resolvedReference('a')],
          resolvedMask: resolvedReference('other-mask'),
        },
      ),
    ).rejects.toMatchObject({ code: 'image_mask_resolution_mismatch' })
  })

  it('rejects truncated rereads and authoritative metadata mismatches before credential access', async () => {
    const credentialStore = { get: vi.fn(async () => 'secret') }
    const truncated = createService({
      credentialStore,
      readReferenceFile: vi.fn(async () => validPng.subarray(0, Math.floor(validPng.byteLength / 2))),
    })
    await expect(
      truncated.prepare(
        { ...request, referenceImages: [handle()] },
        { taskId: 'trusted-edit-task', resolvedReferences: [resolvedReference()] },
      ),
    ).rejects.toMatchObject({ code: 'image_reference_content_invalid' })

    const mismatch = createService({ credentialStore })
    await expect(
      mismatch.prepare(
        { ...request, referenceImages: [handle()] },
        {
          taskId: 'trusted-edit-task',
          resolvedReferences: [{ ...resolvedReference(), size: validPng.byteLength + 1 }],
        },
      ),
    ).rejects.toMatchObject({ code: 'image_reference_metadata_mismatch' })
    expect(credentialStore.get).not.toHaveBeenCalled()
  })

  it('requires a real PNG mask and normalizes an omitted mode to masked_edit', async () => {
    const jpeg = await sharp(validPng).jpeg().toBuffer()
    const fakeMask = createService({
      readReferenceFile: vi.fn(async (path) => (path.includes('mask') ? jpeg : validPng)),
    })
    await expect(
      fakeMask.prepare(
        { ...request, editSizeOverride: '1536x1024', referenceImages: [handle('reference')], mask: handle('mask') },
        {
          taskId: 'trusted-edit-task',
          resolvedReferences: [resolvedReference('reference')],
          resolvedMask: resolvedReference('mask'),
        },
      ),
    ).rejects.toMatchObject({ code: 'image_mask_mime_type_unsupported' })

    const service = createService()
    await expect(
      service.prepare(
        { ...request, editMode: 'reference', referenceImages: [handle('reference')], mask: handle('mask') },
        {
          taskId: 'trusted-edit-task',
          resolvedReferences: [resolvedReference('reference')],
          resolvedMask: resolvedReference('mask'),
        },
      ),
    ).rejects.toMatchObject({ code: 'image_mask_edit_mode_invalid' })

    const prepared = await service.prepare(
      { ...request, editSizeOverride: '1536x1024', referenceImages: [handle('reference')], mask: handle('mask') },
      {
        taskId: 'trusted-edit-task',
        resolvedReferences: [resolvedReference('reference')],
        resolvedMask: resolvedReference('mask'),
      },
    )
    expect(prepared.resolvedRequest.editMode).toBe('masked_edit')
    expect(prepared.task.request.editMode).toBe('masked_edit')
  })

  it('accepts a zero reference limit for text-only generation and connection planning', async () => {
    const textOnlyProfile: ImageProviderProfile = {
      ...profile,
      modelConfigs: [
        {
          ...profile.modelConfigs[0]!,
          capabilities: { textToImage: true, referenceImage: false, maskedEdit: false },
          maxReferenceImages: 0,
        },
      ],
    }
    const service = createService({
      readData: async () => ({ ...data, imageProviderProfiles: [textOnlyProfile] }) as VideoToolData,
    })

    await expect(prepareText(service)).resolves.toMatchObject({
      resolvedRequest: { prompt: 'A lighthouse' },
    })
    await expect(service.planConnectionTest('profile-1', 'model-1')).resolves.toMatchObject({
      billable: true,
      count: 1,
    })
    await expect(
      service.prepare(
        { ...request, referenceImages: [handle()] },
        { taskId: 'trusted-edit-task', resolvedReferences: [resolvedReference()] },
      ),
    ).rejects.toMatchObject({
      code: 'image_reference_count_unsupported',
    })
  })
})

describe('ImageProviderService execution', () => {
  it('reads the key only at execute time and maps generation flags/model verbatim', async () => {
    const credentialStore = { get: vi.fn(async () => 'sk-secret') }
    const generate = vi.fn(gateway.generate)
    const service = createService({ credentialStore, gateway: { ...gateway, generate } })
    const prepared = await prepareText(service)
    expect(credentialStore.get).not.toHaveBeenCalled()

    await service.execute(prepared)

    expect(credentialStore.get).toHaveBeenCalledWith('credential-1')
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'vendor/custom-image-v7',
        n: 1,
        outputFormat: undefined,
        responseFormat: 'url',
        provider: { baseUrl: 'https://images.example', apiKey: 'sk-secret' },
      }),
      expect.objectContaining({ timeoutMs: 20_000 }),
    )
  })

  it('maps multiple reference images and mask to the edit gateway', async () => {
    const edit = vi.fn(gateway.edit)
    const generate = vi.fn(gateway.generate)
    const service = createService({ gateway: { ...gateway, edit, generate } })
    const prepared = await service.prepare(
      { ...request, editSizeOverride: '1536x1024', referenceImages: [handle('a'), handle('b')], mask: handle('m') },
      {
        taskId: 'trusted-edit-task',
        resolvedReferences: [resolvedReference('a'), resolvedReference('b')],
        resolvedMask: resolvedReference('m'),
      },
    )
    await service.execute(prepared)
    expect(edit.mock.calls[0]?.[0]).toMatchObject({
      images: expect.any(Array),
      mask: expect.any(Object),
    })
    expect(edit.mock.calls[0]?.[0].images).toHaveLength(2)
    expect(edit.mock.calls[0]?.[0].size).toBe('1536x1024')
    expect(edit.mock.calls[0]?.[0].n).toBe(1)
    expect(generate).not.toHaveBeenCalled()
  })

  it('sends an explicit size override for a masked edit with the selected count', async () => {
    const edit = vi.fn(gateway.edit)
    const service = createService({ gateway: { ...gateway, edit } })
    const prepared = await service.prepare(
      {
        ...request,
        editSizeOverride: '1536x1024',
        referenceImages: [handle('source')],
        mask: handle('mask'),
      },
      {
        taskId: 'resized-masked-edit',
        resolvedReferences: [resolvedReference('source')],
        resolvedMask: resolvedReference('mask'),
      },
    )

    await service.execute(prepared)

    expect(edit.mock.calls[0]?.[0]).toMatchObject({ size: '1536x1024' })
    expect(edit.mock.calls[0]?.[0].n).toBe(1)
  })

  it('fails missing credentials and doubly sanitizes gateway errors', async () => {
    const missing = createService({ credentialStore: { get: vi.fn(async () => undefined) } })
    await expect(missing.execute(await prepareText(missing))).rejects.toMatchObject({
      code: 'image_credential_missing',
    })

    const service = createService({
      gateway: {
        ...gateway,
        generate: vi.fn(async () => {
          throw { message: 'Bearer sk-secret', apiKey: 'sk-secret', raw: { bytes: [1] } }
        }),
      },
    })
    const error = await service.execute(await prepareText(service)).catch((value) => value as ImageProviderServiceError)
    expect(JSON.stringify(error)).not.toContain('sk-secret')
    expect(JSON.stringify(error)).not.toContain('bytes')

    const serviceError = createService({
      gateway: {
        ...gateway,
        generate: vi.fn(async () => {
          throw new ImageProviderServiceError({
            code: 'image_provider_nested_error',
            message: 'Authorization: Bearer sk-secret',
          })
        }),
      },
    })
    const rebuilt = await serviceError.execute(await prepareText(serviceError)).catch((value) => value as Error)
    expect(rebuilt).toBeInstanceOf(ImageProviderServiceError)
    if (!(rebuilt instanceof Error)) throw new Error('Expected provider execution to fail')
    expect(rebuilt.message).not.toContain('sk-secret')
    expect(rebuilt.message).not.toContain('Authorization')
  })

  it.each(['image2_request_timeout', 'image2_request_aborted', 'image2_transport_error'] as const)(
    'preserves the stable Image2 wrapper code %s',
    async (code) => {
      const service = createService({
        gateway: {
          ...gateway,
          generate: vi.fn(async () => {
            throw { code, message: 'Image provider request failed.' }
          }),
        },
      })

      const error = await service.execute(await prepareText(service)).catch((value) => value)
      expect(error).toBeInstanceOf(ImageProviderServiceError)
      expect(error).toMatchObject({ code })
    },
  )

  it('plans a billable minimum request and refuses execution without explicit confirmation', async () => {
    const service = createService()
    const plan = await service.planConnectionTest('profile-1', 'model-1')
    expect(plan).toMatchObject({
      billable: true,
      prompt: 'HoodMagic API connection test: a plain green square.',
      count: 1,
      size: '1024x1024',
      quality: 'low',
      outputFormat: 'png',
    })
    await expect(service.executeConnectionTest(plan as never, { confirmed: false })).rejects.toMatchObject({
      code: 'connection_test_confirmation_required',
    })
  })

  it('bounds provider JSON before the adapter can call response.json()', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('1234'))
              controller.close()
            },
          }),
        ),
    )
    const bounded = createBoundedProviderFetch(fetchImpl, 3)
    await expect(bounded('https://images.example/v1/images/generations')).rejects.toMatchObject({
      code: 'image_provider_response_too_large',
    })
  })

  it('best-effort cancels a response whose declared length is over the bound', async () => {
    const cancel = vi.fn(() => new Promise<void>(() => undefined))
    const fetchImpl = vi.fn(
      async () =>
        ({
          status: 200,
          statusText: 'OK',
          headers: new Headers({ 'content-length': '4' }),
          body: { cancel },
        }) as unknown as Response,
    )
    const bounded = createBoundedProviderFetch(fetchImpl, 3)

    await expect(
      Promise.race([
        bounded('https://images.example/v1/images/generations'),
        new Promise((_, reject) => setTimeout(() => reject(new Error('declared overflow cancel stayed pending')), 25)),
      ]),
    ).rejects.toMatchObject({
      code: 'image_provider_response_too_large',
    })
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('keeps streaming-limit errors stable even when best-effort body cancellation fails', async () => {
    const cancel = vi.fn(async () => {
      throw new Error('cancel leaked C:\\private\\provider.json')
    })
    const releaseLock = vi.fn()
    const reader = {
      read: vi.fn(async () => ({ done: false as const, value: new Uint8Array([1, 2, 3, 4]) })),
      cancel,
      releaseLock,
    }
    const fetchImpl = vi.fn(
      async () =>
        ({
          status: 200,
          statusText: 'OK',
          headers: new Headers(),
          body: { getReader: () => reader },
        }) as unknown as Response,
    )
    const bounded = createBoundedProviderFetch(fetchImpl, 3)

    const error = await bounded('https://images.example/v1/images/generations').catch((value) => value)
    expect(error).toMatchObject({ code: 'image_provider_response_too_large' })
    expect(JSON.stringify(error)).not.toContain('private')
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(releaseLock).toHaveBeenCalledTimes(1)
  })

  it('does not await a stuck stream-overflow cancellation', async () => {
    const cancel = vi.fn(() => new Promise<void>(() => undefined))
    const releaseLock = vi.fn()
    const reader = {
      read: vi.fn(async () => ({ done: false as const, value: new Uint8Array([1, 2, 3, 4]) })),
      cancel,
      releaseLock,
    }
    const bounded = createBoundedProviderFetch(
      vi.fn(
        async () =>
          ({
            status: 200,
            statusText: 'OK',
            headers: new Headers(),
            body: { getReader: () => reader },
          }) as unknown as Response,
      ),
      3,
    )

    await expect(
      Promise.race([
        bounded('https://images.example/v1/images/generations'),
        new Promise((_, reject) => setTimeout(() => reject(new Error('stream overflow cancel stayed pending')), 25)),
      ]),
    ).rejects.toMatchObject({ code: 'image_provider_response_too_large' })
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(releaseLock).toHaveBeenCalledTimes(1)
  })

  it('best-effort cancels and rebuilds response stream abort errors', async () => {
    const cancel = vi.fn(() => new Promise<void>(() => undefined))
    const releaseLock = vi.fn()
    const reader = {
      read: vi.fn(async () => {
        throw new DOMException('Bearer sk-stream-secret C:\\private\\body', 'AbortError')
      }),
      cancel,
      releaseLock,
    }
    const fetchImpl = vi.fn(
      async () =>
        ({
          status: 200,
          statusText: 'OK',
          headers: new Headers(),
          body: { getReader: () => reader },
        }) as unknown as Response,
    )
    const bounded = createBoundedProviderFetch(fetchImpl, 3)

    const error = await Promise.race([
      bounded('https://images.example/v1/images/generations'),
      new Promise((_, reject) => setTimeout(() => reject(new Error('read-error cancel stayed pending')), 25)),
    ]).catch((value) => value)
    expect(error).toMatchObject({ code: 'image_provider_response_read_failed' })
    expect(JSON.stringify(error)).not.toContain('sk-stream-secret')
    expect(JSON.stringify(error)).not.toContain('private')
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(releaseLock).toHaveBeenCalledTimes(1)
  })
})

describe('mask preserve-source re-preparation', () => {
  it('keeps a persisted Image-2 arbitrary source size and unchanged fingerprint while enforcing bytes and explicit intent', async () => {
    const bytes = await sharp({
      create: { width: 1280, height: 720, channels: 4, background: { r: 20, g: 30, b: 40, alpha: 0 } },
    })
      .png()
      .toBuffer()
    const model: MediaImageModelConfig = {
      id: 'model-1',
      providerId: 'profile-1',
      mediaKind: 'image',
      label: 'Image-2',
      upstreamModel: 'gpt-image-2',
      protocol: 'openai-images',
      enabled: true,
      capabilities: { textToImage: true, referenceImage: true, maskedEdit: true },
      supportedSizes: ['1024x1024'],
      supportedQualities: ['low'],
      supportedFormats: ['png'],
      maxOutputCount: 1,
      maxReferenceImages: 1,
    }
    const owner: MediaProviderProfile = {
      id: 'profile-1',
      name: 'Fixture',
      baseUrl: 'https://images.example',
      credentialId: 'credential-1',
      enabled: true,
      modelConfigs: [model],
    }
    const create = (sourceSizeContract?: 'gpt-image-2-arbitrary-v1') =>
      createService({
        resolveMediaModel: async () => ({
          provider: owner,
          model,
          ...(sourceSizeContract ? { sizing: { sourceSizeContract } } : {}),
        }),
        readReferenceFile: async () => bytes,
      })
    const source = { ...resolvedReference('source'), width: 1280, height: 720, size: bytes.length }
    const mask = { ...source, referenceId: 'mask', filePath: 'mask.png' }
    const context = { taskId: 'preserved-mask', resolvedReferences: [source], resolvedMask: mask }
    const original = { ...request, referenceImages: [handle('source')], mask: handle('mask') }
    const service = create('gpt-image-2-arbitrary-v1')
    const first = await service.prepare(original, context)
    expect(first.resolvedRequest.editSizeOverride).toBe('1280x720')
    const persisted = JSON.parse(JSON.stringify(first.task))
    const publicRequest = toPublicImageTaskRequest(persisted)
    const second = await service.prepare(publicRequest, context)
    expect(second.resolvedRequest).toEqual(first.resolvedRequest)
    expect(second.resolvedRequest.configurationFingerprint).toBe(first.resolvedRequest.configurationFingerprint)
    await expect(create().prepare(publicRequest, context)).rejects.toMatchObject({ code: 'image_size_unsupported' })
    await expect(service.prepare({ ...publicRequest, editSizeOverride: '1280x768' }, context)).rejects.toMatchObject({
      code: 'image_size_unsupported',
    })
    const { mask: _mask, ...unmaskedRequest } = publicRequest
    await expect(
      service.prepare(
        { ...unmaskedRequest, editMode: 'reference' },
        { taskId: context.taskId, resolvedReferences: [source] },
      ),
    ).rejects.toMatchObject({ code: 'image_edit_size_override_invalid' })
    await expect(
      service.prepare(
        { ...publicRequest, editSizeOverride: '1280x768' },
        { ...context, resolvedReferences: [{ ...source, height: 768 }] },
      ),
    ).rejects.toMatchObject({ code: 'image_reference_metadata_mismatch' })
    await expect(
      service.prepare({ ...publicRequest, parameterSelection: { aspectRatio: '1:1', resolutionTier: '2k' } }, context),
    ).rejects.toMatchObject({ code: 'image_parameter_selection_invalid' })
    const explicit = await service.prepare({ ...original, editSizeOverride: '1024x1024' }, context)
    expect(
      (await service.prepare(toPublicImageTaskRequest(JSON.parse(JSON.stringify(explicit.task))), context))
        .resolvedRequest.editSizeOverride,
    ).toBe('1024x1024')
  })
})

describe('official async image account scope', () => {
  it('binds an accepted image task to the actual credential, even when its reference stays unchanged', async () => {
    let key = 'first-account-secret'
    const nativeProfile = { ...profile, adapterKind: 'kling-images' as const, baseUrl: 'https://api-beijing.klingai.com', modelConfigs: [{ ...profile.modelConfigs[0]!, upstreamModel: 'kling-v3' }] }
    const providerFetch = vi.fn()
    const service = createService({ readData: async () => ({ ...data, imageProviderProfiles: [nativeProfile] }), credentialStore: { get: async () => key }, providerFetch })
    const first = await service.prepare(request, { taskId: 'scope-task', resolvedReferences: [] })
    expect(JSON.stringify(first.task)).not.toContain(key)
    expect(first.execution.credentialScope).toMatch(/^[a-f0-9]{64}$/)
    key = 'second-account-secret'
    const second = await service.prepare(request, { taskId: 'scope-task', resolvedReferences: [] })
    expect(second.resolvedRequest.configurationFingerprint).not.toBe(first.resolvedRequest.configurationFingerprint)
    await expect(service.execute(first, { resumeTask: { providerTaskId: 'known-remote', operation: 'kling-image-generation' } })).rejects.toMatchObject({ code: 'image_task_configuration_changed' })
    expect(providerFetch).not.toHaveBeenCalled()
  })
})
