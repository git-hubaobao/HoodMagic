import type { ImageProviderProfilePublicDto, ImageTask, StagedImageReferencePublicDto } from '@hoodmagic/image-core'
import { describe, expect, it, vi } from 'vitest'

import {
  createMaskedImageEditTask,
  imageTaskSupportsMaskedEdit,
  type MaskedImageEditApi,
} from './maskedImageEditAction'

const sourceTask = (overrides: Partial<ImageTask> = {}): ImageTask => ({
  id: 'task-source',
  type: 'image_generation',
  status: 'succeeded',
  request: {
    providerProfileId: 'provider-1',
    modelConfigId: 'model-1',
    upstreamModelSnapshot: 'gpt-image-2',
    configurationFingerprint: 'fingerprint',
    prompt: 'original prompt',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 2,
    origin: { kind: 'chat', workspaceItemId: 'chat-1' },
  },
  createdAt: '2026-07-23T00:00:00.000Z',
  updatedAt: '2026-07-23T00:00:00.000Z',
  ...overrides,
})

const staged = (
  referenceId: string,
  overrides: Partial<StagedImageReferencePublicDto> = {},
): StagedImageReferencePublicDto => ({
  source: 'staged_file',
  referenceId,
  name: `${referenceId}.png`,
  mimeType: 'image/png',
  size: 128,
  width: 1024,
  height: 1024,
  expiresAt: '2026-07-24T00:00:00.000Z',
  ...overrides,
})

const createdTask = sourceTask({ id: 'task-created', status: 'queued' })

const api = (): {
  value: MaskedImageEditApi
  stageSource: ReturnType<typeof vi.fn>
  stageMask: ReturnType<typeof vi.fn>
  release: ReturnType<typeof vi.fn>
  create: ReturnType<typeof vi.fn>
} => {
  const stageSource = vi.fn(async () => staged('source-reference'))
  const stageMask = vi.fn(async () => [staged('mask-reference')])
  const release = vi.fn(async () => undefined)
  const create = vi.fn(async () => createdTask)
  return {
    value: {
      stageImageArtifactReference: stageSource,
      stageLocalAssetReference: vi.fn(async () => staged('local-source-reference')),
      stageImageReferences: stageMask,
      releaseImageReferences: release,
      createImageTask: create,
    },
    stageSource,
    stageMask,
    release,
    create,
  }
}

const draft = {
  artifactId: 'artifact-1',
  prompt: 'replace the selected flower with a blue butterfly',
  maskBytes: new ArrayBuffer(32),
  width: 1024,
  height: 1024,
}

