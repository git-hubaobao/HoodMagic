import type { GenerationArtifact, GenerationRun, GenerationSelection } from '@hoodmagic/generation-core'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { ImageGenerationRuntime } from './ImageGenerationRuntime'

const now = '2026-07-28T00:00:00.000Z'
const run = (id: string, submissionSequence = 0, mediaKind: GenerationRun['mediaKind'] = 'image'): GenerationRun => ({
  id,
  commandId: `command-${id}`,
  commandFingerprint: `fingerprint-${id}`,
  workflowId: 'workflow-1',
  nodeId: 'image-1',
  mediaKind,
  status: 'succeeded',
  revision: 5,
  submissionSequence,
  inputSnapshot: {},
  configurationSnapshot: {},
  submittedBy: 'user',
  expectedNodeRevision: 3,
  artifactIds: [`artifact-${id}`],
  acceptedAt: now,
  updatedAt: now,
  completedAt: now,
})

const artifact = (owner: GenerationRun): GenerationArtifact => ({
  id: `artifact-${owner.id}`,
  runId: owner.id,
  workflowId: owner.workflowId,
  nodeId: owner.nodeId,
  mediaKind: 'image',
  role: 'primary',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  locator: { kind: 'controlled_local', url: `hoodmagic-image://artifact/artifact-${owner.id}` },
  contentIdentity: `sha256:${'a'.repeat(64)}`,
  metadata: {},
  createdAt: now,
})

const setup = () => {
  const older = run('older', 0)
  const newer = { ...run('newer', 1), outputSummary: { failedOutputCount: 1 } }
  const selected = artifact(older)
  const selection: GenerationSelection = {
    id: 'selection-1',
    workflowId: 'workflow-1',
    nodeId: 'image-1',
    policy: 'pinned',
    availability: 'available',
    runId: older.id,
    artifactId: selected.id,
    submissionSequence: older.submissionSequence,
    acceptedAt: older.acceptedAt,
    revision: 1,
    hasNewerVersion: true,
    updatedAt: now,
  }
  const host = {
    start: vi.fn(async (command) => run(command.commandId)),
    retry: vi.fn(async () => newer),
    cancel: vi.fn(async () => ({ ...newer, status: 'cancelled' as const })),
    pinArtifact: vi.fn(async () => selection),
    resumeAutoSelection: vi.fn(async () => ({ ...selection, policy: 'auto_latest_success' as const })),
    waitForIdle: vi.fn(async () => undefined),
    queries: {
      requireRun: vi.fn(async (runId: string) => (runId === 'text-run' ? run('text-run', 0, 'text') : older)),
      listNodeRuns: vi.fn(async () => ({ items: [older, newer], nextCursor: undefined })),
      getSelection: vi.fn(async () => selection),
      getArtifacts: vi.fn(async (runId: string) => [artifact(runId === older.id ? older : newer)]),
    },
  }
  const imageBinding = {
    providerProfileId: 'profile-1',
    modelConfigId: 'model-1',
    providerConnectionId: 'connection-1' as string,
    adapterId: 'openai.images' as const,
    contractVersion: 1 as const,
    upstreamModel: 'gpt-image-1',
    capabilityFingerprint: 'a'.repeat(64),
    capabilities: { textToImage: true, referenceImage: true, maskedEdit: true },
  } as const
  const resolveRuntimeBinding = vi.fn(async (_modelConfigId: string) => imageBinding)
  const getWorkflow = vi.fn(
    async () =>
      ({
        id: 'workflow-1',
        projectId: 'project-1',
        name: 'Workflow',
        version: 1,
        revision: 3,
        viewport: { x: 0, y: 0, zoom: 1 },
        nodes: [
          {
            id: 'image-1',
            type: 'image_generation',
            position: { x: 0, y: 0 },
            data: {
              label: 'Image',
              providerProfileId: 'profile-1',
              modelConfigId: 'model-1',
              size: '1024x1024',
              quality: 'high',
              outputFormat: 'png',
              count: 2,
              functionMode: 'image_editor',
            },
          },
        ],
        edges: [],
        createdAt: now,
        updatedAt: now,
      }) as WorkflowDocument,
  )
  const runtime = new ImageGenerationRuntime({
    host: host as never,
    getWorkflow,
    resolveRuntimeBinding,
  })
  return { getWorkflow, host, imageBinding, newer, older, resolveRuntimeBinding, runtime, selected, selection }
}

