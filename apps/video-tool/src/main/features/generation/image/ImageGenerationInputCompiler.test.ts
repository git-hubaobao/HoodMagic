import type { GenerationArtifact, GenerationRun, GenerationSelection } from '@hoodmagic/generation-core'
import { createPrimaryWorkflow, type WorkflowDocument, type WorkflowNodeRun } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { ImageGenerationInputCompiler } from './ImageGenerationInputCompiler'

const now = '2026-07-28T00:00:00.000Z'
const hash = (character: string): string => character.repeat(64)

const artifact = (overrides: Partial<GenerationArtifact> = {}): GenerationArtifact => ({
  id: 'artifact-v2',
  runId: 'run-v2',
  workflowId: 'workflow-1',
  nodeId: 'image-source',
  mediaKind: 'image',
  role: 'primary',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/artifact-v2' },
  contentIdentity: `sha256:${hash('a')}`,
  metadata: { contentHash: hash('a') },
  origin: 'provider_generation',
  createdAt: now,
  ...overrides,
})

const workflow = (): WorkflowDocument => ({
  ...createPrimaryWorkflow('workflow-1', now),
  id: 'workflow-1',
  revision: 7,
  nodes: [
    {
      id: 'prompt-1',
      type: 'prompt',
      position: { x: 0, y: 0 },
      data: { label: 'Prompt', text: 'Connected prompt' },
    },
    {
      id: 'image-source',
      type: 'image_generation',
      position: { x: 0, y: 100 },
      data: {
        label: 'Source',
        prompt: 'source',
        providerProfileId: 'provider-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
    },
    {
      id: 'asset-source',
      type: 'image_asset',
      position: { x: 0, y: 200 },
      data: {
        assetId: 'asset-1',
        assetUrl: 'https://assets.example.test/stable/asset-1',
        name: 'Asset',
        status: 'Active',
        namespace: 'hoodmagic',
      },
    },
    {
      id: 'image-target',
      type: 'image_generation',
      position: { x: 300, y: 100 },
      data: {
        label: 'Target',
        providerProfileId: 'provider-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
    },
  ],
  edges: [
    {
      id: 'edge-prompt',
      sourceNodeId: 'prompt-1',
      sourceHandle: 'text',
      targetNodeId: 'image-target',
      targetHandle: 'prompt',
      order: 0,
    },
    {
      id: 'edge-generated',
      sourceNodeId: 'image-source',
      sourceHandle: 'image',
      targetNodeId: 'image-target',
      targetHandle: 'referenceImages',
      order: 0,
    },
    {
      id: 'edge-asset',
      sourceNodeId: 'asset-source',
      sourceHandle: 'image',
      targetNodeId: 'image-target',
      targetHandle: 'referenceImages',
      order: 1,
    },
  ],
})

const setup = (selectedArtifact: GenerationArtifact = artifact()) => {
  const dependencies = {
    generation: {
      getRun: vi.fn(async (runId: string) => ({
        id: runId,
        commandId: `command-${runId}`,
        commandFingerprint: `fingerprint-${runId}`,
        workflowId: selectedArtifact.workflowId,
        nodeId: selectedArtifact.nodeId,
        mediaKind: 'image' as const,
        status: 'succeeded' as const,
        revision: 1,
        submissionSequence: 1,
        inputSnapshot: {},
        configurationSnapshot: {},
        submittedBy: 'user' as const,
        expectedNodeRevision: 1,
        artifactIds: [selectedArtifact.id],
        acceptedAt: now,
        updatedAt: now,
        completedAt: now,
      })),
      getSelection: vi.fn<(workflowId: string, nodeId: string) => Promise<GenerationSelection | undefined>>(
        async () => ({
          id: 'selection-1',
          workflowId: 'workflow-1',
          nodeId: 'image-source',
          policy: 'auto_latest_success' as const,
          runId: selectedArtifact.runId,
          artifactId: selectedArtifact.id,
          submissionSequence: 1,
          availability: 'available' as const,
          hasNewerVersion: false,
          revision: 1,
          updatedAt: now,
        }),
      ),
      getArtifacts: vi.fn(async () => [selectedArtifact]),
    },
    legacyRuns: {
      getRun: vi.fn<(workflowId: string, runId: string) => Promise<WorkflowNodeRun>>(),
    },
    resolveAsset: vi.fn(async () => ({
      id: 'asset-1',
      name: 'Asset',
      assetType: 'Image' as const,
      status: 'Active' as const,
      contentIdentity: `sha256:${hash('b')}`,
      contentHash: hash('b'),
      mimeType: 'image/png' as const,
      sizeBytes: 10,
      remoteUrl: 'https://cdn.example.test/asset.png',
    })),
    resolveActiveText: vi.fn(async () => undefined),
  }
  return { dependencies, compiler: new ImageGenerationInputCompiler(dependencies) }
}

const pinnedEdgeSetup = async () => {
  const current = artifact()
  const retained = artifact({
    id: 'artifact-transferred-v1',
    runId: 'run-transferred-v1',
    origin: 'transferred_generation',
    contentIdentity: `sha256:${hash('c')}`,
    metadata: { contentHash: hash('c') },
  })
  const base = setup(current)
  const currentRun = await base.dependencies.generation.getRun(current.runId)
  const retainedRun: GenerationRun = {
    ...currentRun,
    id: retained.runId,
    purpose: 'result_transfer',
    artifactIds: [retained.id],
  }
  const dependencies = {
    ...base.dependencies,
    generation: {
      ...base.dependencies.generation,
      getRun: vi.fn<(runId: string) => Promise<GenerationRun | undefined>>(async (runId) =>
        runId === retained.runId ? retainedRun : currentRun,
      ),
      getArtifacts: vi.fn<(runId: string) => Promise<GenerationArtifact[]>>(async (runId) =>
        runId === retained.runId ? [retained] : [current],
      ),
    },
  }
  const document = workflow()
  document.edges = document.edges
    .filter((edge) => edge.id !== 'edge-asset')
    .map((edge) =>
      edge.id === 'edge-generated'
        ? {
            ...edge,
            binding: {
              mode: 'pinned' as const,
              sourceNodeId: 'image-source',
              runId: retained.runId,
              artifactId: retained.id,
              contentIdentity: retained.contentIdentity,
            },
          }
        : edge,
    )
  return { document, retained, retainedRun, dependencies, compiler: new ImageGenerationInputCompiler(dependencies) }
}

describe('ImageGenerationInputCompiler', () => {
  it('compiles the edge-pinned transferred V1 rather than the standard source node active V2', async () => {
    const f = await pinnedEdgeSetup()
    await expect(f.compiler.compile(f.document, 'image-target')).resolves.toEqual({
      prompt: 'Connected prompt',
      mode: {
        type: 'image_to_image',
        input: {
          kind: 'generation_artifact',
          origin: 'transferred_generation',
          artifactId: f.retained.id,
          runId: f.retained.runId,
          contentIdentity: f.retained.contentIdentity,
          contentHash: hash('c'),
        },
      },
    })
    expect(f.dependencies.generation.getSelection).not.toHaveBeenCalled()
    expect(f.dependencies.generation.getRun).toHaveBeenCalledWith(f.retained.runId)
    expect(f.dependencies.legacyRuns.getRun).not.toHaveBeenCalled()
  })

  it.each(['run', 'artifact', 'artifact_owner', 'purpose', 'binding_owner', 'identity'] as const)(
    'rejects an invalid pinned %s without consulting or substituting healthy active V2',
    async (failure) => {
      const f = await pinnedEdgeSetup()
      if (failure === 'run') f.dependencies.generation.getRun.mockResolvedValue(undefined)
      if (failure === 'artifact') f.dependencies.generation.getArtifacts.mockResolvedValue([])
      if (failure === 'artifact_owner')
        f.dependencies.generation.getArtifacts.mockResolvedValue([{ ...f.retained, workflowId: 'another-canvas' }])
      if (failure === 'purpose')
        f.dependencies.generation.getRun.mockResolvedValue({ ...f.retainedRun, purpose: 'generation' })
      if (failure === 'binding_owner' || failure === 'identity') {
        f.document.edges = f.document.edges.map((edge) =>
          edge.binding?.mode === 'pinned'
            ? {
                ...edge,
                binding: {
                  ...edge.binding,
                  ...(failure === 'binding_owner'
                    ? { sourceNodeId: 'another-node' }
                    : { contentIdentity: `sha256:${hash('d')}` }),
                },
              }
            : edge,
        )
      }
      await expect(f.compiler.compile(f.document, 'image-target')).rejects.toThrow()
      expect(f.dependencies.generation.getSelection).not.toHaveBeenCalled()
      expect(f.dependencies.legacyRuns.getRun).not.toHaveBeenCalled()
    },
  )

  it('compiles connected prompt and ordered V2-generation plus asset bindings', async () => {
    const { compiler } = setup()

    await expect(compiler.compile(workflow(), 'image-target')).resolves.toEqual({
      prompt: 'Connected prompt',
      mode: {
        type: 'image_to_image',
        input: {
          kind: 'generation_artifact',
          origin: 'provider_generation',
          artifactId: 'artifact-v2',
          runId: 'run-v2',
          contentIdentity: `sha256:${hash('a')}`,
          contentHash: hash('a'),
        },
        additionalInputs: [
          {
            kind: 'asset',
            origin: 'uploaded_asset',
            assetId: 'asset-1',
            contentIdentity: `sha256:${hash('b')}`,
            contentHash: hash('b'),
          },
        ],
      },
    })
  })

  it('does not fall back to legacy node fields when an authoritative V2 selection is stale', async () => {
    const stale = artifact({ workflowId: 'foreign-workflow' })
    const document = workflow()
    document.nodes = document.nodes.map((node) =>
      node.id === 'image-source' && node.type === 'image_generation'
        ? { ...node, data: { ...node.data, selectedRunId: 'legacy-run', selectedOutputId: 'legacy-output' } }
        : node,
    )
    const { compiler, dependencies } = setup(stale)

    await expect(compiler.compile(document, 'image-target')).rejects.toThrow('stale or unavailable')
    expect(dependencies.legacyRuns.getRun).not.toHaveBeenCalled()
  })

  it('propagates V2 selection query failures without consulting legacy runs', async () => {
    const document = workflow()
    document.nodes = document.nodes.map((node) =>
      node.id === 'image-source' && node.type === 'image_generation'
        ? { ...node, data: { ...node.data, selectedRunId: 'legacy-run', selectedOutputId: 'legacy-output' } }
        : node,
    )
    const { compiler, dependencies } = setup()
    dependencies.generation.getSelection.mockRejectedValueOnce(new Error('generation repository unavailable'))

    await expect(compiler.compile(document, 'image-target')).rejects.toThrow('generation repository unavailable')
    expect(dependencies.legacyRuns.getRun).not.toHaveBeenCalled()
  })

  it('resolves a V2 image result from its pinned binding without any copied locator', async () => {
    const document = workflow()
    document.nodes.push({
      id: 'image-result-v2',
      type: 'image_result',
      position: { x: 150, y: 250 },
      data: {
        name: 'Pinned V2 result',
        binding: {
          mode: 'pinned',
          sourceNodeId: 'image-source',
          runId: 'run-v2',
          artifactId: 'artifact-v2',
        },
      },
    })
    document.edges = document.edges.map((edge) =>
      edge.id === 'edge-generated' ? { ...edge, sourceNodeId: 'image-result-v2' } : edge,
    )
    const { compiler } = setup()

    await expect(compiler.compile(document, 'image-target')).resolves.toMatchObject({
      mode: {
        input: {
          kind: 'generation_artifact',
          runId: 'run-v2',
          artifactId: 'artifact-v2',
        },
      },
    })
  })

  it('normalizes an uploaded remote-reference Selection to its verified asset binding', async () => {
    const uploaded = artifact({
      origin: 'uploaded_asset',
      role: 'uploaded_asset',
      locator: { kind: 'remote_reference', url: 'https://canvas-assets.example.test/input/source.png' },
      metadata: {
        assetId: 'asset-uploaded-1',
        assetType: 'Image',
        contentHash: hash('c'),
        mimeType: 'image/png',
        sizeBytes: 10,
        sourceKind: 'asset',
      },
      contentIdentity: `sha256:${hash('c')}`,
    })
    const { compiler } = setup(uploaded)

    await expect(compiler.compile(workflow(), 'image-target')).resolves.toMatchObject({
      mode: {
        type: 'image_to_image',
        input: {
          kind: 'asset',
          origin: 'uploaded_asset',
          assetId: 'asset-uploaded-1',
          contentIdentity: `sha256:${hash('c')}`,
          contentHash: hash('c'),
        },
      },
    })
  })

  it('uses an explicit legacy compatibility binding only when no V2 selection exists', async () => {
    const document = workflow()
    document.nodes = document.nodes.map((node) =>
      node.id === 'image-source' && node.type === 'image_generation'
        ? { ...node, data: { ...node.data, selectedRunId: 'legacy-run', selectedOutputId: 'legacy-output' } }
        : node,
    )
    const { compiler, dependencies } = setup()
    dependencies.generation.getSelection.mockResolvedValueOnce(undefined)
    dependencies.legacyRuns.getRun.mockResolvedValueOnce({
      mediaKind: 'image',
      id: 'legacy-run',
      commandId: 'command-legacy',
      workflowId: 'workflow-1',
      nodeId: 'image-source',
      status: 'succeeded',
      inputSnapshot: {
        promptNodeId: 'prompt-1',
        prompt: 'source',
        references: [],
        providerProfileId: 'provider-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
      inputFingerprint: 'fingerprint',
      taskId: 'task-legacy',
      output: {
        artifacts: [
          {
            source: {
              kind: 'image_node_run',
              workflowId: 'workflow-1',
              runId: 'legacy-run',
              outputId: 'legacy-output',
              artifactId: 'legacy-artifact',
            },
            outputIndex: 0,
            contentHash: hash('b'),
            snapshot: {
              id: 'legacy-artifact',
              taskId: 'task-legacy',
              outputId: 'legacy-output',
              outputIndex: 0,
              fileUrl: 'hoodmagic-image://artifact/legacy-artifact',
              mimeType: 'image/png',
              sizeBytes: 10,
              source: 'provider_base64',
              contentHash: hash('b'),
              contentIdentity: `sha256:${hash('b')}`,
              promotions: [],
              createdAt: now,
            },
          },
        ],
        createdAt: now,
      },
      createdAt: now,
      updatedAt: now,
      completedAt: now,
    })

    const compiled = await compiler.compile(document, 'image-target')

    expect(compiled.mode).toMatchObject({
      input: {
        kind: 'legacy_artifact',
        legacyArtifactId: 'legacy-artifact',
        contentHash: hash('b'),
      },
    })
  })
})

describe('catalog-owned optional image prompts', () => {
  it.each(['optional', 'none'] as const)('accepts an empty %s prompt only with exactly one authoritative image', async policy => {
    const { compiler } = setup()
    const document = workflow()
    document.edges = document.edges.filter(edge => edge.id === 'edge-asset')
    expect((await compiler.compile(document, 'image-target', policy)).prompt).toBe('')
    await expect(compiler.compile(document, 'image-target')).rejects.toThrow('non-empty prompt')
    document.edges = []
    await expect(compiler.compile(document, 'image-target', policy)).rejects.toThrow('exactly one reference')
  })
  it('rejects nonempty text for a no-prompt service rather than discarding it', async () => {
    const { compiler } = setup()
    const document = workflow()
    document.edges = document.edges.filter(edge => edge.id !== 'edge-generated')
    await expect(compiler.compile(document, 'image-target', 'none')).rejects.toThrow('does not accept a prompt')
  })
})
