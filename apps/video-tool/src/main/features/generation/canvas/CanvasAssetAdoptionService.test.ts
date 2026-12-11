import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { GenerationRun, GenerationSelection, NodeRunCursor } from '@hoodmagic/generation-core'
import {
  type AssetItem,
  type CanvasCommandEnvelope,
  createPrimaryWorkflow,
  type WorkflowDocument,
} from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { StaleWorkflowRevisionError } from '../../../workflows/workflowRepositoryErrors'
import type { CanvasAssetAdoptionInput } from '../GenerationRuntimeHostAssetAdoption'
import { CanvasAssetAdoptionService } from './CanvasAssetAdoptionService'
import { canvasAssetAdoptionReceipt } from './CanvasAssetAdoptionTestFixture'
import { CanvasAssetIntegrityResolver } from './CanvasAssetIntegrityResolver'

const directories: string[] = []
const root = resolve(process.cwd(), '..', '..', 'tmp')

const createDirectory = async (): Promise<string> => {
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'canvas-asset-adoption-service-'))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const workflow = (): WorkflowDocument => {
  const base = createPrimaryWorkflow('canvas-asset-adoption-service', '2026-08-14T00:00:00.000Z')
  return {
    ...base,
    revision: 4,
    nodes: [
      {
        id: 'image-1',
        type: 'image_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Image',
          prompt: 'source',
          providerProfileId: 'provider',
          modelConfigId: 'model',
          size: '1024x1024',
          quality: 'auto',
          outputFormat: 'png',
          count: 1,
        },
      },
    ],
    edges: [],
  } as WorkflowDocument
}

