import { describe, expect, it } from 'vitest'

import type {
  CreateImageTaskRequest,
  ImageReferenceDescriptor,
  StagedImageReferenceHandle,
  StagedImageReferencePublicDto,
} from './imageTask'
import {
  toImageArtifactPublicDto,
  upsertImageArtifactPromotion,
  type ImageArtifact,
  type ImageArtifactPublicDto,
  type MediaProviderProfile,
  type MediaProviderProfilePublicDto,
  type ImageProviderProfile,
  type ImageProviderProfilePublicDto,
} from './types'

const rendererRequest: CreateImageTaskRequest = {
  providerProfileId: 'image-provider-1',
  modelConfigId: 'image-model-1',
  prompt: 'A paper-cut forest',
  size: '1024x1024',
  quality: 'high',
  outputFormat: 'png',
  count: 1,
  origin: { kind: 'chat', workspaceItemId: 'conversation-1' },
}

const providerProfile: ImageProviderProfile = {
  id: 'image-provider-1',
  name: 'OpenAI-compatible Images',
  adapterKind: 'openai-images-compatible',
  baseUrl: 'https://images.example',
  credentialId: 'credential-1',
  defaultModelConfigId: 'image-model-1',
  modelConfigs: [
    {
      id: 'image-model-1',
      label: 'Custom Image',
      upstreamModel: 'vendor/custom-image-v7',
      enabled: true,
      capabilities: { textToImage: true, referenceImage: true, maskedEdit: true },
      supportedSizes: ['1024x1024'],
      supportedQualities: ['high'],
      supportedFormats: ['png'],
      maxOutputCount: 4,
      maxReferenceImages: 8,
    },
  ],
  timeoutMs: 120_000,
  concurrency: 1,
  sendOutputFormat: true,
  sendResponseFormat: true,
  responseFormat: 'url',
  enabled: true,
}

const artifact: ImageArtifact = {
  id: 'artifact-1',
  taskId: 'task-1',
  outputId: '89f551c9-9504-44f8-a7c9-dd1bcf3ebf71',
  outputIndex: 0,
  filePath: 'C:\\user-data\\images\\artifact-1.png',
  fileUrl: 'file:///C:/user-data/images/artifact-1.png',
  mimeType: 'image/png',
  sizeBytes: 1024,
  source: 'provider_url',
  contentHash: '4b6f16f22e3f0abdd40aa3fe26b7402e56f4296f7e0ab71d5699a4bfcc75e442',
  contentIdentity: 'sha256:4b6f16f22e3f0abdd40aa3fe26b7402e56f4296f7e0ab71d5699a4bfcc75e442',
  revisedPrompt: 'Output zero revised prompt',
  promotions: [
    {
      contentHash: '4b6f16f22e3f0abdd40aa3fe26b7402e56f4296f7e0ab71d5699a4bfcc75e442',
      targetKey: 'seedance_asset:hoodmagic:video-provider-1',
      targetKind: 'seedance_asset',
      status: 'ready',
      objectKey: 'generated/artifact-1.png',
      publicUrl: 'https://cdn.example/generated/artifact-1.png',
      seedanceAssetId: 'asset-1',
      error: 'internal upload trace: credential-slot-3',
      cleanupRequired: true,
      userMessage: '素材已就绪',
      updatedAt: '2026-07-17T00:00:00.000Z',
    },
  ],
  createdAt: '2026-07-17T00:00:00.000Z',
}

