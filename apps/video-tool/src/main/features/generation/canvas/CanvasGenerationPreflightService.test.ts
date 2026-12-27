import type { GenerationArtifact, GenerationRun, GenerationSelection } from '@hoodmagic/generation-core'
import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import * as admission from '../video/CanvasVideoCreationAdmission'
import { validateRequest } from '../../../images/imageProviderService.validation'
import { resolveMainImageSizingCapabilities } from '../../../media/imageSizingCapabilities'
import { googleGeminiImageCapabilities } from '../../../media/registry/googleGeminiImageContract'
import { ImageGenerationRequestPreparer } from '../image/ImageGenerationRequestPreparer'
import { CanvasGenerationBindingResolver } from './CanvasGenerationBindingResolver'
import { CanvasGenerationCommandFactory } from './CanvasGenerationCommandFactory'
import { CanvasGenerationPreflightService } from './CanvasGenerationPreflightService'

const workflow = (revision = 5): WorkflowDocument =>
  ({
    ...createPrimaryWorkflow('project-1', '2026-01-01T00:00:00.000Z'),
    id: 'workflow-1',
    revision,
    updatedAt: '2026-01-01T00:00:00.000Z',
    nodes: [
      {
        id: 'image-1',
        type: 'image_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Image',
          prompt: 'Generate a durable image.',
          providerProfileId: 'provider-1',
          modelConfigId: 'model-1',
          size: '1024x1024',
          quality: 'auto',
          outputFormat: 'png',
          count: 1,
        },
      },
    ],
    edges: [],
  }) as unknown as WorkflowDocument

const image2SupportedSizes = [
  '1024x1024',
  '1920x1920',
  '2160x2160',
  '3216x2144',
  '2880x2160',
  '2160x2880',
  '2144x3216',
  '2016x864',
  '2048x1152',
  '2016x1344',
  '2048x1536',
  '2048x2048',
  '1536x2048',
  '1344x2016',
  '1152x2048',
  '3808x1632',
  '3840x2160',
  '3840x2560',
  '3840x2880',
  '3840x3840',
  '2880x3840',
  '2560x3840',
  '2160x3840',
] as const

const service = (
  current = workflow(),
  acceptedInputMediaKinds: readonly ('image' | 'audio' | 'video')[] = [],
  supportedSizes: readonly string[] = image2SupportedSizes,
  resolveStaticAssetContentIdentity?: (
    input: Readonly<{ workflowId: string; assetId: string }>,
  ) => Promise<string | undefined>,
) => {
  const queries = { getRun: vi.fn(), getArtifacts: vi.fn(), getSelection: vi.fn() }
  return new CanvasGenerationPreflightService({
    getWorkflow: vi.fn(async () => current),
    bindings: new CanvasGenerationBindingResolver({ queries }),
    resolveCatalogCapability: vi.fn(async () => ({
      providerId: 'provider-1',
      modelId: 'model-1',
      modelConfigId: 'model-1',
      outputMediaKind: 'image' as const,
      acceptedInputMediaKinds,
      imageSizing: {
        supportedSizes,
        defaultSize2k: '1024x1024',
        defaultSize4k: '3840x3840',
      },
      executionConfiguration: {
        capabilities: { text_to_image: true, image_to_image: false, edit: false, variation: false },
      },
    })),
    ...(resolveStaticAssetContentIdentity ? { resolveStaticAssetContentIdentity } : {}),
  })
}