describe('ImageGenerationRuntime', () => {
  it('starts an immutable canonical image run with catalog-owned capabilities', async () => {
    const { host, resolveRuntimeBinding, runtime } = setup()
    await runtime.start({
      commandId: 'start-1',
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      expectedNodeRevision: 3,
      prompt: 'A lighthouse',
      mode: { type: 'text_to_image' },
      providerProfileId: 'profile-1',
      modelConfigId: 'model-1',
      size: '1024x1024',
      quality: 'high',
      outputFormat: 'png',
      count: 2,
    })

    expect(resolveRuntimeBinding).toHaveBeenCalledWith('model-1')
    expect(host.start).toHaveBeenCalledWith(
      expect.objectContaining({
        mediaKind: 'image',
        inputSnapshot: { prompt: 'A lighthouse', mode: { type: 'text_to_image' } },
        configurationSnapshot: expect.objectContaining({
          providerConnectionId: 'connection-1',
          adapterId: 'openai.images',
          contractVersion: 1,
          upstreamModel: 'gpt-image-1',
          capabilityFingerprint: 'a'.repeat(64),
          capabilities: { text_to_image: true, image_to_image: true, edit: true, variation: false },
        }),
      }),
    )
  })

  it('persists the Main-compiled prompt and ordered bindings instead of Renderer-supplied transport data', async () => {
    const fixture = setup()
    const compiled = {
      prompt: 'Authoritative connected prompt',
      mode: {
        type: 'image_to_image' as const,
        input: {
          kind: 'asset' as const,
          origin: 'uploaded_asset' as const,
          assetId: 'asset-1',
          contentIdentity: `sha256:${'a'.repeat(64)}`,
          contentHash: 'a'.repeat(64),
        },
      },
    }
    const compileInput = vi.fn(async () => compiled)
    const runtime = new ImageGenerationRuntime({
      host: fixture.host as never,
      getWorkflow: fixture.getWorkflow,
      resolveRuntimeBinding: fixture.resolveRuntimeBinding,
      compileInput,
    })

    await runtime.start({
      commandId: 'start-compiled',
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      expectedNodeRevision: 3,
      prompt: 'Renderer prompt',
      mode: { type: 'text_to_image' },
      providerProfileId: 'profile-1',
      modelConfigId: 'model-1',
      size: '1024x1024',
      quality: 'high',
      outputFormat: 'png',
      count: 2,
    })

    expect(compileInput).toHaveBeenCalledWith(expect.objectContaining({ id: 'workflow-1' }), 'image-1', 'required')
    expect(fixture.host.start).toHaveBeenCalledWith(expect.objectContaining({ inputSnapshot: compiled }))
  })

  it('preserves an explicit masked edit snapshot and forces one output without graph recompilation', async () => {
    const fixture = setup()
    const compileInput = vi.fn()
    const runtime = new ImageGenerationRuntime({
      host: fixture.host as never,
      getWorkflow: fixture.getWorkflow,
      resolveRuntimeBinding: fixture.resolveRuntimeBinding,
      compileInput,
    })
    const input = {
      kind: 'managed_input' as const,
      inputId: 'a'.repeat(64),
      contentHash: 'a'.repeat(64),
      contentIdentity: `sha256:${'a'.repeat(64)}`,
      mimeType: 'image/png' as const,
      width: 2,
      height: 2,
      sizeBytes: 128,
    }
    const mask = {
      ...input,
      inputId: 'b'.repeat(64),
      contentHash: 'b'.repeat(64),
      contentIdentity: `sha256:${'b'.repeat(64)}`,
    }

    await runtime.start({
      commandId: 'start-edit',
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      expectedNodeRevision: 3,
      prompt: 'Replace the selected area',
      mode: { type: 'edit', image: input, mask },
      providerProfileId: 'profile-1',
      modelConfigId: 'model-1',
      size: '1024x1024',
      quality: 'high',
      outputFormat: 'png',
      count: 1,
    })

    expect(compileInput).not.toHaveBeenCalled()
    expect(fixture.host.start).toHaveBeenCalledWith(
      expect.objectContaining({
        inputSnapshot: { prompt: 'Replace the selected area', mode: { type: 'edit', image: input, mask } },
        configurationSnapshot: expect.objectContaining({ count: 1 }),
      }),
    )
  })

  it('rejects explicit edits from non-editor nodes before creating a run', async () => {
    const fixture = setup()
    const document = await fixture.getWorkflow()
    fixture.getWorkflow.mockResolvedValueOnce({
      ...document,
      nodes: document.nodes.map((node) =>
        node.type === 'image_generation'
          ? { ...node, data: { ...node.data, functionMode: 'generate' as const } }
          : node,
      ),
    })
    const input = {
      kind: 'managed_input' as const,
      inputId: 'a'.repeat(64),
      contentHash: 'a'.repeat(64),
      contentIdentity: `sha256:${'a'.repeat(64)}`,
      mimeType: 'image/png' as const,
      width: 2,
      height: 2,
      sizeBytes: 128,
    }

    await expect(
      fixture.runtime.start({
        commandId: 'start-invalid-edit',
        workflowId: 'workflow-1',
        nodeId: 'image-1',
        expectedNodeRevision: 3,
        prompt: 'Replace the selected area',
        mode: { type: 'edit', image: input },
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      }),
    ).rejects.toThrow('configuration changed')
    expect(fixture.host.start).not.toHaveBeenCalled()
  })

  it('fails closed on variation before consulting workflow or provider state', async () => {
    const fixture = setup()
    const input = {
      kind: 'managed_input' as const,
      inputId: 'a'.repeat(64),
      contentHash: 'a'.repeat(64),
      contentIdentity: `sha256:${'a'.repeat(64)}`,
      mimeType: 'image/png' as const,
      width: 2,
      height: 2,
      sizeBytes: 128,
    }

    await expect(
      fixture.runtime.start({
        commandId: 'start-variation',
        workflowId: 'workflow-1',
        nodeId: 'image-1',
        expectedNodeRevision: 3,
        prompt: 'Variation',
        mode: { type: 'variation', image: input },
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 2,
      }),
    ).rejects.toThrow('no provider variation contract')
    expect(fixture.getWorkflow).not.toHaveBeenCalled()
    expect(fixture.resolveRuntimeBinding).not.toHaveBeenCalled()
    expect(fixture.host.start).not.toHaveBeenCalled()
  })

  it('persists managed image inputs through the Main-owned store dependency', async () => {
    const fixture = setup()
    const descriptor = {
      kind: 'managed_input' as const,
      inputId: 'a'.repeat(64),
      contentHash: 'a'.repeat(64),
      contentIdentity: `sha256:${'a'.repeat(64)}`,
      mimeType: 'image/png' as const,
      width: 2,
      height: 2,
      sizeBytes: 128,
    }
    const persistInput = vi.fn(async () => descriptor)
    const runtime = new ImageGenerationRuntime({
      host: fixture.host as never,
      getWorkflow: fixture.getWorkflow,
      resolveRuntimeBinding: fixture.resolveRuntimeBinding,
      persistInput,
    })
    const bytes = new Uint8Array([1, 2, 3])

    await expect(runtime.persistInput({ kind: 'bytes', bytes, expectedMimeType: 'image/png' })).resolves.toBe(
      descriptor,
    )
    expect(persistInput).toHaveBeenCalledExactlyOnceWith({
      kind: 'bytes',
      bytes,
      expectedMimeType: 'image/png',
    })
  })

  it('returns ordered history and the selected artifact from unified queries', async () => {
    const { runtime, selected } = setup()
    await expect(runtime.getNodeView('workflow-1', 'image-1')).resolves.toMatchObject({
      runtimeV2Enabled: true,
      runs: [{ id: 'newer', outputSummary: { failedOutputCount: 1 } }, { id: 'older' }],
      selection: { artifactId: selected.id },
      activeArtifact: { id: selected.id },
    })
  })

  it('rejects retry and cancel ownership across media kinds', async () => {
    const { host, runtime } = setup()
    await expect(runtime.retrySameSnapshot('text-run', 'retry-1')).rejects.toThrow('not owned by the image runtime')
    await expect(runtime.cancel('text-run', 'cancel-1')).rejects.toThrow('not owned by the image runtime')
    expect(host.retry).not.toHaveBeenCalled()
    expect(host.cancel).not.toHaveBeenCalled()
  })

  it('re-resolves the frozen V5 identity before directly retrying the same image snapshot', async () => {
    const { host, runtime, resolveRuntimeBinding } = setup()
    const source = {
      ...run('source', 0, 'image'),
      configurationSnapshot: {
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        providerConnectionId: 'connection-1',
        adapterId: 'openai.images',
        contractVersion: 1,
        upstreamModel: 'gpt-image-1',
        capabilityFingerprint: 'a'.repeat(64),
      },
    }
    host.queries.requireRun.mockResolvedValueOnce(source)

    await runtime.retrySameSnapshot(source.id, 'retry-1')

    expect(resolveRuntimeBinding).toHaveBeenCalledWith('model-1')
    expect(host.retry).toHaveBeenCalledWith(expect.objectContaining({ sourceRunId: source.id, mode: 'same_snapshot' }))
  })

  it('rejects a legacy or changed image binding before directly retrying', async () => {
    const { host, imageBinding, runtime, resolveRuntimeBinding } = setup()
    const legacy = run('legacy', 0, 'image')
    host.queries.requireRun.mockResolvedValueOnce(legacy)
    await expect(runtime.retrySameSnapshot(legacy.id, 'retry-legacy')).rejects.toMatchObject({
      code: 'model_protocol_retired',
    })
    expect(host.retry).not.toHaveBeenCalled()

    const source = {
      ...run('source', 0, 'image'),
      configurationSnapshot: {
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        providerConnectionId: 'connection-1',
        adapterId: 'openai.images',
        contractVersion: 1,
        upstreamModel: 'gpt-image-1',
        capabilityFingerprint: 'a'.repeat(64),
      },
    }
    host.queries.requireRun.mockResolvedValueOnce(source)
    resolveRuntimeBinding.mockResolvedValueOnce({
      ...imageBinding,
      providerConnectionId: 'different-connection',
    })

    await expect(runtime.retrySameSnapshot(source.id, 'retry-changed')).rejects.toMatchObject({
      code: 'model_runtime_binding_changed',
    })
    expect(host.retry).not.toHaveBeenCalled()
  })

  it('keeps the rollback flag read-only by rejecting new V2 writes', async () => {
    const fixture = setup()
    const runtime = new ImageGenerationRuntime({
      host: fixture.host as never,
      getWorkflow: fixture.getWorkflow,
      resolveRuntimeBinding: fixture.resolveRuntimeBinding,
      runtimeV2Enabled: false,
    })
    await expect(runtime.retrySameSnapshot('older', 'retry-disabled')).rejects.toThrow('disabled')
    expect(fixture.host.retry).not.toHaveBeenCalled()
  })
})
