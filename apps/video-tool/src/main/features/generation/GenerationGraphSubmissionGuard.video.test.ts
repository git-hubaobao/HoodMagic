import { createHash } from 'node:crypto'

import type {
  GenerationArtifact,
  GenerationModelCapabilities,
  GenerationQueryService,
  GenerationRun,
  StartGenerationCommand,
} from '@hoodmagic/generation-core'
import { type CanvasCatalogModelCapability, createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { GenerationGraphSubmissionGuard } from './GenerationGraphSubmissionGuard'

const MODEL_CONFIG_ID = 'video-model-config-v2'

const contentIdentity = (value: string): string => `sha256:${createHash('sha256').update(value).digest('hex')}`
const rendererAssetLocator = (assetId: string): string => `hoodmagic-media://asset/${assetId}`

const catalogCapability: CanvasCatalogModelCapability = {
  providerId: 'provider-video-v2',
  modelId: 'seedance-upstream-v2',
  modelConfigId: MODEL_CONFIG_ID,
  outputMediaKind: 'video',
  acceptedInputMediaKinds: ['image', 'video', 'audio'],
}

const videoExecutorCapabilities: GenerationModelCapabilities = {
  mediaKind: 'video',
  asynchronous: true,
  supportsCancellation: true,
  supportsReconciliation: true,
  supportsMultipleOutputs: false,
  supportsIdempotencyKey: true,
  maxOutputs: 1,
  acceptedInputMedia: ['image', 'video', 'audio'],
}

const workflowFixture = (): WorkflowDocument => {
  const workflow = createPrimaryWorkflow('video-guard-v2', '2026-07-31T00:00:00.000Z')
  return {
    ...workflow,
    revision: 8,
    nodes: [
      ...workflow.nodes.map((node) => {
        if (node.type === 'prompt') {
          return { ...node, data: { ...node.data, text: 'Animate the mounted references.' } }
        }
        if (node.type === 'video_generation') {
          return {
            ...node,
            data: {
              ...node.data,
              provider: 'hoodmagic' as const,
              model: 'legacy-video-model',
              modelConfigId: MODEL_CONFIG_ID,
              generationMode: 'reference' as const,
            },
          }
        }
        return node
      }),
      {
        id: 'image-asset',
        type: 'image_asset',
        position: { x: 0, y: 280 },
        data: {
          assetId: 'asset-image-v2',
          assetUrl: rendererAssetLocator('asset-image-v2'),
          publicUrl: 'https://cdn.example.test/assets/image-v2.png',
          previewUrl: 'https://cdn.example.test/assets/image-v2.png',
          name: 'Image reference',
          status: 'Active',
          namespace: 'hoodmagic',
        },
      },
      {
        id: 'video-asset',
        type: 'video_asset',
        position: { x: 0, y: 420 },
        data: {
          assetId: 'asset-video-v2',
          assetUrl: rendererAssetLocator('asset-video-v2'),
          publicUrl: 'https://cdn.example.test/assets/video-v2.mp4',
          previewUrl: 'https://cdn.example.test/assets/video-v2.mp4',
          name: 'Video reference',
          status: 'Active',
          namespace: 'hoodmagic',
        },
      },
      {
        id: 'audio-asset',
        type: 'audio_asset',
        position: { x: 0, y: 560 },
        data: {
          assetId: 'asset-audio-v2',
          assetUrl: rendererAssetLocator('asset-audio-v2'),
          publicUrl: 'https://cdn.example.test/assets/audio-v2.mp3',
          previewUrl: 'https://cdn.example.test/assets/audio-v2.mp3',
          name: 'Audio reference',
          status: 'Active',
          namespace: 'hoodmagic',
        },
      },
    ],
    edges: [
      ...workflow.edges,
      {
        id: 'edge-01-image-video',
        sourceNodeId: 'image-asset',
        sourceHandle: 'image',
        targetNodeId: 'video-1',
        targetHandle: 'referenceImages',
        order: 0,
      },
      {
        id: 'edge-02-video-video',
        sourceNodeId: 'video-asset',
        sourceHandle: 'video',
        targetNodeId: 'video-1',
        targetHandle: 'referenceVideos',
        order: 0,
      },
      {
        id: 'edge-03-audio-video',
        sourceNodeId: 'audio-asset',
        sourceHandle: 'audio',
        targetNodeId: 'video-1',
        targetHandle: 'referenceAudios',
        order: 0,
      },
    ],
  }
}

const commandFixture = (workflow: WorkflowDocument): StartGenerationCommand => ({
  type: 'start_generation',
  commandId: 'command-video-v2',
  workflowId: workflow.id,
  nodeId: 'video-1',
  mediaKind: 'video',
  inputSnapshot: {
    prompt: 'Animate the mounted references.',
    references: [
      {
        kind: 'asset',
        assetId: 'asset-image-v2',
        contentIdentity: rendererAssetLocator('asset-image-v2'),
        contentHash: '0'.repeat(64),
        origin: 'legacy_static_asset',
        mediaKind: 'image',
        role: 'reference_image',
        order: 0,
      },
      {
        kind: 'asset',
        assetId: 'asset-video-v2',
        contentIdentity: rendererAssetLocator('asset-video-v2'),
        contentHash: '0'.repeat(64),
        origin: 'legacy_static_asset',
        mediaKind: 'video',
        role: 'reference_video',
        order: 1,
      },
      {
        kind: 'asset',
        assetId: 'asset-audio-v2',
        contentIdentity: rendererAssetLocator('asset-audio-v2'),
        contentHash: '0'.repeat(64),
        origin: 'legacy_static_asset',
        mediaKind: 'audio',
        role: 'reference_audio',
        order: 2,
      },
    ],
  },
  configurationSnapshot: {
    provider: 'legacy-video-provider',
    model: 'legacy-video-model',
    modelConfigId: 'video-model-config-v2',
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
    generationMode: 'reference',
  },
  submittedBy: 'user',
  expectedNodeRevision: workflow.revision,
})

const generatedImageWorkflowFixture = (binding: WorkflowDocument['edges'][number]['binding']): WorkflowDocument => {
  const workflow = createPrimaryWorkflow('generated-image-video-guard-v2', '2026-08-09T00:00:00.000Z')
  return {
    ...workflow,
    revision: 9,
    nodes: [
      ...workflow.nodes.map((node) => {
        if (node.type === 'prompt') return { ...node, data: { ...node.data, text: 'Animate the selected image.' } }
        if (node.type === 'video_generation') {
          return {
            ...node,
            data: {
              ...node.data,
              provider: 'hoodmagic' as const,
              model: 'legacy-video-model',
              modelConfigId: MODEL_CONFIG_ID,
              generationMode: 'reference' as const,
            },
          }
        }
        return node
      }),
      {
        id: 'generated-image-v2',
        type: 'image_generation',
        position: { x: 0, y: 280 },
        data: {
          label: 'Generated image',
          providerProfileId: 'provider-image-v2',
          modelConfigId: 'image-model-config-v2',
          size: '1024x1024',
          quality: 'high',
          outputFormat: 'png',
          count: 1,
          functionMode: 'generate',
        },
      },
    ],
    edges: [
      ...workflow.edges,
      {
        id: 'edge-generated-image-video',
        sourceNodeId: 'generated-image-v2',
        sourceHandle: 'image',
        targetNodeId: 'video-1',
        targetHandle: 'referenceImages',
        order: 0,
        ...(binding ? { binding } : {}),
      },
    ],
  }
}

const generatedImageRun = (
  workflow: WorkflowDocument,
  runId: string,
  artifactId: string,
  submissionSequence: number,
): GenerationRun =>
  ({
    id: runId,
    workflowId: workflow.id,
    nodeId: 'generated-image-v2',
    mediaKind: 'image',
    status: 'succeeded',
    artifactIds: [artifactId],
    acceptedAt: `2026-08-09T00:00:0${submissionSequence}.000Z`,
    submissionSequence,
  }) as unknown as GenerationRun

const generatedImageArtifact = (
  workflow: WorkflowDocument,
  run: GenerationRun,
  artifactId: string,
): GenerationArtifact =>
  ({
    id: artifactId,
    workflowId: workflow.id,
    runId: run.id,
    nodeId: 'generated-image-v2',
    mediaKind: 'image',
    role: 'primary',
    outputIndex: 0,
    isPrimary: true,
    availability: 'available',
    contentIdentity: contentIdentity(artifactId),
    locator: { kind: 'controlled_local', url: `hoodmagic-image://content/${artifactId}` },
  }) as unknown as GenerationArtifact

const generatedAudioWorkflowFixture = (): WorkflowDocument => {
  const workflow = generatedImageWorkflowFixture({ mode: 'follow_active', sourceNodeId: 'generated-image-v2' })
  return {
    ...workflow,
    nodes: [
      ...workflow.nodes,
      {
        id: 'generated-audio-v2',
        type: 'audio_generation' as const,
        position: { x: 320, y: 280 },
        data: {
          label: 'Generated audio',
          prompt: '',
          providerId: 'provider-audio-v2',
          model: 'audio-model-v2',
        },
      },
    ],
    edges: [
      ...workflow.edges,
      {
        id: 'edge-generated-audio-video',
        sourceNodeId: 'generated-audio-v2',
        sourceHandle: 'audio',
        targetNodeId: 'video-1',
        targetHandle: 'referenceAudios',
        order: 0,
        binding: { mode: 'follow_active' as const, sourceNodeId: 'generated-audio-v2' },
      },
    ],
  } as WorkflowDocument
}

describe('GenerationGraphSubmissionGuard video V2 input normalization', () => {
  it.each([
    {
      name: 'uses the active V2 image artifact for a follow_active edge',
      binding: { mode: 'follow_active' as const, sourceNodeId: 'generated-image-v2' },
      expectedArtifactId: 'image-artifact-new',
    },
    {
      name: 'keeps the pinned V2 image artifact when active selection advances',
      binding: {
        mode: 'pinned' as const,
        sourceNodeId: 'generated-image-v2',
        runId: 'image-run-old',
        artifactId: 'image-artifact-old',
      },
      expectedArtifactId: 'image-artifact-old',
    },
  ])('$name', async ({ binding, expectedArtifactId }) => {
    const workflow = generatedImageWorkflowFixture(binding)
    const oldRun = generatedImageRun(workflow, 'image-run-old', 'image-artifact-old', 1)
    const activeRun = generatedImageRun(workflow, 'image-run-new', 'image-artifact-new', 2)
    const oldArtifact = generatedImageArtifact(workflow, oldRun, 'image-artifact-old')
    const activeArtifact = generatedImageArtifact(workflow, activeRun, 'image-artifact-new')
    const queries = {
      getSelection: vi.fn(async () => ({
        policy: 'auto_latest_success' as const,
        availability: 'available' as const,
        hasNewerVersion: false,
        runId: activeRun.id,
        artifactId: activeArtifact.id,
        acceptedAt: activeRun.acceptedAt,
        submissionSequence: activeRun.submissionSequence,
      })),
      listNodeRuns: vi.fn(async () => ({ items: [oldRun, activeRun], nextCursor: undefined })),
      getRun: vi.fn(async (runId: string) => runId === oldRun.id ? oldRun : runId === activeRun.id ? activeRun : undefined),
      getArtifacts: vi.fn(async (runId: string) =>
        runId === oldRun.id ? [oldArtifact] : runId === activeRun.id ? [activeArtifact] : [],
      ),
    } as unknown as GenerationQueryService
    const guard = new GenerationGraphSubmissionGuard({
      queries,
      capabilitiesFor: (mediaKind) => (mediaKind === 'video' ? videoExecutorCapabilities : undefined),
      resolveCatalogCapability: async () => catalogCapability,
      resolveCatalogCapabilityForIdentity: async () => undefined,
    })

    const accepted = await guard.compileMainAuthoredVideoCommand(
      {
        commandId: `command-${expectedArtifactId}`,
        workflowId: workflow.id,
        nodeId: 'video-1',
        expectedNodeRevision: workflow.revision,
      },
      workflow,
    )

    expect(accepted.inputSnapshot.references).toEqual([
      {
        kind: 'generation_artifact',
        artifactId: expectedArtifactId,
        runId: expectedArtifactId === oldArtifact.id ? oldRun.id : activeRun.id,
        ownerNodeId: 'generated-image-v2',
        origin: 'provider_generation',
        contentIdentity: contentIdentity(expectedArtifactId),
        contentHash: contentIdentity(expectedArtifactId).slice('sha256:'.length),
        mediaKind: 'image',
        role: 'reference_image',
        order: 0,
      },
    ])
    if (binding.mode === 'pinned') {
      expect(queries.getSelection).not.toHaveBeenCalled()
      expect(queries.listNodeRuns).not.toHaveBeenCalled()
      expect(queries.getRun).toHaveBeenCalledExactlyOnceWith(oldRun.id)
    } else expect(queries.getSelection).toHaveBeenCalledExactlyOnceWith(workflow.id, 'generated-image-v2')
  })

  it('derives a canonical video command from the persisted graph without renderer input or configuration claims', async () => {
    const workflow = workflowFixture()
    const resolveVideoStaticAssetContentIdentity = vi.fn(async ({ assetId }: { assetId: string }) => {
      if (assetId === 'asset-image-v2') return contentIdentity('image-v2')
      if (assetId === 'asset-video-v2') return contentIdentity('video-v2')
      if (assetId === 'asset-audio-v2') return contentIdentity('audio-v2')
      return undefined
    })
    const guard = new GenerationGraphSubmissionGuard({
      queries: {} as GenerationQueryService,
      capabilitiesFor: (mediaKind) => (mediaKind === 'video' ? videoExecutorCapabilities : undefined),
      resolveCatalogCapability: async () => catalogCapability,
      resolveCatalogCapabilityForIdentity: async () => undefined,
      resolveVideoStaticAssetContentIdentity,
    })

    const accepted = await guard.compileMainAuthoredVideoCommand(
      {
        commandId: 'command-video-main-authored',
        workflowId: workflow.id,
        nodeId: 'video-1',
        expectedNodeRevision: workflow.revision,
      },
      workflow,
    )

    expect(accepted).toMatchObject({
      commandId: 'command-video-main-authored',
      workflowId: workflow.id,
      nodeId: 'video-1',
      mediaKind: 'video',
      submittedBy: 'user',
      configurationSnapshot: {
        providerId: 'provider-video-v2',
        modelId: 'seedance-upstream-v2',
        modelConfigId: MODEL_CONFIG_ID,
        generationMode: 'reference',
      },
      inputSnapshot: {
        prompt: 'Animate the mounted references.',
        references: [
          { assetId: 'asset-image-v2', contentIdentity: contentIdentity('image-v2'), role: 'reference_image' },
          { assetId: 'asset-video-v2', contentIdentity: contentIdentity('video-v2'), role: 'reference_video' },
          { assetId: 'asset-audio-v2', contentIdentity: contentIdentity('audio-v2'), role: 'reference_audio' },
        ],
      },
    })
    expect(accepted.inputSnapshot).not.toHaveProperty('provider')
    expect(accepted.inputSnapshot).not.toHaveProperty('url')
    expect(resolveVideoStaticAssetContentIdentity).toHaveBeenCalledTimes(3)
  })

  it('persists canonical catalog config and graph-derived roles for static image, video, and audio references', async () => {
    const workflow = workflowFixture()
    const resolveVideoStaticAssetContentIdentity = vi.fn(async ({ assetId }: { assetId: string }) => {
      if (assetId === 'asset-image-v2') return contentIdentity('image-v2')
      if (assetId === 'asset-video-v2') return contentIdentity('video-v2')
      if (assetId === 'asset-audio-v2') return contentIdentity('audio-v2')
      return undefined
    })
    const guard = new GenerationGraphSubmissionGuard({
      queries: {} as GenerationQueryService,
      capabilitiesFor: (mediaKind) => (mediaKind === 'video' ? videoExecutorCapabilities : undefined),
      resolveCatalogCapability: async () => catalogCapability,
      resolveCatalogCapabilityForIdentity: async () => undefined,
      resolveVideoStaticAssetContentIdentity,
    })

    const accepted = await guard.compileAcceptedCommand(commandFixture(workflow), workflow)

    expect(accepted.configurationSnapshot).toEqual({
      providerId: 'provider-video-v2',
      modelId: 'seedance-upstream-v2',
      modelConfigId: 'video-model-config-v2',
      resolution: '720p',
      ratio: '16:9',
      duration: 5,
      generateAudio: false,
      enableWebSearch: false,
      watermark: false,
      returnLastFrame: false,
      generationMode: 'reference',
    })
    expect(accepted.inputSnapshot).toEqual({
      prompt: 'Animate the mounted references.',
      references: [
        {
          kind: 'asset',
          assetId: 'asset-image-v2',
          origin: 'legacy_static_asset',
          contentIdentity: contentIdentity('image-v2'),
          contentHash: contentIdentity('image-v2').slice('sha256:'.length),
          mediaKind: 'image',
          role: 'reference_image',
          order: 0,
        },
        {
          kind: 'asset',
          assetId: 'asset-video-v2',
          origin: 'legacy_static_asset',
          contentIdentity: contentIdentity('video-v2'),
          contentHash: contentIdentity('video-v2').slice('sha256:'.length),
          mediaKind: 'video',
          role: 'reference_video',
          order: 1,
        },
        {
          kind: 'asset',
          assetId: 'asset-audio-v2',
          origin: 'legacy_static_asset',
          contentIdentity: contentIdentity('audio-v2'),
          contentHash: contentIdentity('audio-v2').slice('sha256:'.length),
          mediaKind: 'audio',
          role: 'reference_audio',
          order: 2,
        },
      ],
    })
    expect(resolveVideoStaticAssetContentIdentity).toHaveBeenCalledWith({
      workflowId: workflow.id,
      assetId: 'asset-image-v2',
      mediaKind: 'image',
    })
    expect(resolveVideoStaticAssetContentIdentity).toHaveBeenCalledWith({
      workflowId: workflow.id,
      assetId: 'asset-video-v2',
      mediaKind: 'video',
    })
    expect(resolveVideoStaticAssetContentIdentity).toHaveBeenCalledWith({
      workflowId: workflow.id,
      assetId: 'asset-audio-v2',
      mediaKind: 'audio',
    })
    expect(accepted.graphSnapshot).toMatchObject({
      model: {
        providerId: 'provider-video-v2',
        modelId: 'seedance-upstream-v2',
        modelConfigId: 'video-model-config-v2',
      },
      configuration: accepted.configurationSnapshot,
      references: [
        { mediaKind: 'image', role: 'reference_image', order: 0 },
        { mediaKind: 'video', role: 'reference_video', order: 1 },
        { mediaKind: 'audio', role: 'reference_audio', order: 2 },
      ],
    })
    const graphSnapshot = accepted.graphSnapshot as { references?: readonly Record<string, unknown>[] }
    expect(graphSnapshot.references).toHaveLength(3)
    for (const reference of graphSnapshot.references ?? []) {
      expect(reference).not.toHaveProperty('resolvedUrl')
    }
  })

  it('rejects a renderer-supplied SHA when Main has not verified the static asset bytes', async () => {
    const workflow = workflowFixture()
    const forgedWorkflow = {
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.type === 'image_asset' || node.type === 'video_asset' || node.type === 'audio_asset'
          ? { ...node, data: { ...node.data, assetUrl: `sha256:${'f'.repeat(64)}` } }
          : node,
      ),
    }
    const guard = new GenerationGraphSubmissionGuard({
      queries: {} as GenerationQueryService,
      capabilitiesFor: (mediaKind) => (mediaKind === 'video' ? videoExecutorCapabilities : undefined),
      resolveCatalogCapability: async () => catalogCapability,
      resolveCatalogCapabilityForIdentity: async () => undefined,
    })

    await expect(guard.compileAcceptedCommand(commandFixture(forgedWorkflow), forgedWorkflow)).rejects.toMatchObject({
      code: 'material_hash_missing',
    })
  })

  it('accepts an Audio-to-Video artifact whose verified digest is persisted as audio sha256 metadata', async () => {
    const workflow = generatedAudioWorkflowFixture()
    const audioHash = contentIdentity('audio-artifact-v2').slice('sha256:'.length)
    const imageRun = generatedImageRun(workflow, 'image-run-v2', 'image-artifact-v2', 1)
    const imageHash = contentIdentity('image-artifact-v2').slice('sha256:'.length)
    const imageArtifact = {
      ...generatedImageArtifact(workflow, imageRun, 'image-artifact-v2'),
      metadata: { contentHash: imageHash },
    }
    const audioRun = {
      id: 'audio-run-v2',
      workflowId: workflow.id,
      nodeId: 'generated-audio-v2',
      mediaKind: 'audio',
      status: 'succeeded',
      artifactIds: ['audio-artifact-v2'],
      acceptedAt: '2026-08-09T00:00:01.000Z',
      submissionSequence: 1,
    } as unknown as GenerationRun
    const audioArtifact = {
      id: 'audio-artifact-v2',
      workflowId: workflow.id,
      runId: audioRun.id,
      nodeId: audioRun.nodeId,
      mediaKind: 'audio',
      role: 'primary',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      contentIdentity: `sha256:${audioHash}`,
      locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/audio-artifact-v2' },
      metadata: { sha256: audioHash },
    } as unknown as GenerationArtifact
    const queries = {
      getSelection: vi.fn(async (_workflowId: string, nodeId: string) => {
        const selected = nodeId === 'generated-image-v2' ? imageRun : audioRun
        const selectedArtifact = nodeId === 'generated-image-v2' ? imageArtifact : audioArtifact
        return {
          policy: 'auto_latest_success' as const,
          availability: 'available' as const,
          hasNewerVersion: false,
          runId: selected.id,
          artifactId: selectedArtifact.id,
          acceptedAt: selected.acceptedAt,
          submissionSequence: selected.submissionSequence,
        }
      }),
      listNodeRuns: vi.fn(async (_workflowId: string, nodeId: string) => ({
        items: nodeId === 'generated-image-v2' ? [imageRun] : [audioRun],
        nextCursor: undefined,
      })),
      getArtifacts: vi.fn(async (runId: string) => (runId === imageRun.id ? [imageArtifact] : [audioArtifact])),
      getRun: vi.fn(async (runId: string) => (runId === imageRun.id ? imageRun : audioRun)),
    } as unknown as GenerationQueryService
    const guard = new GenerationGraphSubmissionGuard({
      queries,
      capabilitiesFor: (mediaKind) => (mediaKind === 'video' ? videoExecutorCapabilities : undefined),
      resolveCatalogCapability: async () => catalogCapability,
      resolveCatalogCapabilityForIdentity: async () => catalogCapability,
    })

    const accepted = await guard.compileMainAuthoredVideoCommand(
      {
        commandId: 'command-audio-video-v2',
        workflowId: workflow.id,
        nodeId: 'video-1',
        expectedNodeRevision: workflow.revision,
      },
      workflow,
    )
    const validationRun = {
      ...accepted,
      id: 'video-run-v2',
      status: 'accepted',
      artifactIds: [],
    } as unknown as GenerationRun

    await expect(guard.validate(validationRun)).resolves.toEqual({ ok: true })
  })
})