describe('CanvasGenerationPreflightService', () => {
  it('compiles a current image sourceAsset as a Main-authored image-to-image material', async () => {
    const current = workflow()
    const node = current.nodes[0]
    if (!node || node.type !== 'image_generation') throw new Error('Image test node is missing.')
    const contentHash = 'd'.repeat(64)
    const result = await service(
      {
        ...current,
        nodes: [
          {
            ...node,
            data: {
              ...node.data,
              sourceAsset: {
                assetId: 'uploaded-image-1',
                assetUrl: 'hoodmagic-media://asset/uploaded-image-1',
                name: 'Uploaded image',
                status: 'Active',
                namespace: 'hoodmagic',
              },
            },
          },
        ],
      },
      ['image'],
      image2SupportedSizes,
      async ({ assetId }) => (assetId === 'uploaded-image-1' ? `sha256:${contentHash}` : undefined),
    ).preflight({
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      expectedWorkflowRevision: 5,
    })

    expect(result).toMatchObject({ ok: true })
    expect(result.snapshot?.references).toEqual([
      expect.objectContaining({
        source: { kind: 'asset', assetId: 'uploaded-image-1' },
        origin: 'uploaded_asset',
        contentHash,
        order: 0,
      }),
    ])
    expect(result.snapshot?.invocationInputs).toEqual([])
  })

  it('reports a material hash diagnostic when the current image sourceAsset is no longer Main-verifiable', async () => {
    const current = workflow()
    const node = current.nodes[0]
    if (!node || node.type !== 'image_generation') throw new Error('Image test node is missing.')
    const result = await service(
      {
        ...current,
        nodes: [
          {
            ...node,
            data: {
              ...node.data,
              sourceAsset: {
                assetId: 'missing-image-identity',
                assetUrl: 'hoodmagic-media://asset/missing-image-identity',
                name: 'Missing image identity',
                status: 'Active',
                namespace: 'hoodmagic',
              },
            },
          },
        ],
      },
      ['image'],
    ).preflight({
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      expectedWorkflowRevision: 5,
    })

    expect(result).toMatchObject({ ok: false, diagnostics: [{ code: 'material_hash_missing' }] })
  })

  it('compiles a video node sourceAsset from a Main-authored media-kind resolver', async () => {
    const contentHash = 'f'.repeat(64)
    const current = {
      ...workflow(),
      nodes: [
        {
          id: 'video-1',
          type: 'video_generation' as const,
          position: { x: 0, y: 0 },
          data: {
            label: 'Video',
            prompt: 'Animate this exact uploaded clip.',
            modelConfigId: 'video-model-1',
            resolution: '720p' as const,
            ratio: '16:9' as const,
            duration: 5,
            generateAudio: false,
            enableWebSearch: false,
            watermark: false,
            returnLastFrame: false,
            generationMode: 'reference' as const,
            sourceAsset: {
              assetId: 'uploaded-video-1',
              assetUrl: 'hoodmagic-media://asset/uploaded-video-1',
              name: 'Uploaded video',
              status: 'Active' as const,
              namespace: 'hoodmagic' as const,
            },
          },
        },
      ],
    } as WorkflowDocument
    const queries = { getRun: vi.fn(), getArtifacts: vi.fn(), getSelection: vi.fn() }
    const preflight = new CanvasGenerationPreflightService({
      getWorkflow: async () => current,
      bindings: new CanvasGenerationBindingResolver({ queries }),
      resolveCatalogCapability: async () => ({
        providerId: 'video-provider-1',
        modelId: 'seedance-2',
        modelConfigId: 'video-model-1',
        outputMediaKind: 'video' as const,
        videoOperations: { reference: 'ready' },
        acceptedInputMediaKinds: ['image', 'video', 'audio'],
      }),
      resolveStaticAssetContentIdentity: async ({ assetId }) =>
        assetId === 'uploaded-video-1' ? `sha256:${contentHash}` : undefined,
      resolveAssetMediaKind: async ({ assetId }) => (assetId === 'uploaded-video-1' ? 'video' : undefined),
    })

    const result = await preflight.preflight({
      workflowId: 'workflow-1',
      nodeId: 'video-1',
      expectedWorkflowRevision: 5,
    })

    expect(result).toMatchObject({ ok: true, mediaKind: 'video' })
    expect(result.snapshot?.references).toEqual([
      expect.objectContaining({
        source: { kind: 'asset', assetId: 'uploaded-video-1' },
        origin: 'uploaded_asset',
        mediaKind: 'video',
        sourcePortId: 'video',
        targetPortId: 'referenceVideos',
        contentHash,
        order: 0,
      }),
    ])
  })

  it('rejects an audio-only reference video during Main preflight before provider submission', async () => {
    const contentHash = 'e'.repeat(64)
    const current = {
      ...workflow(),
      nodes: [
        {
          id: 'audio-reference-1',
          type: 'audio_generation' as const,
          position: { x: 0, y: 0 },
          data: {
            label: 'Audio reference',
            prompt: '',
            providerId: '',
            model: '',
            sourceAsset: {
              assetId: 'uploaded-audio-1',
              assetUrl: 'hoodmagic-media://asset/uploaded-audio-1',
              name: 'Uploaded audio',
              status: 'Active' as const,
              namespace: 'hoodmagic' as const,
            },
          },
        },
        {
          id: 'video-audio-only-1',
          type: 'video_generation' as const,
          position: { x: 300, y: 0 },
          data: {
            label: 'Video',
            prompt: 'Animate a scene with the uploaded audio.',
            modelConfigId: 'video-model-1',
            resolution: '480p' as const,
            ratio: '3:4' as const,
            duration: 4,
            generateAudio: true,
            enableWebSearch: false,
            watermark: true,
            returnLastFrame: true,
            generationMode: 'reference' as const,
          },
        },
      ],
      edges: [
        {
          id: 'edge-audio-reference-video',
          sourceNodeId: 'audio-reference-1',
          sourceHandle: 'audio' as const,
          targetNodeId: 'video-audio-only-1',
          targetHandle: 'referenceAudios' as const,
          order: 0,
          binding: { mode: 'follow_active' as const, sourceNodeId: 'audio-reference-1' },
        },
      ],
    } as WorkflowDocument
    const acceptedAt = '2026-01-01T00:00:00.000Z'
    const audioRun: GenerationRun = {
      id: 'audio-adoption-run-1',
      commandId: 'audio-adoption-command-1',
      commandFingerprint: 'audio-adoption-fingerprint-1',
      workflowId: 'workflow-1',
      nodeId: 'audio-reference-1',
      mediaKind: 'audio',
      purpose: 'asset_adoption',
      status: 'succeeded',
      revision: 1,
      submissionSequence: 1,
      inputSnapshot: {},
      configurationSnapshot: {},
      submittedBy: 'user',
      expectedNodeRevision: 5,
      artifactIds: ['audio-adoption-artifact-1'],
      acceptedAt,
      updatedAt: acceptedAt,
      completedAt: acceptedAt,
    }
    const audioArtifact: GenerationArtifact = {
      id: 'audio-adoption-artifact-1',
      runId: audioRun.id,
      workflowId: audioRun.workflowId,
      nodeId: audioRun.nodeId,
      mediaKind: 'audio',
      origin: 'uploaded_asset',
      role: 'primary',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/audio-adoption-artifact-1' },
      contentIdentity: `sha256:${contentHash}`,
      metadata: { assetId: 'uploaded-audio-1' },
      createdAt: acceptedAt,
      remoteAssetLinks: [],
    }
    const audioSelection: GenerationSelection = {
      id: 'audio-adoption-selection-1',
      workflowId: audioRun.workflowId,
      nodeId: audioRun.nodeId,
      policy: 'auto_latest_success',
      availability: 'available',
      revision: 1,
      hasNewerVersion: false,
      runId: audioRun.id,
      artifactId: audioArtifact.id,
      submissionSequence: audioRun.submissionSequence,
      acceptedAt,
      updatedAt: acceptedAt,
    }
    const queries = {
      getRun: vi.fn(async () => audioRun),
      getArtifacts: vi.fn(async () => [audioArtifact]),
      getSelection: vi.fn(async () => audioSelection),
    }
    const preflight = new CanvasGenerationPreflightService({
      getWorkflow: async () => current,
      bindings: new CanvasGenerationBindingResolver({ queries }),
      resolveCatalogCapability: async () => ({
        providerId: 'video-provider-1',
        modelId: 'seedance-2-fast',
        modelConfigId: 'video-model-1',
        outputMediaKind: 'video' as const,
        videoOperations: { reference: 'ready' },
        acceptedInputMediaKinds: ['image', 'video', 'audio'],
      }),
      resolveStaticAssetContentIdentity: async ({ assetId }) =>
        assetId === 'uploaded-audio-1' ? `sha256:${contentHash}` : undefined,
    })

    const result = await preflight.preflight({
      workflowId: 'workflow-1',
      nodeId: 'video-audio-only-1',
      expectedWorkflowRevision: 5,
    })

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [
        {
          code: 'audio_requires_visual_reference',
          nodeId: 'video-audio-only-1',
          portId: 'referenceAudios',
        },
      ],
    })
  })

  it('compiles only the persisted workflow and catalog state', async () => {
    const result = await service().preflight({
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      expectedWorkflowRevision: 5,
    })
    expect(result).toMatchObject({ ok: true, mediaKind: 'image', workflowRevision: 5, diagnostics: [] })
    expect(result.snapshot).toMatchObject({
      workflowId: 'workflow-1',
      targetNodeId: 'image-1',
      model: { providerId: 'provider-1', modelId: 'model-1' },
    })
  })

  it('fails closed on a stale workflow revision', async () => {
    const result = await service(workflow(6)).preflight({
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      expectedWorkflowRevision: 5,
    })
    expect(result).toMatchObject({ ok: false, workflowRevision: 6, diagnostics: [{ code: 'revision_conflict' }] })
  })

  it('rejects incomplete image intent rather than treating it as a legacy pixel choice', async () => {
    const current = workflow()
    const node = current.nodes[0]
    if (!node || node.type !== 'image_generation') throw new Error('Image test node is missing.')
    const result = await service({
      ...current,
      nodes: [{ ...node, data: { ...node.data, aspectRatio: '2:3' } }],
    }).preflight({ workflowId: 'workflow-1', nodeId: 'image-1', expectedWorkflowRevision: 5 })
    expect(result.ok).toBe(false)
    expect(result.snapshot).toBeUndefined()
  })

  it.each([
    ['2k', '21:9', '2016x864'],
    ['2k', '16:9', '2048x1152'],
    ['2k', '3:2', '2016x1344'],
    ['2k', '4:3', '2048x1536'],
    ['2k', '1:1', '1920x1920'],
    ['2k', '3:4', '1536x2048'],
    ['2k', '2:3', '1344x2016'],
    ['2k', '9:16', '1152x2048'],
    ['4k', '21:9', '3808x1632'],
    ['4k', '16:9', '3840x2160'],
    ['4k', '3:2', '3216x2144'],
    ['4k', '4:3', '2880x2160'],
    ['4k', '1:1', '2160x2160'],
    ['4k', '3:4', '2160x2880'],
    ['4k', '2:3', '2144x3216'],
    ['4k', '9:16', '2160x3840'],
  ] as const)('freezes image-2 %s + %s as the fixed provider size %s', async (resolutionTier, aspectRatio, size) => {
    const current = workflow()
    const node = current.nodes[0]
    if (!node || node.type !== 'image_generation') throw new Error('Image test node is missing.')
    const result = await service({
      ...current,
      nodes: [
        {
          ...node,
          data: { ...node.data, aspectRatio, resolutionTier },
        },
      ],
    }).preflight({
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      expectedWorkflowRevision: 5,
    })

    expect(result).toMatchObject({ ok: true })
    expect(result.snapshot?.configuration).toMatchObject({
      aspectRatio,
      resolutionTier,
      providerSize: size,
      size,
    })
  })

  it('rejects 3:4 + 2k when the configured catalog does not support 1536x2048', async () => {
    const current = workflow()
    const node = current.nodes[0]
    if (!node || node.type !== 'image_generation') throw new Error('Image test node is missing.')
    const result = await service(
      {
        ...current,
        nodes: [{ ...node, data: { ...node.data, aspectRatio: '3:4', resolutionTier: '2k' } }],
      },
      [],
      ['2048x2048'],
    ).preflight({
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      expectedWorkflowRevision: 5,
    })

    expect(result).toMatchObject({ ok: false, diagnostics: [{ code: 'model_unconfigured' }] })
  })

  it('excludes persisted invocation identities when the image node is not an editor', async () => {
    const current = workflow()
    const node = current.nodes[0]
    if (!node || node.type !== 'image_generation') throw new Error('Image test node is missing.')
    const inputId = 'd'.repeat(64)
    const result = await service({
      ...current,
      nodes: [
        {
          ...node,
          data: {
            ...node.data,
            functionMode: 'generate',
            aspectRatio: '1:1',
            resolutionTier: '2k',
            invocationInputs: [
              {
                kind: 'managed_input',
                role: 'image',
                order: 0,
                inputId,
                contentHash: inputId,
                contentIdentity: `sha256:${inputId}`,
                mimeType: 'image/png',
                width: 2048,
                height: 2048,
                sizeBytes: 4096,
              },
            ],
          },
        },
      ],
    }).preflight({
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      expectedWorkflowRevision: 5,
    })

    expect(result).toMatchObject({ ok: true })
    expect(result.snapshot?.invocationInputs).toEqual([])
  })

  it('rejects an image-editor invocation that omits its required mask and frozen source binding', async () => {
    const current = workflow()
    const node = current.nodes[0]
    if (!node || node.type !== 'image_generation') throw new Error('Image test node is missing.')
    const inputId = 'c'.repeat(64)
    const result = await service(
      {
        ...current,
        nodes: [
          {
            ...node,
            data: {
              ...node.data,
              functionMode: 'image_editor',
              prompt: 'Edit only the marked region.',
              count: 4,
              editSizeOverride: '1536x2048',
              invocationInputs: [
                {
                  kind: 'managed_input',
                  role: 'image',
                  order: 0,
                  inputId,
                  contentHash: inputId,
                  contentIdentity: `sha256:${inputId}`,
                  mimeType: 'image/png',
                  width: 1536,
                  height: 2048,
                  sizeBytes: 4096,
                },
              ],
            },
          },
        ],
      },
      ['image'],
    ).preflight({
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      expectedWorkflowRevision: 5,
    })

    expect(result).toMatchObject({ ok: false, diagnostics: [{ code: 'image_editor_source_missing' }] })
  })

  it('fails closed when an uploaded image-editor source has no Main identity resolver', async () => {
    const current = workflow()
    const node = current.nodes[0]
    if (!node || node.type !== 'image_generation') throw new Error('Image test node is missing.')
    const result = await service(
      {
        ...current,
        nodes: [
          {
            ...node,
            data: {
              ...node.data,
              functionMode: 'image_editor',
              prompt: 'Edit the marked area.',
              sourceAsset: {
                assetId: 'uploaded-image-1',
                assetUrl: 'hoodmagic-media://asset/uploaded-image-1',
                name: 'Uploaded image',
                status: 'Active',
                namespace: 'hoodmagic',
              },
              imageEditorSource: {
                sourceNodeId: 'image-1',
                assetId: 'uploaded-image-1',
              },
              invocationInputs: [
                {
                  kind: 'asset',
                  role: 'image',
                  order: 0,
                  assetId: 'uploaded-image-1',
                  contentIdentity: `sha256:${'a'.repeat(64)}`,
                },
                {
                  kind: 'managed_input',
                  role: 'mask',
                  order: 1,
                  inputId: 'mask-input',
                  contentHash: 'b'.repeat(64),
                  contentIdentity: 'sha256:mask',
                  mimeType: 'image/png',
                  width: 1024,
                  height: 1024,
                  sizeBytes: 1024,
                },
              ],
            },
          },
        ],
      },
      ['image'],
    ).preflight({
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      expectedWorkflowRevision: 5,
    })

    expect(result).toMatchObject({ ok: false, diagnostics: [{ code: 'image_editor_source_stale' }] })
  })
})