const createFixture = async (
  options: Readonly<{
    outside?: boolean
    adoptionFails?: boolean
    missingImageDimensions?: boolean
    selectionClearFails?: boolean
    providerSelection?: boolean
    referenceNode?: boolean
  }> = {},
) => {
  const directory = await createDirectory()
  const localFilePath = options.outside ? join(resolve(directory, '..'), 'asset-1.png') : join(directory, 'asset-1.png')
  const bytes = await (await import('sharp'))
    .default({
      create: { width: 2, height: 3, channels: 4, background: { r: 12, g: 34, b: 56, alpha: 1 } },
    })
    .png()
    .toBuffer()
  await writeFile(localFilePath, bytes)
  const asset: AssetItem = {
    id: 'asset-1',
    name: 'source.png',
    assetUrl: 'hoodmagic-image://artifact/asset-1',
    assetType: 'Image',
    status: 'Active',
    sourceType: 'local_file',
    libraryKind: 'local',
    localFilePath,
    mimeType: 'image/png',
    sizeBytes: bytes.byteLength,
    ...(options.missingImageDimensions ? {} : { width: 2, height: 3 }),
  }
  let current = workflow()
  if (options.referenceNode) {
    current = {
      ...current,
      nodes: [
        {
          id: 'image-1',
          type: 'image_asset',
          position: { x: 0, y: 0 },
          data: {
            assetId: 'placeholder:image-1',
            assetUrl: 'placeholder:image-1',
            name: 'Empty Image',
            status: 'Unknown',
            namespace: 'hoodmagic',
            placeholder: true,
          },
        },
      ],
    }
  }
  const persistVerifiedFacts = vi.fn(async ({ facts }: { facts: Record<string, unknown> }) => ({ ...asset, ...facts }))
  const applyCanvasCommand = vi.fn(async (envelope: CanvasCommandEnvelope, publication?: Readonly<{ preparePublication?: () => Promise<void> }>) => {
    await publication?.preparePublication?.()
    const operation = envelope.operations[0]
    if (!operation || operation.type !== 'replace_nodes') throw new Error('Expected a replace-nodes command.')
    current = { ...current, nodes: [...operation.nodes], revision: current.revision + 1 }
    for (const item of envelope.operations) if (item.type === 'disconnect_edges') current.edges = current.edges.filter(edge => !item.edgeIds.includes(edge.id))
    return { workflow: current, duplicate: false }
  })
  const adoptCanvasAsset = vi.fn(async (input: CanvasAssetAdoptionInput) => {
    if (options.adoptionFails) throw new Error('generation notification failed after commit')
    return canvasAssetAdoptionReceipt(input)
  })
  const selectedRun = {
    id: 'adoption-run-1',
    workflowId: current.id,
    nodeId: 'image-1',
    mediaKind: 'image',
    purpose: options.providerSelection ? 'generation' : 'asset_adoption',
    status: 'succeeded',
  }
  const selectedArtifact = {
    id: 'adoption-artifact-1',
    runId: selectedRun.id,
    workflowId: current.id,
    nodeId: 'image-1',
    origin: options.providerSelection ? 'provider_generation' : 'uploaded_asset',
    role: options.providerSelection ? 'image' : 'uploaded_asset',
    metadata: options.providerSelection ? {} : { assetId: 'asset-1' },
  }
  let currentSelection: GenerationSelection = {
    id: 'selection-1',
    workflowId: current.id,
    nodeId: 'image-1',
    policy: 'auto_latest_success' as const,
    availability: 'available' as const,
    runId: selectedRun.id,
    artifactId: selectedArtifact.id,
    revision: 1,
    hasNewerVersion: false,
    updatedAt: '2026-08-14T00:00:01.000Z',
  }
  const clearSelection = vi.fn(async () => {
    if (options.selectionClearFails) throw new Error('selection clear failed')
    currentSelection = {
      id: currentSelection.id,
      workflowId: current.id,
      nodeId: 'image-1',
      policy: 'auto_latest_success',
      availability: 'none',
      revision: currentSelection.revision + 1,
      hasNewerVersion: false,
      updatedAt: '2026-08-14T00:00:02.000Z',
    }
    return currentSelection
  })
  const listNodeRuns = vi.fn(async (_workflowId: string, _nodeId: string, _cursor?: NodeRunCursor) => ({
    items: [] as GenerationRun[],
    nextCursor: undefined as NodeRunCursor | undefined,
  }))
  const listRuns = vi.fn(async () => [] as import('@hoodmagic/video-core').WorkflowNodeRun[])
  const service = new CanvasAssetAdoptionService({
    assets: { getAsset: vi.fn(async () => asset), persistVerifiedFacts },
    assetIntegrityResolver: new CanvasAssetIntegrityResolver({
      assets: { persistVerifiedFacts },
      localAssetDirectory: directory,
    }),
    generationHost: {
      adoptCanvasAsset,
      clearSelection,
      queries: {
        listNodeRuns,
        getSelection: vi.fn(async () => currentSelection),
        getRun: vi.fn(async () => selectedRun),
        getArtifacts: vi.fn(async () => [selectedArtifact]),
      },
    } as never,
    workflows: { getWorkflow: vi.fn(async () => current), applyCanvasCommand, listRuns },
  })
  return {
    adoptCanvasAsset,
    applyCanvasCommand,
    clearSelection,
    current: () => current,
    persistVerifiedFacts,
    service,
    asset,
    contentHash: (await import('node:crypto')).createHash('sha256').update(bytes).digest('hex'),
    sizeBytes: bytes.byteLength,
    listNodeRuns,
    listRuns,
  }
}

const command = (overrides: Record<string, unknown> = {}) => ({
  commandId: 'bind-command-1',
  workflowId: 'workflow-canvas-asset-adoption-service-primary',
  nodeId: 'image-1',
  assetId: 'asset-1',
  expectedWorkflowRevision: 4,
  ...overrides,
})