describe('image provider contracts', () => {
  it('allows one media provider to contain distinct image and video models', () => {
    const provider: MediaProviderProfile = {
      id: 'provider-1',
      name: 'Unified relay',
      baseUrl: 'https://relay.example.test/v1',
      credentialId: 'credential-1',
      enabled: true,
      modelConfigs: [
        {
          id: 'image-model-1',
          providerId: 'provider-1',
          mediaKind: 'image',
          label: 'Image One',
          upstreamModel: 'gpt-image-2',
          protocol: 'openai-images',
          enabled: true,
          capabilities: { textToImage: true, referenceImage: true, maskedEdit: true },
          supportedSizes: ['1024x1024'],
          supportedQualities: ['high'],
          supportedFormats: ['png'],
          maxOutputCount: 1,
          maxReferenceImages: 1,
        },
        {
          id: 'video-model-1',
          providerId: 'provider-1',
          mediaKind: 'video',
          label: 'Video One',
          upstreamModel: 'seedance-1.5',
          protocol: 'volcengine-seedance',
          enabled: true,
          capabilities: {
            supportedResolutions: ['720p'],
            supportedRatios: ['16:9'],
            durationMin: 3,
            durationMax: 8,
            supportsAudio: true,
            supportsWebSearch: false,
            supportsLastFrame: true,
          },
        },
      ],
    }

    const publicProvider: MediaProviderProfilePublicDto = {
      id: provider.id,
      name: provider.name,
      baseUrl: provider.baseUrl,
      enabled: provider.enabled,
      modelConfigs: provider.modelConfigs,
      hasApiKey: true,
    }

    expect(publicProvider.modelConfigs.map((model) => model.mediaKind)).toEqual(['image', 'video'])
    expect(publicProvider).not.toHaveProperty('credentialId')
  })

  it('uses pathless staged handles in Renderer requests and pathless expiring public staging DTOs', () => {
    const handle: StagedImageReferenceHandle = {
      source: 'staged_file',
      referenceId: '11111111-1111-4111-8111-111111111111',
    }
    const staged: StagedImageReferencePublicDto = {
      ...handle,
      name: 'reference.png',
      mimeType: 'image/png',
      size: 128,
      width: 2,
      height: 2,
      expiresAt: '2026-07-17T00:30:00.000Z',
    }
    const requestWithReferences: CreateImageTaskRequest = {
      ...rendererRequest,
      referenceImages: [handle],
      mask: handle,
    }

    expect(requestWithReferences.referenceImages?.[0]).toEqual(handle)
    expect(Object.keys(handle)).toEqual(['source', 'referenceId'])
    expect(JSON.stringify([handle, staged])).not.toContain('filePath')
    expect(JSON.stringify([handle, staged])).not.toContain('bytes')
    expect(staged).toMatchObject({ mimeType: 'image/png', width: 2, height: 2 })

    if (false) {
      const invalidHandle: StagedImageReferenceHandle = {
        ...handle,
        // @ts-expect-error Public handles cannot carry a filesystem path.
        filePath: 'C:\\private\\reference.png',
      }
      const invalidRequest: CreateImageTaskRequest = {
        ...rendererRequest,
        // @ts-expect-error Public requests cannot submit persisted descriptors.
        referenceImages: [{ ...handle, name: 'forged.png', mimeType: 'image/png', size: 1 }],
      }
      void invalidHandle
      void invalidRequest
    }
  })

  it('defines a credential-free public provider DTO structurally', () => {
    const publicProfile: ImageProviderProfilePublicDto = {
      id: providerProfile.id,
      name: providerProfile.name,
      adapterKind: providerProfile.adapterKind,
      baseUrl: providerProfile.baseUrl,
      defaultModelConfigId: providerProfile.defaultModelConfigId,
      modelConfigs: providerProfile.modelConfigs,
      timeoutMs: providerProfile.timeoutMs,
      concurrency: providerProfile.concurrency,
      sendOutputFormat: providerProfile.sendOutputFormat,
      sendResponseFormat: providerProfile.sendResponseFormat,
      ...(providerProfile.responseFormat !== undefined ? { responseFormat: providerProfile.responseFormat } : {}),
      enabled: providerProfile.enabled,
      hasApiKey: true,
    }

    expect(publicProfile).toHaveProperty('hasApiKey', true)
    expect(publicProfile).not.toHaveProperty('credentialId')

    if (false) {
      const invalidPublicProfile: ImageProviderProfilePublicDto = {
        ...publicProfile,
        // @ts-expect-error Public provider DTOs structurally exclude credential identity.
        credentialId: 'credential-1',
      }
      void invalidPublicProfile
    }
  })

  it('keeps the Renderer create DTO free of resolved upstream model data', () => {
    expect(rendererRequest).not.toHaveProperty('upstreamModel')

    const invalidRendererRequest: CreateImageTaskRequest = {
      ...rendererRequest,
      // @ts-expect-error Renderer requests select stable IDs; Main resolves the upstream model.
      upstreamModel: 'vendor/custom-image-v7',
    }
    void invalidRendererRequest
  })

  it('keeps public reference descriptors free of file paths and binary payloads', () => {
    const descriptor: ImageReferenceDescriptor = {
      source: 'artifact',
      referenceId: 'artifact-1',
      name: 'reference.png',
      mimeType: 'image/png',
      size: 1024,
      width: 1024,
      height: 1024,
    }

    const invalidDescriptor: ImageReferenceDescriptor = {
      ...descriptor,
      // @ts-expect-error Binary reference data is resolved in Main only.
      bytes: new Uint8Array([1, 2, 3]),
    }

    expect(descriptor).not.toHaveProperty('bytes')
    expect(descriptor).not.toHaveProperty('dataUrl')
    expect(descriptor).not.toHaveProperty('filePath')
    void invalidDescriptor
  })

  it('keeps Images API endpoint paths fixed outside the editable provider profile', () => {
    expect(providerProfile).not.toHaveProperty('generationEndpoint')
    expect(providerProfile).not.toHaveProperty('editEndpoint')
  })
})