it.each([false, true])(
  'preserves legacy fixed pixels vs explicit portrait intent through snapshot preparation (%s)',
  async (explicit) => {
    const current = workflow()
    const node = current.nodes[0]
    if (!node || node.type !== 'image_generation') throw new Error('Missing image node')
    const result = await service({
      ...current,
      nodes: [
        {
          ...node,
          data: { ...node.data, ...(explicit ? { aspectRatio: '3:4' as const, resolutionTier: '2k' as const } : {}) },
        },
      ],
    }).preflight({ workflowId: 'workflow-1', nodeId: 'image-1', expectedWorkflowRevision: 5 })
    expect(result.ok).toBe(true)
    if (!result.snapshot || !result.capability || !result.node || !result.workflow)
      throw new Error('Missing preflight snapshot')
    const command = new CanvasGenerationCommandFactory().create({
      identity: { commandId: 'command-1', workflowId: 'workflow-1', nodeId: 'image-1', expectedWorkflowRevision: 5 },
      snapshot: result.snapshot,
      capability: result.capability,
      node: result.node,
      workflow: result.workflow,
    })
    const configurationSnapshot = command.configurationSnapshot
    if (!explicit) expect(configurationSnapshot).not.toHaveProperty('aspectRatio')
    const run = {
      id: 'run-1',
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      mediaKind: 'image',
      configurationSnapshot,
      inputSnapshot: { prompt: 'fixture', mode: { type: 'text_to_image' } },
    } as unknown as GenerationRun
    const preparer = new ImageGenerationRequestPreparer({
      generationArtifacts: { getRun: vi.fn(), getArtifacts: vi.fn() },
      legacyArtifacts: { getArtifact: vi.fn(), readArtifact: vi.fn() },
      staging: { stageArtifact: vi.fn(), release: vi.fn() },
    })
    const prepared = await preparer.prepare(run, {
      run,
      clock: { now: () => '2026-09-10T00:00:00Z' },
      ids: { nextId: () => 'id' },
      cancellation: { aborted: false, throwIfAborted: vi.fn() },
    })
    expect(prepared.request.size).toBe(explicit ? '1536x2048' : '1024x1024')
    expect(prepared.request.parameterSelection).toEqual(
      explicit ? { aspectRatio: '3:4', resolutionTier: '2k' } : undefined,
    )
    expect(() =>
      validateRequest(
        prepared.request,
        {
          id: 'model-1',
          label: 'Image2',
          enabled: true,
          upstreamModel: 'gpt-image-2',
          capabilities: { textToImage: true, referenceImage: true, maskedEdit: true },
          supportedSizes: [...image2SupportedSizes],
          supportedQualities: ['auto'],
          supportedFormats: ['png'],
          maxOutputCount: 10,
          maxReferenceImages: 16,
        },
        'openai-images-compatible',
        { defaultSize2k: '2048x2048', defaultSize4k: '3840x3840' },
      ),
    ).not.toThrow()
  },
)