describe('CanvasAssetAdoptionService', () => {
  const generated = (status: GenerationRun['status'] = 'succeeded') => ({
    id: 'provider-result', nodeId: 'image-1', purpose: 'generation', status,
    artifactIds: status === 'succeeded' ? ['retained-original'] : [],
  }) as unknown as GenerationRun

  it.each(['image_generation', 'video_generation', 'audio_generation'] as const)(
    'refuses conversion of %s with durable results without changing its original/history',
    async type => {
      const fixture = await createFixture()
      Object.assign(fixture.current().nodes[0]!, { type })
      fixture.listNodeRuns.mockResolvedValue({ items: [generated()], nextCursor: undefined })
      const before = structuredClone(fixture.current())
      await expect(fixture.service.bindAsset(command())).rejects.toMatchObject({ code: 'asset_binding_conflict' })
      await expect(fixture.service.bindAndAdopt(command({ commandId: 'adopt-late' }))).rejects.toMatchObject({ code: 'asset_binding_conflict' })
      expect(fixture.current()).toEqual(before)
      expect(fixture.persistVerifiedFacts).not.toHaveBeenCalled()
      expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
      expect(fixture.adoptCanvasAsset).not.toHaveBeenCalled()
    },
  )

  it('scans older pages, not only the latest failed run or current selection', async () => {
    const fixture = await createFixture()
    const cursor = { runId: 'older-page', submissionSequence: 1 }
    fixture.listNodeRuns.mockImplementation(async (_workflowId, _nodeId, from) =>
      from ? { items: [generated()], nextCursor: undefined } : { items: [generated('failed')], nextCursor: cursor })
    await expect(fixture.service.bindAsset(command())).rejects.toMatchObject({ code: 'asset_binding_conflict' })
    expect(fixture.listNodeRuns).toHaveBeenCalledWith(command().workflowId, 'image-1', cursor)
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it.each(['running', 'submission_unknown'] as const)('protects pending %s generation from an opened upload intent', async status => {
    const fixture = await createFixture()
    fixture.listNodeRuns.mockResolvedValue({ items: [generated(status)], nextCursor: undefined })
    await expect(fixture.service.bindAsset(command())).rejects.toMatchObject({ code: 'asset_binding_conflict' })
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it('rechecks runtime output after verifying the uploaded original', async () => {
    const fixture = await createFixture()
    fixture.persistVerifiedFacts.mockImplementationOnce(async ({ facts }) => {
      fixture.listNodeRuns.mockResolvedValue({ items: [generated()], nextCursor: undefined })
      return { ...fixture.asset, ...facts }
    })
    await expect(fixture.service.bindAsset(command())).rejects.toMatchObject({ code: 'asset_binding_conflict' })
    expect(fixture.current().nodes[0]?.type).toBe('image_generation')
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it('rechecks result admission inside the serialized publication before committing the conversion', async () => {
    const fixture = await createFixture()
    const apply = fixture.applyCanvasCommand.getMockImplementation()!
    fixture.applyCanvasCommand.mockImplementationOnce(async (...args) => {
      fixture.listNodeRuns.mockResolvedValue({ items: [generated()], nextCursor: undefined })
      return apply(...args)
    })
    await expect(fixture.service.bindAsset(command())).rejects.toMatchObject({ code: 'asset_binding_conflict' })
    expect(fixture.current().nodes[0]?.type).toBe('image_generation')
    expect(fixture.current().revision).toBe(4)
    expect(fixture.adoptCanvasAsset).not.toHaveBeenCalled()
  })

  it('retains a legacy result even when it is not the active selection', async () => {
    const fixture = await createFixture()
    fixture.listRuns.mockResolvedValue([{ nodeId: 'image-1', status: 'succeeded', output: {} }] as never)
    await expect(fixture.service.bindAsset(command())).rejects.toMatchObject({ code: 'asset_binding_conflict' })
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it.each(['image_editor', 'video_editor', 'video_extender'] as const)('rejects %s material conversion before reading or publishing media', async (mode) => {
    const fixture = await createFixture()
    const node = fixture.current().nodes[0]!
    if (mode === 'image_editor' && node.type === 'image_generation') node.data.functionMode = mode
    else {
      const video = createPrimaryWorkflow('derived').nodes.find(item => item.type === 'video_generation')!
      fixture.current().nodes[0] = { ...video, id: node.id, data: { ...video.data, functionMode: mode } } as WorkflowDocument['nodes'][number]
    }
    await expect(fixture.service.bindAsset(command())).rejects.toMatchObject({code: 'asset_binding_conflict'})
    await expect(fixture.service.bindAndAdopt(command({commandId: 'second'}))).rejects.toMatchObject({code: 'asset_binding_conflict'})
    expect(fixture.persistVerifiedFacts).not.toHaveBeenCalled()
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it('rechecks material capability after asynchronous original verification', async () => {
    const fixture = await createFixture()
    fixture.persistVerifiedFacts.mockImplementationOnce(async ({ facts }) => {
      const node = fixture.current().nodes[0]!
      if (node.type === 'image_generation') node.data.functionMode = 'image_editor'
      return { ...fixture.asset, ...facts }
    })
    await expect(fixture.service.bindAsset(command())).rejects.toMatchObject({code: 'asset_binding_conflict'})
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it('retains verified dimensions in the saved reference projection', async () => {
    const fixture = await createFixture({ referenceNode: true })
    await fixture.service.bindAsset(command())
    expect(fixture.current().nodes[0]?.data).toMatchObject({width: 2, height: 3})
  })

  it('binds a verified local image to a reference node without fabricating a generation run', async () => {
    const fixture = await createFixture({ referenceNode: true })
    const bind = (
      fixture.service as CanvasAssetAdoptionService & {
        bindAsset?: (request: ReturnType<typeof command>) => Promise<{ workflow: WorkflowDocument }>
      }
    ).bindAsset
    expect(bind, 'the UI identity-only entry must support reference asset nodes').toBeTypeOf('function')
    if (!bind) return
    await expect(bind.call(fixture.service, command())).resolves.toMatchObject({ workflow: { revision: 5 } })
    expect(fixture.persistVerifiedFacts).toHaveBeenCalledOnce()
    expect(fixture.applyCanvasCommand).toHaveBeenCalledOnce()
    expect(fixture.current().nodes[0]).toMatchObject({
      id: 'image-1',
      type: 'image_asset',
      data: { assetId: 'asset-1', name: 'source.png', status: 'Active' },
    })
    expect(fixture.current().nodes[0]?.data).not.toHaveProperty('placeholder')
    expect(fixture.adoptCanvasAsset).not.toHaveBeenCalled()
  })

  it('deduplicates pending/completed reference binding and rejects reuse of its command identity', async () => {
    const fixture = await createFixture({ referenceNode: true })
    const [first, duplicate] = await Promise.all([
      fixture.service.bindAsset(command()),
      fixture.service.bindAsset(command()),
    ])
    expect(first).toBe(duplicate)
    await expect(fixture.service.bindAsset(command())).resolves.toBe(first)
    await expect(fixture.service.bindAsset(command({ assetId: 'another-asset' }))).rejects.toMatchObject({
      code: 'asset_binding_conflict',
    })
    expect(fixture.applyCanvasCommand).toHaveBeenCalledOnce()
    expect(fixture.adoptCanvasAsset).not.toHaveBeenCalled()
  })

  it.each([
    [{ expectedWorkflowRevision: 3 }, 'workflow_revision_conflict'],
    [{ expectedExistingAssetId: 'not-the-placeholder' }, 'asset_binding_conflict'],
  ])('retains reference input on a stale command %j', async (overrides, code) => {
    const fixture = await createFixture({ referenceNode: true })
    await expect(fixture.service.bindAsset(command(overrides))).rejects.toMatchObject({ code })
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
    expect(fixture.persistVerifiedFacts).not.toHaveBeenCalled()
    expect(fixture.current().nodes[0]?.data).toHaveProperty('placeholder', true)
  })

  it('rejects a mismatched reference media type before resolving or writing it', async () => {
    const fixture = await createFixture({ referenceNode: true })
    fixture.asset.assetType = 'Audio'
    await expect(fixture.service.bindAsset(command())).rejects.toMatchObject({ code: 'asset_type_mismatch' })
    expect(fixture.persistVerifiedFacts).not.toHaveBeenCalled()
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it('rejects a missing original through Main, retaining the reference placeholder', async () => {
    const fixture = await createFixture({ referenceNode: true })
    await rm(fixture.asset.localFilePath!)
    await expect(fixture.service.bindAsset(command())).rejects.toMatchObject({ code: 'asset_content_unreadable' })
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
    expect(fixture.current().nodes[0]?.data).toHaveProperty('placeholder', true)
    expect(fixture.adoptCanvasAsset).not.toHaveBeenCalled()
  })

  it('rejects changed local bytes before reference binding, without weakening identity admission', async () => {
    const fixture = await createFixture({ referenceNode: true })
    fixture.asset.contentHash = fixture.contentHash
    await writeFile(fixture.asset.localFilePath!, Buffer.alloc(fixture.sizeBytes))
    await expect(fixture.service.bindAsset(command())).rejects.toMatchObject({ code: 'asset_identity_invalid' })
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
    expect(fixture.adoptCanvasAsset).not.toHaveBeenCalled()
  })

  it('reports a reference persistence conflict without publishing a successful bind', async () => {
    const fixture = await createFixture({ referenceNode: true })
    fixture.applyCanvasCommand.mockRejectedValueOnce(new StaleWorkflowRevisionError(4, { ...fixture.current(), revision: 5 }))
    await expect(fixture.service.bindAsset(command())).rejects.toMatchObject({ code: 'workflow_revision_conflict' })
    expect(fixture.current().nodes[0]?.data).toHaveProperty('placeholder', true)
    expect(fixture.adoptCanvasAsset).not.toHaveBeenCalled()
  })

  it('converts a generator in place without a synthetic generation through the UI binding entry', async () => {
    const fixture = await createFixture()
    await expect(fixture.service.bindAsset(command())).resolves.toMatchObject({ workflow: { revision: 5 } })
    expect(fixture.adoptCanvasAsset).not.toHaveBeenCalled()
    expect(fixture.current().nodes).toHaveLength(1)
    expect(fixture.current().nodes[0]).toMatchObject({ id: 'image-1', type: 'image_asset', position: { x: 0, y: 0 }, data: { assetId: 'asset-1', name: 'Image' } })
  })

  it('converts all media types with incoming removal and preserves outgoing fixed versions and ownership', async () => {
    for (const media of ['Image', 'Video', 'Audio'] as const) {
      const fixture = await createFixture()
      fixture.asset.assetType = media
      const current = fixture.current()
      const node = current.nodes[0]!
      Object.assign(node, { type: `${media.toLowerCase()}_generation`, groupId: 'group-1', position: { x: 30, y: 90 } })
      current.edges.push({ id: 'incoming', sourceNodeId: 'upstream', targetNodeId: node.id, sourceHandle: 'image', targetHandle: 'referenceImages', order: 0 }, { id: 'outgoing', sourceNodeId: node.id, targetNodeId: 'downstream', sourceHandle: media.toLowerCase() as 'image' | 'video' | 'audio', targetHandle: 'referenceImages', order: 0, binding: { mode: 'pinned', sourceNodeId: node.id, runId: 'old-run', artifactId: 'old-artifact' } })
      await fixture.service.bindAsset(command())
      expect(fixture.current().nodes[0]).toMatchObject({ id: node.id, type: `${media.toLowerCase()}_asset`, groupId: 'group-1', position: { x: 30, y: 90 } })
      expect(fixture.applyCanvasCommand.mock.calls[0]?.[0].operations).toContainEqual({ type: 'disconnect_edges', edgeIds: ['incoming'] })
      expect(fixture.current().edges.find(edge => edge.id === 'outgoing')?.binding).toEqual({ mode: 'pinned', sourceNodeId: node.id, runId: 'old-run', artifactId: 'old-artifact' })
      expect(fixture.adoptCanvasAsset).not.toHaveBeenCalled()
    }
  })

  it.each(['Image', 'Video', 'Audio'] as const)('replaces an existing %s material while retaining its name, ownership and old fixed inputs', async (media) => {
    const fixture = await createFixture()
    fixture.asset.assetType = media
    const current = fixture.current()
    const original = current.nodes[0]!
    if (original.type !== 'image_generation') throw new Error('Expected fixture generator')
    const oldData = { assetId: 'old-original', assetUrl: 'asset://old-original', name: 'User named source', namespace: 'hoodmagic' as const, status: 'Active' as const }
    const materialOrigin = { node: structuredClone(original), incomingEdges: [] }
    current.nodes[0] = {
      id: original.id, type: media === 'Image' ? 'image_asset' : media === 'Video' ? 'video_asset' : 'audio_asset', groupId: 'user-group',
      position: { x: 217, y: 93 }, data: oldData, materialOrigin,
    }
    current.edges = [
      { id: 'old-asset-input', sourceNodeId: original.id, targetNodeId: 'target-a', sourceHandle: media.toLowerCase() as 'image' | 'video' | 'audio', targetHandle: 'referenceImages', order: 0, binding: { mode: 'asset', sourceNodeId: original.id, assetId: oldData.assetId } },
      { id: 'old-result-input', sourceNodeId: original.id, targetNodeId: 'target-b', sourceHandle: media.toLowerCase() as 'image' | 'video' | 'audio', targetHandle: 'referenceImages', order: 1, binding: { mode: 'pinned', sourceNodeId: original.id, runId: 'old-run', artifactId: 'old-artifact' } },
    ]
    const fixed = structuredClone(current.edges)
    await expect(fixture.service.bindAsset({ ...command(), expectedExistingAssetId: 'stale-original' })).rejects.toMatchObject({ code: 'asset_binding_conflict' })
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
    await fixture.service.bindAsset({ ...command(), commandId: `${command().commandId}:replacement`, expectedExistingAssetId: oldData.assetId })
    expect(fixture.current().nodes[0]).toMatchObject({
      id: original.id, type: `${media.toLowerCase()}_asset`, groupId: 'user-group',
      position: { x: 217, y: 93 }, data: { assetId: fixture.asset.id, name: oldData.name }, materialOrigin,
    })
    expect(fixture.current().edges).toEqual(fixed)
    expect(fixture.adoptCanvasAsset).not.toHaveBeenCalled()
  })

  it('hashes a Main-owned legacy local asset, persists its identity, and adopts it atomically', async () => {
    const fixture = await createFixture()
    await expect(fixture.service.bindAndAdopt(command())).resolves.toMatchObject({ workflow: { revision: 5 } })
    expect(fixture.persistVerifiedFacts).toHaveBeenCalledWith(
      expect.objectContaining({
        assetId: 'asset-1',
        facts: expect.objectContaining({ contentHash: fixture.contentHash, width: 2, height: 3 }),
      }),
    )
    expect(fixture.adoptCanvasAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        assetId: 'asset-1',
        mediaKind: 'image',
        contentIdentity: expect.stringMatching(/^sha256:/u),
        metadata: {
          assetId: 'asset-1',
          assetType: 'Image',
          contentHash: fixture.contentHash,
          width: 2,
          height: 3,
          mimeType: 'image/png',
          sizeBytes: fixture.sizeBytes,
          sourceKind: 'asset',
        },
      }),
    )
    expect(fixture.current().nodes[0]?.data).toMatchObject({ sourceAsset: { assetId: 'asset-1' } })
  })

  it('rejects asset paths outside Main local-assets before writing a source binding', async () => {
    const fixture = await createFixture({ outside: true })
    await expect(fixture.service.bindAndAdopt(command())).rejects.toMatchObject({ code: 'asset_identity_invalid' })
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it('backfills a legacy local image missing dimensions before binding it', async () => {
    const fixture = await createFixture({ missingImageDimensions: true })

    await expect(fixture.service.bindAndAdopt(command())).resolves.toMatchObject({ workflow: { revision: 5 } })
    expect(fixture.persistVerifiedFacts).toHaveBeenCalledWith(
      expect.objectContaining({ facts: expect.objectContaining({ width: 2, height: 3 }) }),
    )
  })

  it('reports a stale revision and leaves workflow state unchanged', async () => {
    const fixture = await createFixture()
    await expect(fixture.service.bindAndAdopt(command({ expectedWorkflowRevision: 3 }))).rejects.toMatchObject({
      code: 'workflow_revision_conflict',
    })
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it('does not compensate a committed binding when adoption acknowledgment is lost', async () => {
    const fixture = await createFixture({ adoptionFails: true })
    await expect(fixture.service.bindAndAdopt(command())).rejects.toMatchObject({ code: 'canvas_asset_binding_outcome_unknown' })
    await expect(fixture.service.bindAndAdopt(command())).rejects.toMatchObject({ code: 'workflow_revision_conflict' })
    expect(fixture.applyCanvasCommand).toHaveBeenCalledTimes(1)
    expect(fixture.adoptCanvasAsset).toHaveBeenCalledTimes(1)
    expect(fixture.current().nodes[0]?.data).toMatchObject({ sourceAsset: { assetId: 'asset-1' } })
  })

  it('does not report an adoption as verified when the artifact belongs to another run', async () => {
    const fixture = await createFixture()
    fixture.adoptCanvasAsset.mockImplementationOnce(async input => {
      const receipt = canvasAssetAdoptionReceipt(input)
      return { ...receipt, artifact: { ...receipt.artifact, runId: 'other-run' } }
    })
    await expect(fixture.service.bindAndAdopt(command())).rejects.toMatchObject({ code: 'canvas_asset_binding_outcome_unknown' })
    expect(fixture.applyCanvasCommand).toHaveBeenCalledTimes(1)
  })

  it('reports the adopted candidate separately from a prior pinned selection', async () => {
    const fixture = await createFixture()
    fixture.adoptCanvasAsset.mockImplementationOnce(async input => {
      const receipt = canvasAssetAdoptionReceipt(input)
      return { ...receipt, selection: { ...receipt.selection, policy: 'pinned', runId: 'pinned-run', artifactId: 'pinned-artifact' } }
    })
    await expect(fixture.service.bindAndAdopt(command())).resolves.toMatchObject({
      adoptedCandidateIsActive: false, artifact: { id: 'adoption-artifact-1' }, selection: { artifactId: 'pinned-artifact' },
    })
  })

  it('does not reuse an adoption command id for a reference binding', async () => {
    const fixture = await createFixture()
    await expect(fixture.service.bindAndAdopt(command())).resolves.toMatchObject({ adoptedCandidateIsActive: true })
    await expect(fixture.service.bindAsset(command())).rejects.toMatchObject({ code: 'asset_binding_conflict' })
    expect(fixture.applyCanvasCommand).toHaveBeenCalledTimes(1)
  })

  it('detaches only the current source asset and clears its uploaded selection without deleting history', async () => {
    const fixture = await createFixture()
    const initiallyBound = await fixture.service.bindAndAdopt(command())
    expect(initiallyBound.workflow.nodes[0]?.data).toMatchObject({ sourceAsset: { assetId: 'asset-1' } })

    const detached = await (
      fixture.service as unknown as {
        detach(command: Readonly<Record<string, unknown>>): Promise<Readonly<{ workflow: WorkflowDocument }>>
      }
    ).detach({
      commandId: 'detach-command-1',
      workflowId: 'workflow-canvas-asset-adoption-service-primary',
      nodeId: 'image-1',
      expectedWorkflowRevision: fixture.current().revision,
      expectedAssetId: 'asset-1',
    })

    expect(detached.workflow.nodes[0]?.data).not.toHaveProperty('sourceAsset')
    expect(fixture.current().nodes[0]?.data).not.toHaveProperty('sourceAsset')
    expect(fixture.clearSelection).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowId: 'workflow-canvas-asset-adoption-service-primary',
        nodeId: 'image-1',
        expectedRunId: 'adoption-run-1',
        expectedArtifactId: 'adoption-artifact-1',
      }),
    )
  })

  it('preserves a current provider-generation selection while detaching only the input source asset', async () => {
    const fixture = await createFixture({ providerSelection: true })
    await fixture.service.bindAndAdopt(command())

    await expect(
      (
        fixture.service as unknown as {
          detach(command: Readonly<Record<string, unknown>>): Promise<Readonly<{ workflow: WorkflowDocument }>>
        }
      ).detach({
        commandId: 'detach-provider-selection',
        workflowId: 'workflow-canvas-asset-adoption-service-primary',
        nodeId: 'image-1',
        expectedWorkflowRevision: fixture.current().revision,
        expectedAssetId: 'asset-1',
      }),
    ).resolves.toMatchObject({ workflow: { revision: fixture.current().revision + 1 } })
    expect(fixture.clearSelection).not.toHaveBeenCalled()
    expect(fixture.current().nodes[0]?.data).not.toHaveProperty('sourceAsset')
  })

  it('compensates the workflow source binding when uploaded-selection clear cannot commit', async () => {
    const fixture = await createFixture({ selectionClearFails: true })
    await fixture.service.bindAndAdopt(command())

    await expect(
      (
        fixture.service as unknown as {
          detach(command: Readonly<Record<string, unknown>>): Promise<Readonly<{ workflow: WorkflowDocument }>>
        }
      ).detach({
        commandId: 'detach-selection-conflict',
        workflowId: 'workflow-canvas-asset-adoption-service-primary',
        nodeId: 'image-1',
        expectedWorkflowRevision: fixture.current().revision,
        expectedAssetId: 'asset-1',
      }),
    ).rejects.toMatchObject({ code: 'selection_revision_conflict' })
    expect(fixture.current().nodes[0]?.data).toMatchObject({ sourceAsset: { assetId: 'asset-1' } })
  })

  it('uses a Main-only resolver to adopt a hashless remote asset only after it returns a trusted durable hash', async () => {
    const remote: AssetItem = {
      id: 'remote-image-1',
      name: 'remote.png',
      assetUrl: 'https://canvas-assets.example.test/canvas/legacy.png',
      assetType: 'Image',
      status: 'Active',
      sourceType: 'remote',
      libraryKind: 'public_url',
      mimeType: 'image/png',
      sizeBytes: 6,
      width: 2,
      height: 3,
      objectStorageVendor: 'aliyun-oss',
      objectStorageBucket: 'canvas-assets',
      objectStorageKey: 'canvas/legacy.png',
    }
    const trustedHash = 'b'.repeat(64)
    let current = workflow()
    const applyCanvasCommand = vi.fn(async (envelope: CanvasCommandEnvelope) => {
      const operation = envelope.operations[0]
      if (!operation || operation.type !== 'replace_nodes') throw new Error('Expected a replace-nodes command.')
      current = { ...current, nodes: [...operation.nodes], revision: current.revision + 1 }
      return { workflow: current, duplicate: false }
    })
    const resolver = { resolveAndPersist: vi.fn(async () => ({ ...remote, contentHash: trustedHash })) }
    const adoptCanvasAsset = vi.fn(async (input: CanvasAssetAdoptionInput) => canvasAssetAdoptionReceipt(input))
    const service = new CanvasAssetAdoptionService({
      assets: { getAsset: vi.fn(async () => remote), persistVerifiedFacts: vi.fn() },
      assetIntegrityResolver: { resolveAndPersist: resolver.resolveAndPersist },
      generationHost: { adoptCanvasAsset } as never,
      workflows: { getWorkflow: vi.fn(async () => current), applyCanvasCommand },
    })

    await expect(service.bindAndAdopt(command({ assetId: remote.id }))).resolves.toMatchObject({
      workflow: { revision: 5 },
    })
    expect(resolver.resolveAndPersist).toHaveBeenCalledWith(remote)
    expect(applyCanvasCommand).toHaveBeenCalledTimes(1)
    expect(adoptCanvasAsset).toHaveBeenCalledWith(
      expect.objectContaining({ contentIdentity: `sha256:${trustedHash}`, assetId: remote.id }),
    )
  })

  it('leaves the workflow untouched when a hashless remote asset cannot be resolved by Main', async () => {
    const remote: AssetItem = {
      id: 'remote-image-unavailable',
      name: 'remote.png',
      assetUrl: 'https://canvas-assets.example.test/canvas/unavailable.png',
      assetType: 'Image',
      status: 'Active',
      sourceType: 'remote',
      libraryKind: 'public_url',
      mimeType: 'image/png',
      sizeBytes: 6,
    }
    const applyCanvasCommand = vi.fn()
    const adoptCanvasAsset = vi.fn()
    const service = new CanvasAssetAdoptionService({
      assets: { getAsset: vi.fn(async () => remote), persistVerifiedFacts: vi.fn() },
      assetIntegrityResolver: {
        resolveAndPersist: vi.fn(async () => Promise.reject(new Error('not trusted'))),
      },
      generationHost: { adoptCanvasAsset } as never,
      workflows: { getWorkflow: vi.fn(async () => workflow()), applyCanvasCommand },
    })

    await expect(service.bindAndAdopt(command({ assetId: remote.id }))).rejects.toMatchObject({
      code: 'asset_identity_unavailable',
    })
    expect(applyCanvasCommand).not.toHaveBeenCalled()
    expect(adoptCanvasAsset).not.toHaveBeenCalled()
  })

  it('rejects a resolver result that changes an already trusted content hash before source binding', async () => {
    const trustedHash = 'c'.repeat(64)
    const remote: AssetItem = {
      id: 'remote-image-conflict',
      name: 'remote.png',
      assetUrl: 'https://canvas-assets.example.test/canvas/conflict.png',
      assetType: 'Image',
      status: 'Active',
      sourceType: 'remote',
      libraryKind: 'public_url',
      contentHash: trustedHash,
      mimeType: 'image/png',
      sizeBytes: 6,
      objectStorageVendor: 'aliyun-oss',
      objectStorageBucket: 'canvas-assets',
      objectStorageKey: 'canvas/conflict.png',
    }
    const applyCanvasCommand = vi.fn()
    const adoptCanvasAsset = vi.fn()
    const service = new CanvasAssetAdoptionService({
      assets: { getAsset: vi.fn(async () => remote), persistVerifiedFacts: vi.fn() },
      assetIntegrityResolver: {
        resolveAndPersist: vi.fn(async () => ({ ...remote, contentHash: 'd'.repeat(64), width: 2, height: 3 })),
      },
      generationHost: { adoptCanvasAsset } as never,
      workflows: { getWorkflow: vi.fn(async () => workflow()), applyCanvasCommand },
    })

    await expect(service.bindAndAdopt(command({ assetId: remote.id }))).rejects.toMatchObject({
      code: 'asset_identity_invalid',
    })
    expect(applyCanvasCommand).not.toHaveBeenCalled()
    expect(adoptCanvasAsset).not.toHaveBeenCalled()
  })
})