describe('image artifact contracts', () => {
  it('tracks stable output and content identities plus promotion state per target', () => {
    expect(artifact.outputId).toBe('89f551c9-9504-44f8-a7c9-dd1bcf3ebf71')
    expect(artifact.contentIdentity).toBe(`sha256:${artifact.contentHash}`)
    expect(artifact.promotions).toEqual([
      expect.objectContaining({
        targetKey: 'seedance_asset:hoodmagic:video-provider-1',
        targetKind: 'seedance_asset',
        status: 'ready',
      }),
    ])
  })

  it('matches promotion state only by the complete contentHash + targetKind + targetKey tuple', () => {
    const pending = {
      contentHash: 'hash-a',
      targetKey: 'public_url:volcengine:video-provider-2',
      targetKind: 'public_url' as const,
      status: 'pending' as const,
      updatedAt: '2026-07-17T00:00:00.000Z',
    }
    const promotions = upsertImageArtifactPromotion([], pending)
    const ready = upsertImageArtifactPromotion(promotions, {
      ...pending,
      status: 'ready',
      publicUrl: 'https://cdn.example/generated/artifact-1.png',
      updatedAt: '2026-07-17T00:01:00.000Z',
    })
    const differentHash = upsertImageArtifactPromotion(ready, {
      ...pending,
      contentHash: 'hash-b',
    })
    const differentKind = upsertImageArtifactPromotion(differentHash, {
      ...pending,
      targetKind: 'seedance_asset',
    })
    const differentKey = upsertImageArtifactPromotion(differentKind, {
      ...pending,
      targetKey: 'public_url:volcengine:video-provider-3',
    })

    expect(ready).toHaveLength(1)
    expect(ready[0]).toMatchObject({
      targetKey: 'public_url:volcengine:video-provider-2',
      targetKind: 'public_url',
      status: 'ready',
    })
    expect(promotions[0]?.status).toBe('pending')
    expect(differentHash).toHaveLength(2)
    expect(differentKind).toHaveLength(3)
    expect(differentKey).toHaveLength(4)
    expect(promotions[0]).not.toBe(ready[0])
  })

  it('projects a Renderer DTO only through the exact controlled URL', () => {
    const controlledUrl = 'hoodmagic-image://artifact/artifact-1'
    const publicArtifact: ImageArtifactPublicDto = toImageArtifactPublicDto(artifact, controlledUrl)

    expect(publicArtifact).not.toHaveProperty('filePath')
    expect(publicArtifact).not.toHaveProperty('contentHash')
    expect(publicArtifact).not.toHaveProperty('contentIdentity')
    expect(publicArtifact.fileUrl).toBe(controlledUrl)
    expect(publicArtifact.revisedPrompt).toBe('Output zero revised prompt')
    expect(publicArtifact.promotions).not.toBe(artifact.promotions)
    expect(publicArtifact.promotions[0]).not.toBe(artifact.promotions[0])

    artifact.promotions[0]!.userMessage = 'changed internal message'
    expect(publicArtifact.promotions[0]?.userMessage).toBe('素材已就绪')
    artifact.promotions[0]!.userMessage = '素材已就绪'

    if (false) {
      // @ts-expect-error Public promotion collections are readonly.
      publicArtifact.promotions.push(artifact.promotions[0]!)
    }
  })

  it('exposes only the explicit public promotion whitelist and rejects a mismatched URL', () => {
    const publicPromotion = toImageArtifactPublicDto(artifact, 'hoodmagic-image://artifact/artifact-1').promotions[0]

    expect(publicPromotion).toEqual({
      targetKind: 'seedance_asset',
      status: 'ready',
      updatedAt: '2026-07-17T00:00:00.000Z',
      userMessage: '素材已就绪',
    })
    expect(publicPromotion).not.toHaveProperty('targetKey')
    expect(publicPromotion).not.toHaveProperty('publicUrl')
    expect(publicPromotion).not.toHaveProperty('seedanceAssetId')
    expect(publicPromotion).not.toHaveProperty('objectKey')
    expect(publicPromotion).not.toHaveProperty('error')
    expect(publicPromotion).not.toHaveProperty('contentHash')
    expect(publicPromotion).not.toHaveProperty('cleanupRequired')
    expect(() => toImageArtifactPublicDto(artifact, artifact.fileUrl)).toThrow()
    expect(() => toImageArtifactPublicDto(artifact, 'hoodmagic-image://artifact/other')).toThrow()
  })
})