const nativeImagePreflight = (
  model: string,
  adapterId: 'google.gemini-images' | 'google.gemini-interactions',
  resolutionTier: '512px' | '1k' | '2k' | '4k',
) => {
  const current = workflow()
  const node = current.nodes[0]
  if (!node || node.type !== 'image_generation') throw new Error('Missing image node')
  const protocol = adapterId === 'google.gemini-interactions' ? 'interactions' : 'generateContent'
  const values = googleGeminiImageCapabilities(model, protocol)
  const sizing = resolveMainImageSizingCapabilities(values, adapterId, model)
  if (!sizing.ok) throw new Error('Missing exact sizing')
  const nativeWorkflow = {
    ...current,
    nodes: [{ ...node, data: { ...node.data, aspectRatio: '3:4' as const, resolutionTier, size: '1024x1024' } }],
  }
  const preflight = new CanvasGenerationPreflightService({
    getWorkflow: async () => nativeWorkflow,
    bindings: new CanvasGenerationBindingResolver({
      queries: { getRun: vi.fn(), getArtifacts: vi.fn(), getSelection: vi.fn() },
    }),
    resolveCatalogCapability: async () => ({
      providerId: 'provider-1',
      modelId: 'model-1',
      modelConfigId: 'model-1',
      outputMediaKind: 'image',
      acceptedInputMediaKinds: ['image'],
      imageSizing: sizing.value,
      executionConfiguration: {
        adapterId,
        upstreamModel: model,
        capabilities: { text_to_image: true, image_to_image: true, edit: false, variation: false },
      },
    }),
  })
  return { preflight, nativeWorkflow, sizing: sizing.value }
}

