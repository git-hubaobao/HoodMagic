import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import { compileCanvasGraphGenerationInput, createPrimaryWorkflow, type WorkflowDocument, type WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import { frameFixture } from '@hoodmagic/video-core/src/test-support/frameInputsFixture'
import { describe, expect, it, vi } from 'vitest'
import { CanvasGenerationBindingResolver } from '../features/generation/canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../features/generation/canvas/CanvasGenerationPreflightService'
import {
  normalizeVideoGenerationReferences,
  parseVideoGenerationInputSnapshot,
  videoGenerationBindingsFromReferences,
} from '../features/generation/video/VideoGenerationInputReferences'
import { validateCanvasFrameInputChanges } from './CanvasFrameInputValidation'
import { WorkflowRepository } from './workflowRepository'

const target = (workflow: WorkflowDocument) =>
  workflow.nodes.find((node) => node.id === 'video') as WorkflowVideoGenerationNode
const state = () => {
  const runs: GenerationRun[] = ['A', 'B'].map((id) => ({
    id: id === 'A' ? 'A-V1' : 'B-V2',
    workflowId: 'frames',
    nodeId: id,
    commandId: `command-${id}`,
    commandFingerprint: `fingerprint-${id}`,
    revision: 1,
    inputSnapshot: {},
    configurationSnapshot: {},
    submittedBy: 'user',
    expectedNodeRevision: 0,
    mediaKind: 'image',
    status: 'succeeded',
    artifactIds: [id === 'A' ? 'A-V1-image-2' : 'B-V2-image'],
    acceptedAt: '2026-10-06T00:00:00.000Z',
    updatedAt: '2026-10-06T00:00:00.000Z',
    submissionSequence: 1,
  }))
  const artifacts = runs.map(
    (run) =>
      ({
        id: run.artifactIds[0],
        runId: run.id,
        workflowId: run.workflowId,
        nodeId: run.nodeId,
        mediaKind: 'image',
        availability: 'available',
        origin: 'provider_generation',
        contentIdentity: `sha256:${(run.nodeId === 'A' ? 'a' : 'b').repeat(64)}`,
        role: 'image',
        outputIndex: 0,
        isPrimary: true,
        metadata: { contentHash: (run.nodeId === 'A' ? 'a' : 'b').repeat(64) },
        locator: { kind: 'controlled_local', url: `hoodmagic-image://artifact/${run.artifactIds[0]}` },
        createdAt: '',
      }) as GenerationArtifact,
  )
  const getRun = vi.fn(async (id: string) => runs.find((run) => run.id === id))
  const getArtifacts = vi.fn(async (id: string) => artifacts.filter((artifact) => artifact.runId === id))
  return {
    runs,
    artifacts,
    dependencies: {
      getRun,
      getArtifacts,
      getAsset: vi.fn(),
      verifyAssetIdentity: vi.fn(),
      verifyArtifactIdentity: vi.fn(
        async (artifact: GenerationArtifact): Promise<string | undefined> => artifact.contentIdentity,
      ),
    },
  }
}
const empty = (workflow: WorkflowDocument) => {
  const current = structuredClone(workflow)
  target(current).data.frameInputs = { version: 1, slots: [] }
  return current
}

describe('Main Canvas frame ownership and exact references', () => {
  it('verifies a selected asset against its real node/asset identity and rejects an unavailable original', async () => {
    const f = state(),
      next = frameFixture(),
      before = empty(next)
    next.nodes[0] = {
      id: 'A',
      type: 'image_asset',
      position: { x: 0, y: 0 },
      data: {
        assetId: 'asset-A',
        assetUrl: 'hoodmagic-image://artifact/asset-A',
        name: 'Asset A',
        status: 'Active',
        namespace: 'public',
      },
    }
    const slots = target(next).data.frameInputs!.slots
    target(next).data.frameInputs = {
      version: 1,
      slots: [{ ...slots[0]!, source: { kind: 'asset', assetId: 'asset-A' } }, slots[1]!],
    }
    const getAsset = vi.fn(async () => ({
      id: 'asset-A',
      name: 'A',
      assetUrl: 'hoodmagic-image://artifact/asset-A',
      assetType: 'Image' as const,
      status: 'Active' as const,
    }))
    const verifyAssetIdentity = vi.fn(async () => `sha256:${'a'.repeat(64)}`)
    const accepted = await validateCanvasFrameInputChanges(before, next, {
      ...f.dependencies,
      getAsset,
      verifyAssetIdentity,
    })
    expect(target(accepted).data.frameInputs!.slots[0]).toMatchObject({
      source: { kind: 'asset', assetId: 'asset-A' },
      contentIdentity: `sha256:${'a'.repeat(64)}`,
    })
    expect(verifyAssetIdentity).toHaveBeenCalledExactlyOnceWith(next.id, 'asset-A')
    await expect(
      validateCanvasFrameInputChanges(before, next, {
        ...f.dependencies,
        verifyAssetIdentity,
        getAsset: async () => ({ ...(await getAsset()), originalAvailability: 'missing' }),
      }),
    ).rejects.toThrow('unavailable')
    await expect(
      validateCanvasFrameInputChanges(before, next, {
        ...f.dependencies,
        verifyAssetIdentity,
        getAsset: async () => ({ ...(await getAsset()), id: 'another-original' }),
      }),
    ).rejects.toThrow('unavailable')
    expect(verifyAssetIdentity).toHaveBeenCalledTimes(1)
  })

  it('rejects a differently identified run even if its returned artifact matches all other fields', async () => {
    const { runs, artifacts, dependencies } = state()
    const first = frameFixture()
    const otherRunId = 'another-run-on-A'
    const getRun = async (id: string) => id === runs[0]!.id
      ? { ...runs[0]!, id: otherRunId }
      : dependencies.getRun(id)
    const getArtifacts = async (id: string) => id === runs[0]!.id
      ? [{ ...artifacts[0]!, runId: otherRunId }]
      : dependencies.getArtifacts(id)
    await expect(validateCanvasFrameInputChanges(empty(first), first, { ...dependencies, getRun, getArtifacts }))
      .rejects.toThrow('belongs to another source')
  })
  it('preserves exact pinned A/B identities for historical reads and rejects new frame-mode submissions', async () => {
    const f = state(),
      workflow = frameFixture()
    const accepted = await validateCanvasFrameInputChanges(empty(workflow), workflow, f.dependencies)
    expect(target(accepted).data.frameInputs?.slots.map((slot) => slot.contentIdentity)).toEqual([
      `sha256:${'a'.repeat(64)}`,
      `sha256:${'b'.repeat(64)}`,
    ])
    const queries = {
      ...f.dependencies,
      getSelection: vi.fn(async () => {
        throw Error('Pinned frames must never query active selection or C.')
      }),
    }
    const resolver = new CanvasGenerationBindingResolver({ queries })
    const service = new CanvasGenerationPreflightService({
      getWorkflow: async () => accepted,
      bindings: resolver,
      resolveCatalogCapability: async () => ({
        providerId: 'fixture',
        modelId: 'fixture',
        modelConfigId: 'fixture',
        outputMediaKind: 'video',
        acceptedInputMediaKinds: ['image'],
      }),
      resolveStaticAssetContentIdentity: async () => {
        throw Error('No asset candidates should be validated.')
      },
    })
    const result = await service.preflight({
      workflowId: accepted.id,
      nodeId: 'video',
      expectedWorkflowRevision: accepted.revision,
    })
    expect(result.ok).toBe(false)
    expect(result.diagnostics).toMatchObject([{
      code: 'invalid_request', nodeId: 'video', portId: 'model', path: 'nodes.video.data.generationMode',
      message: expect.stringContaining('旧视频模式'),
    }])
    expect(result.snapshot).toBeUndefined()
    // Reconstruct historical references from Main's resolved bindings without admitting a new task.
    if (!result.bindings || !result.capability) throw new Error('Missing resolved frame bindings or capability')
    const { selections, candidates, artifacts } = result.bindings
    const compiled = compileCanvasGraphGenerationInput({
      workflow: accepted, targetNodeId: 'video', selections, candidates, artifacts, catalog: () => result.capability!,
    })
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) throw new Error('Historical frame references did not compile')
    const refs = normalizeVideoGenerationReferences(compiled.snapshot.references, 'first_last_frame', true)!
    const canonical = videoGenerationBindingsFromReferences(refs)!
    expect(parseVideoGenerationInputSnapshot({ prompt: 'Animate', references: canonical })?.references).toEqual(
      canonical,
    )
    expect(
      canonical.map((ref) => [ref.kind === 'generation_artifact' ? ref.artifactId : ref.kind === 'asset' ? ref.assetId : ref.contentId, ref.role]),
    ).toEqual([
      ['A-V1-image-2', 'first_frame'],
      ['B-V2-image', 'last_frame'],
    ])
    expect(queries.getSelection).not.toHaveBeenCalled()
    expect(f.dependencies.getRun.mock.calls.map((call) => call[0])).not.toContain('C')
  })
  it.each([
    'cross-node',
    'cross-workflow',
    'wrong-type',
    'missing-output',
    'missing-original',
    'changed-original',
    'wrong-hash',
    'forged-run',
    'forged-edge',
    'duplicate-source',
    'duplicate-role',
  ] as const)('rejects %s before writing a selection', async (variant) => {
    const f = state(),
      next = frameFixture(),
      current = empty(next)
    const slots = structuredClone(target(next).data.frameInputs!.slots).map((slot) => {
      if (slot.source.kind !== 'generation_artifact')
        throw new Error('This regression requires generated frame sources.')
      return { ...slot, source: { ...slot.source } }
    })
    const first = slots[0],
      last = slots[1]
    if (!first || !last) throw new Error('This regression requires two frame slots.')
    if (variant === 'cross-node') f.runs[0] = { ...f.runs[0]!, nodeId: 'B' }
    if (variant === 'cross-workflow') f.artifacts[0] = { ...f.artifacts[0]!, workflowId: 'another-workflow' }
    if (variant === 'wrong-type') f.artifacts[0] = { ...f.artifacts[0]!, mediaKind: 'video' }
    if (variant === 'missing-output') f.artifacts[0] = { ...f.artifacts[0]!, availability: 'missing' }
    if (variant === 'missing-original') f.dependencies.verifyArtifactIdentity.mockResolvedValue(undefined)
    if (variant === 'changed-original')
      f.dependencies.verifyArtifactIdentity.mockResolvedValue(`sha256:${'f'.repeat(64)}`)
    if (variant === 'wrong-hash') first.contentIdentity = `sha256:${'f'.repeat(64)}`
    if (variant === 'forged-run') first.source.runId = 'forged'
    if (variant === 'forged-edge') first.edgeId = 'edge-C'
    if (variant === 'duplicate-source') last.sourceNodeId = 'A'
    if (variant === 'duplicate-role') last.role = 'first_frame'
    target(next).data.frameInputs = { version: 1, slots }
    await expect(validateCanvasFrameInputChanges(current, next, f.dependencies)).rejects.toThrow()
    expect(target(current).data.frameInputs?.slots).toEqual([])
  })
  it('keeps disconnected selections on unrelated saves; clearing is explicit and cannot restore all candidates', async () => {
    const f = state(),
      accepted = await validateCanvasFrameInputChanges(empty(frameFixture()), frameFixture(), f.dependencies)
    const disconnected = { ...accepted, edges: accepted.edges.filter((edge) => edge.sourceNodeId !== 'A') }
    expect(target(await validateCanvasFrameInputChanges(accepted, disconnected)).data.frameInputs).toEqual(
      target(accepted).data.frameInputs,
    )
    const cleared = structuredClone(disconnected)
    target(cleared).data.frameInputs = { version: 1, slots: [] }
    await expect(validateCanvasFrameInputChanges(disconnected, cleared)).resolves.toMatchObject({
      nodes: expect.any(Array),
    })
    const removed = structuredClone(disconnected)
    delete target(removed).data.frameInputs
    await expect(validateCanvasFrameInputChanges(disconnected, removed)).rejects.toThrow('Clear frame slots')
  })
  it('round-trips real serialized Main commands, atomic swaps, replay and restart without retargeting versions', async () => {
    const parent = resolve('..', '..', 'tmp', 'frame')
    await mkdir(parent, { recursive: true })
    const dataDirectory = await mkdtemp(join(parent, 'persistence-'))
    const f = state(),
      initial = empty(frameFixture())
    const id = createPrimaryWorkflow(initial.projectId).id
    initial.id = id
    f.runs.splice(0, f.runs.length, ...f.runs.map((run) => ({ ...run, workflowId: id })))
    f.artifacts.splice(0, f.artifacts.length, ...f.artifacts.map((artifact) => ({ ...artifact, workflowId: id })))
    const repository = new WorkflowRepository({ dataDirectory, frameInputValidation: f.dependencies })
    const current = await repository.getPrimaryWorkflow(initial.projectId, () => initial)
    const replacement = target(frameFixture())
    const command = {
      commandId: 'select-frames',
      workflowId: current.id,
      expectedGraphRevision: 0,
      operations: [{ type: 'replace_nodes' as const, nodes: [replacement] }],
    }
    f.dependencies.verifyArtifactIdentity.mockResolvedValueOnce(undefined)
    await expect(repository.applyCanvasCommand(command)).rejects.toMatchObject({ rejection: { code: 'canvas_frame_dependency_invalid', stage: 'frame_validation' } })
    expect((await repository.getWorkflow(current.id)).revision).toBe(0)
    const chosen = await repository.applyCanvasCommand(command)
    expect((await repository.applyCanvasCommand(command)).duplicate).toBe(true)
    const pinned = target(chosen.workflow).data.frameInputs!
    const swapped = {
      ...target(chosen.workflow),
      data: {
        ...target(chosen.workflow).data,
        frameInputs: {
          version: 1 as const,
          slots: pinned.slots.map((slot) => ({
            ...slot,
            role: slot.role === 'first_frame' ? ('last_frame' as const) : ('first_frame' as const),
          })),
        },
      },
    }
    const result = await repository.applyCanvasCommand({
      commandId: 'swap-frames',
      workflowId: current.id,
      expectedGraphRevision: chosen.graphRevision,
      operations: [{ type: 'replace_nodes', nodes: [swapped] }],
    })
    expect(result.graphRevision).toBe(chosen.graphRevision + 1)
    const restarted = new WorkflowRepository({ dataDirectory, frameInputValidation: f.dependencies })
    expect(
      target(await restarted.getWorkflow(current.id)).data.frameInputs!.slots.map((slot) => slot.sourceNodeId),
    ).toEqual(['B', 'A'])
    const undo = await restarted.applyCanvasCommand({
      commandId: 'undo-swap',
      workflowId: current.id,
      expectedGraphRevision: result.graphRevision,
      operations: [{ type: 'replace_nodes', nodes: [target(chosen.workflow)] }],
    })
    expect(target(undo.workflow).data.frameInputs).toEqual(pinned)
    const redo = await restarted.applyCanvasCommand({
      commandId: 'redo-swap',
      workflowId: current.id,
      expectedGraphRevision: undo.graphRevision,
      operations: [{ type: 'replace_nodes', nodes: [target(result.workflow)] }],
    })
    expect(target(redo.workflow).data.frameInputs).toEqual(target(result.workflow).data.frameInputs)
  })
})

it('reports the exact rejected frame node, edge and role for local correction', async () => {
  const next = frameFixture(), before = empty(next), f = state()
  f.dependencies.getRun.mockResolvedValue(undefined)
  await expect(validateCanvasFrameInputChanges(before, next, f.dependencies)).rejects.toMatchObject({code: 'canvas_frame_dependency_invalid', nodeId: 'video', edgeId: 'edge-A', field: 'nodes.video.data.frameInputs.slots.first_frame', committed: false})
})