describe('masked image edit action', () => {
  it('stages the source and transparent PNG mask before creating one masked edit task', async () => {
    const mock = api()
    await expect(
      createMaskedImageEditTask({
        api: mock.value,
        sourceTask: sourceTask(),
        draft,
      }),
    ).resolves.toBe(createdTask)

    expect(mock.stageSource).toHaveBeenCalledWith({ artifactId: 'artifact-1' })
    expect(mock.stageMask).toHaveBeenCalledWith({
      entries: [
        {
          name: 'hoodmagic-masked-edit.png',
          declaredMimeType: 'image/png',
          bytes: draft.maskBytes,
        },
      ],
    })
    expect(mock.create).toHaveBeenCalledWith({
      providerProfileId: 'provider-1',
      modelConfigId: 'model-1',
      prompt: draft.prompt,
      size: '1024x1024',
      quality: 'high',
      outputFormat: 'png',
      count: 1,
      referenceImages: [{ source: 'staged_file', referenceId: 'source-reference' }],
      mask: { source: 'staged_file', referenceId: 'mask-reference' },
      editMode: 'masked_edit',
      origin: { kind: 'chat', workspaceItemId: 'chat-1' },
    })
    expect(mock.release).not.toHaveBeenCalled()
  })

  it('submits editor parameters for the clicked output without changing the original Chat or model', async () => {
    const mock = api()
    const original = sourceTask()
    await createMaskedImageEditTask({
      api: mock.value,
      sourceTask: original,
      draft: {
        ...draft,
        artifactId: 'artifact-second',
        parameters: {
          providerProfileId: original.request.providerProfileId,
          modelConfigId: original.request.modelConfigId,
          size: '1536x1024',
          quality: 'medium',
          outputFormat: 'webp',
          editSizeOverride: '1536x1024',
        },
      },
    })
    expect(mock.stageSource).toHaveBeenCalledWith({ artifactId: 'artifact-second' })
    expect(mock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        size: '1536x1024',
        quality: 'medium',
        outputFormat: 'webp',
        editSizeOverride: '1536x1024',
        origin: { kind: 'chat', workspaceItemId: 'chat-1' },
      }),
    )
    expect(original.request.size).toBe('1024x1024')
    expect(original.id).toBe('task-source')
  })

  it('rejects a stale or switched model binding before staging or creating a request', async () => {
    const mock = api()
    await expect(
      createMaskedImageEditTask({
        api: mock.value,
        sourceTask: sourceTask(),
        draft: {
          ...draft,
          parameters: { ...sourceTask().request, modelConfigId: 'other-model' },
        },
      }),
    ).rejects.toThrow('masked_edit_model_identity_mismatch')
    expect(mock.stageSource).not.toHaveBeenCalled()
    expect(mock.create).not.toHaveBeenCalled()
  })

  it('stages an uploaded local asset when the editor has no generated artifact yet', async () => {
    const mock = api()
    const { artifactId: _artifactId, ...localDraft } = draft
    await expect(
      createMaskedImageEditTask({
        api: mock.value,
        sourceAssetId: 'local-asset-1',
        request: sourceTask().request,
        draft: localDraft,
      }),
    ).resolves.toBe(createdTask)

    expect(mock.value.stageLocalAssetReference).toHaveBeenCalledWith('local-asset-1')
    expect(mock.stageSource).not.toHaveBeenCalled()
    expect(mock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        providerProfileId: 'provider-1',
        modelConfigId: 'model-1',
        referenceImages: [{ source: 'staged_file', referenceId: 'local-source-reference' }],
      }),
    )
  })

  it('forwards an explicit edit size override while keeping the internal task count at one', async () => {
    const mock = api()
    await createMaskedImageEditTask({
      api: mock.value,
      sourceTask: sourceTask({
        request: {
          ...sourceTask().request,
          editSizeOverride: '1536x1024',
        },
      }),
      draft,
    })

    expect(mock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        editSizeOverride: '1536x1024',
        count: 1,
      }),
    )
  })
  it('releases both staged references if task creation fails', async () => {
    const mock = api()
    mock.create.mockRejectedValue(new Error('submit failed'))

    await expect(
      createMaskedImageEditTask({
        api: mock.value,
        sourceTask: sourceTask(),
        draft,
      }),
    ).rejects.toThrow('submit failed')
    expect(mock.release).toHaveBeenCalledWith({
      referenceIds: ['source-reference', 'mask-reference'],
    })
  })

  it('accepts a fresh canvas-owned origin instead of reusing the source workflow run identity', async () => {
    const mock = api()
    await createMaskedImageEditTask({
      api: mock.value,
      sourceTask: sourceTask({
        request: {
          ...sourceTask().request,
          origin: { kind: 'workflow', workflowId: 'workflow-1', nodeId: 'image-1', runId: 'old-run' },
        },
      }),
      origin: { kind: 'chat', workspaceItemId: 'canvas-item-1' },
      draft,
    })

    expect(mock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        origin: { kind: 'chat', workspaceItemId: 'canvas-item-1' },
      }),
    )
  })

  it('rejects dimension drift and releases the staged source before submission', async () => {
    const mock = api()
    mock.stageSource.mockResolvedValue(staged('source-reference', { width: 1536 }))

    await expect(
      createMaskedImageEditTask({
        api: mock.value,
        sourceTask: sourceTask(),
        draft,
      }),
    ).rejects.toThrow('masked_edit_source_size_mismatch')
    expect(mock.stageMask).not.toHaveBeenCalled()
    expect(mock.create).not.toHaveBeenCalled()
    expect(mock.release).toHaveBeenCalledWith({ referenceIds: ['source-reference'] })
  })
})

describe('masked edit capability gating', () => {
  const profile = (maskedEdit: boolean): ImageProviderProfilePublicDto => ({
    id: 'provider-1',
    name: 'Image provider',
    adapterKind: 'openai-images-compatible',
    baseUrl: 'https://images.example.test',
    defaultModelConfigId: 'model-1',
    timeoutMs: 60_000,
    concurrency: 1,
    sendOutputFormat: true,
    sendResponseFormat: false,
    enabled: true,
    hasApiKey: true,
    modelConfigs: [
      {
        id: 'model-1',
        label: 'gpt-image-2',
        upstreamModel: 'gpt-image-2',
        enabled: true,
        capabilities: { textToImage: true, referenceImage: true, maskedEdit },
        supportedSizes: ['1024x1024'],
        supportedQualities: ['high'],
        supportedFormats: ['png'],
        maxOutputCount: 4,
        maxReferenceImages: 16,
      },
    ],
  })

  it('only exposes the editor for an enabled configured model with masked edit capability', () => {
    expect(imageTaskSupportsMaskedEdit(sourceTask(), [profile(true)])).toBe(true)
    expect(imageTaskSupportsMaskedEdit(sourceTask(), [profile(false)])).toBe(false)
    expect(imageTaskSupportsMaskedEdit(sourceTask(), [{ ...profile(true), hasApiKey: false }])).toBe(false)
  })
})