it.each([
  ['gemini-3.1-flash-image', 'google.gemini-images', '512px'],
  ['gemini-2.5-flash-image', 'google.gemini-images', '1k'],
  ['gemini-3.1-flash-lite-image', 'google.gemini-interactions', '1k'],
] as const)(
  'Canvas native low-tier preflight %s/%s/%s uses rounded native projection without Image-2 rejection',
  async (model, adapterId, resolutionTier) => {
    const { preflight, sizing } = nativeImagePreflight(model, adapterId, resolutionTier)
    const result = await preflight.preflight({
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      expectedWorkflowRevision: 5,
    })
    expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true)
    expect(result.snapshot?.configuration).toMatchObject({
      aspectRatio: '3:4',
      resolutionTier,
      size: sizing.sizesByRatio?.[resolutionTier]?.['3:4'],
    })
  },
)

it.each(['512px', '2k', '4k'] as const)(
  'rejects unsupported Gemini Lite tier %s without fallback or persisted intent mutation',
  async (resolutionTier) => {
    const { preflight, nativeWorkflow } = nativeImagePreflight(
      'gemini-3.1-flash-lite-image',
      'google.gemini-interactions',
      resolutionTier,
    )
    const original = JSON.stringify(nativeWorkflow)
    const result = await preflight.preflight({
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      expectedWorkflowRevision: 5,
    })

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [expect.objectContaining({ code: 'model_unconfigured', nodeId: 'image-1' })],
    })
    expect(result.snapshot).toBeUndefined()
    expect(JSON.stringify(nativeWorkflow)).toBe(original)
  },
)