it('compiles a fixed image result using its real owner without scanning history or following newer selections', async () => {
  const workflow = generatedImageWorkflowFixture({ mode: 'follow_active', sourceNodeId: 'generated-image-v2' })
  workflow.nodes.push({
    id: 'fixed-image',
    type: 'image_result',
    position: { x: 0, y: 0 },
    data: {
      name: 'Fixed',
      binding: {
        mode: 'pinned',
        sourceNodeId: 'generated-image-v2',
        runId: 'image-run-old',
        artifactId: 'image-artifact-old',
      },
    },
  })
  workflow.edges = workflow.edges.map((edge) =>
    edge.sourceNodeId === 'generated-image-v2'
      ? { ...edge, sourceNodeId: 'fixed-image', binding: { mode: 'follow_active', sourceNodeId: 'fixed-image' } }
      : edge,
  )
  const run = generatedImageRun(workflow, 'image-run-old', 'image-artifact-old', 1)
  const output = generatedImageArtifact(workflow, run, 'image-artifact-old')
  const queries = {
    getSelection: vi.fn(async () => undefined),
    listNodeRuns: vi.fn(async () => ({ items: [], nextCursor: undefined })),
    getRun: vi.fn(async () => run),
    getArtifacts: vi.fn(async () => [output]),
  }
  const guard = new GenerationGraphSubmissionGuard({
    queries: queries as unknown as GenerationQueryService,
    capabilitiesFor: () => videoExecutorCapabilities,
    resolveCatalogCapability: async () => catalogCapability,
    resolveCatalogCapabilityForIdentity: async () => undefined,
  })
  const input = {
    commandId: 'fixed-result-command',
    workflowId: workflow.id,
    nodeId: 'video-1',
    expectedNodeRevision: workflow.revision,
  }
  const accepted = await guard.compileMainAuthoredVideoCommand(input, workflow)
  expect(accepted.inputSnapshot.references).toEqual([
    expect.objectContaining({ artifactId: output.id, runId: run.id, kind: 'generation_artifact' }),
  ])
  expect(queries.getSelection).not.toHaveBeenCalled()
  expect(queries.listNodeRuns).not.toHaveBeenCalled()
  expect(queries.getRun).toHaveBeenCalledExactlyOnceWith(run.id)
  queries.getArtifacts.mockResolvedValue([])
  await expect(guard.compileMainAuthoredVideoCommand(input, workflow)).rejects.toThrow()
})
it('revalidates accepted managed text through the same authoritative original reader before provider submission', async () => {
  const workflow = workflowFixture()
  workflow.nodes = workflow.nodes.filter(n => n.type === 'video_generation').map(n => n.type === 'video_generation' ? { ...n, data: { ...n.data, generationMode: 'text_only' as const } } : n)
  workflow.nodes.push({ id: 'text-source', type: 'text_generation', position: { x: 0, y: 0 }, data: { label: 'Text', prompt: '', providerId: 'p', model: 'm', temperature: 0.7, maxTokens: 100, generationPrompt: '' } })
  workflow.edges = [{ id: 'text-edge', sourceNodeId: 'text-source', sourceHandle: 'text', targetNodeId: 'video-1', targetHandle: 'prompt', order: 0, binding: { mode: 'pinned', sourceNodeId: 'text-source', runId: 'text-run', artifactId: 'text-artifact' } }]
  const run = { ...generatedImageRun(workflow, 'text-run', 'text-artifact', 1), nodeId: 'text-source', mediaKind: 'text' } as GenerationRun
  const output = { ...generatedImageArtifact(workflow, run, 'text-artifact'), nodeId: 'text-source', mediaKind: 'text', contentIdentity: contentIdentity('Original text'), locator: { kind: 'controlled_local', url: 'hoodmagic-workbench://original/text' } } as GenerationArtifact
  const read = vi.fn(async () => 'Original text' as string | undefined)
  const guard = new GenerationGraphSubmissionGuard({ queries: { getSelection: async () => undefined, getRun: async () => run, getArtifacts: async () => [output] } as unknown as GenerationQueryService, capabilitiesFor: () => videoExecutorCapabilities, resolveCatalogCapability: async () => catalogCapability, resolveCatalogCapabilityForIdentity: async () => catalogCapability, resolveTextArtifact: read })
  const accepted = await guard.compileMainAuthoredVideoCommand({ commandId: 'managed-text', workflowId: workflow.id, nodeId: 'video-1', expectedNodeRevision: workflow.revision }, workflow)
  const target = { ...accepted, id: 'target-run', status: 'accepted', artifactIds: [] } as unknown as GenerationRun
  await expect(guard.validate(target)).resolves.toEqual({ ok: true })
  read.mockResolvedValue(undefined)
  await expect(guard.validate(target)).resolves.toMatchObject({ ok: false })
  read.mockResolvedValue('Changed text')
  await expect(guard.validate(target)).resolves.toMatchObject({ ok: false })
})