describe('video operation parameter preflight regression', () => {
  it.each([
    ['edit', 'doubao-seedance-2-5-260628', '16:9', -1, undefined, 'ratio'],
    ['edit', 'doubao-seedance-2-5-260628', 'adaptive', 5, undefined, 'duration'],
    ['extend', 'wan3.0-video', 'adaptive', 2, undefined, 'extendDirection'],
    ['edit', 'doubao-seedance-2-5-260628', 'adaptive', -1, undefined, undefined],
    ['extend', 'wan3.0-video', 'adaptive', 2, 'forward', undefined],
  ] as const)(
    'validates %s %s %s %s %s before execution',
    async (generationMode, modelId, ratio, duration, extendDirection, invalidField) => {
      const current = {
        ...workflow(),
        nodes: [
          {
            id: 'video-1',
            type: 'video_generation',
            position: { x: 0, y: 0 },
            data: {
              label: 'Video',
              prompt: 'Edit this clip.',
              modelConfigId: 'video-model-1',
              resolution: '720p',
              ratio,
              duration,
              generateAudio: false,
              enableWebSearch: false,
              watermark: false,
              returnLastFrame: false,
              generationMode,
              primarySource: { kind: 'asset', assetId: 'uploaded-video-1' },
              ...(extendDirection ? { extendDirection } : {}),
              sourceAsset: {
                assetId: 'uploaded-video-1',
                assetUrl: 'hoodmagic-media://asset/uploaded-video-1',
                name: 'Source',
                status: 'Active',
                namespace: 'hoodmagic',
              },
            },
          },
        ],
      } as WorkflowDocument
      const original = JSON.stringify(current)
      const preflight = new CanvasGenerationPreflightService({
        getWorkflow: async () => current,
        bindings: new CanvasGenerationBindingResolver({
          queries: { getRun: vi.fn(), getArtifacts: vi.fn(), getSelection: vi.fn() },
        }),
        resolveCatalogCapability: async () => ({
          providerId: 'video-provider-1',
          modelId,
          modelConfigId: 'video-model-1',
          outputMediaKind: 'video',
          videoOperations: { reference: 'ready', edit: 'ready' },
          acceptedInputMediaKinds: ['image', 'video', 'audio'],
        }),
        resolveStaticAssetContentIdentity: async () => `sha256:${'e'.repeat(64)}`,
        resolveAssetMediaKind: async () => 'video',
      })
      // Only this legacy parameter contract runs below the creation boundary.
      // First verify the very same draft is rejected by production preflight, untouched.
      const identity = { workflowId: current.id, nodeId: 'video-1', expectedWorkflowRevision: current.revision }
      if (generationMode === 'extend') {
        expect(await preflight.preflight(identity)).toMatchObject({ ok: false, diagnostics: [{ path: 'nodes.video-1.data.generationMode' }] })
        expect(JSON.stringify(current)).toBe(original)
      }
      const legacy = generationMode === 'extend' ? vi.spyOn(admission, 'canvasVideoCreationDenial').mockReturnValueOnce(undefined) : undefined
      const result = await preflight.preflight({
        workflowId: current.id,
        nodeId: 'video-1',
        expectedWorkflowRevision: current.revision,
      })
      legacy?.mockRestore()
      expect(result.ok).toBe(!invalidField)
      if (invalidField)
        expect(result.diagnostics[0]).toMatchObject({
          code: 'invalid_request',
          nodeId: 'video-1',
          path: `nodes.video-1.data.${invalidField}`,
        })
      expect(JSON.stringify(current)).toBe(original)
    },
  )
})
